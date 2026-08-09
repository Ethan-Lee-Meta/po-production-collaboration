#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 <release-directory> <image-tag>" >&2
  exit 64
fi

release_directory=$(realpath "$1")
image_tag=$2
case "$release_directory" in
  /srv/po-flow/releases/*) ;;
  *)
    echo "Release directory must be under /srv/po-flow/releases: $release_directory" >&2
    exit 64
    ;;
esac
compose_file="$release_directory/infra/docker/compose.prod.yml"
environment_file=/etc/po-flow/compose.env
api_environment_file=/etc/po-flow/api.env
nginx_config_source="$release_directory/infra/nginx/po-flow.conf"
nginx_config_target=/etc/nginx/sites-available/po-flow
nginx_config_renderer="$release_directory/infra/scripts/render-nginx-config.sh"
web_directory="$release_directory/apps/web/dist"
web_verifier="$release_directory/infra/scripts/verify-web-artifacts.sh"
release_sha=${RELEASE_SHA:-$(basename "$release_directory")}

if [[ ! "$release_sha" =~ ^[0-9a-fA-F]{7,40}$ ]]; then
  echo "Release revision must be a 7-40 character Git commit SHA: $release_sha" >&2
  exit 64
fi
release_sha=${release_sha,,}

if [[ ! -f "$compose_file" || ! -f "$environment_file" || ! -f "$api_environment_file" || ! -f "$nginx_config_source" || ! -f "$nginx_config_renderer" || ! -f "$web_verifier" ]]; then
  echo "Release, Compose/API environment, or verification configuration is missing." >&2
  exit 66
fi

public_origin=
public_host=

load_public_origin() {
  public_origin=$(grep -m1 "^PUBLIC_ORIGIN=" "$api_environment_file" | cut -d= -f2- || true)
  if [[ ! "$public_origin" =~ ^https://[A-Za-z0-9.-]+$ ]]; then
    echo "PUBLIC_ORIGIN in $api_environment_file must be an HTTPS hostname without a path or port." >&2
    return 1
  fi
  public_host=$(printf '%s\n' "$public_origin" | sed 's#^https://##' | tr '[:upper:]' '[:lower:]')
}

load_public_origin

current_release=$(readlink -f /srv/po-flow/current 2>/dev/null || true)
current_api=$(
  docker ps \
    --filter label=com.docker.compose.project=po-flow \
    --filter label=com.docker.compose.service=api \
    --format '{{.Image}} (container {{.ID}})' \
    | head -n 1
)
current_image=$(
  docker ps \
    --filter label=com.docker.compose.project=po-flow \
    --filter label=com.docker.compose.service=api \
    --format '{{.Image}}' \
    | head -n 1
)

cat <<EOF
Deployment plan
  target release: $release_directory
  target revision: $release_sha
  target image:   $image_tag
  target origin:  $public_origin
  current release: ${current_release:-none}
  current image:   ${current_image:-none}
  current API:     ${current_api:-none}
  rollback target: ${current_release:-none}
EOF

# Nginx only needs directory traversal; release contents keep their archive modes.
chmod o+x "$release_directory"

revision_matches() {
  local left=${1,,}
  local right=${2,,}
  [[ "$left" == "$right" || "$left" == "$right"* || "$right" == "$left"* ]]
}

image_revision() {
  docker image inspect \
    --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
    "$1"
}

verify_image_identity() {
  local revision
  revision=$(image_revision "$image_tag")
  if [[ -z "$revision" || "$revision" == "<no value>" ]]; then
    echo "Deployment image has no Git revision label: $image_tag" >&2
    return 1
  fi
  if ! revision_matches "$revision" "$release_sha"; then
    echo "Image revision $revision does not match release revision $release_sha." >&2
    return 1
  fi
  echo "Image identity verified: $(docker image inspect --format '{{.Id}}' "$image_tag") @ $revision"
}

verify_tls_certificate() {
  local certificate=/etc/po-flow/tls/fullchain.pem
  local private_key=/etc/po-flow/tls/privkey.pem

  if [[ ! -r "$certificate" || ! -r "$private_key" ]]; then
    echo "TLS certificate or private key is missing under /etc/po-flow/tls." >&2
    return 1
  fi
  if ! openssl x509 -in "$certificate" -noout -checkend 604800; then
    echo "TLS certificate expires within seven days." >&2
    return 1
  fi
  if ! openssl x509 -in "$certificate" -noout -checkhost "$public_host"; then
    echo "TLS certificate does not match PUBLIC_ORIGIN host $public_host." >&2
    return 1
  fi
  if ! cmp -s <(openssl x509 -in "$certificate" -noout -pubkey | openssl pkey -pubin -outform PEM) <(openssl pkey -in "$private_key" -pubout -outform PEM); then
    echo "TLS certificate and private key do not match." >&2
    return 1
  fi
}

nginx_backup_file=
nginx_had_existing=false

restore_previous_nginx_config() {
  if [[ -z "$nginx_backup_file" ]]; then
    return
  fi
  if [[ "$nginx_had_existing" == true ]]; then
    install -m 0644 "$nginx_backup_file" "$nginx_config_target"
    ln -sfn "$nginx_config_target" /etc/nginx/sites-enabled/po-flow
  else
    rm -f "$nginx_config_target" /etc/nginx/sites-enabled/po-flow
  fi
}

cleanup_nginx_backup() {
  if [[ -n "$nginx_backup_file" ]]; then
    rm -f "$nginx_backup_file"
    nginx_backup_file=
  fi
}

install_nginx_config() {
  local rendered_file
  rendered_file=$(mktemp /etc/nginx/sites-available/po-flow.rendered.XXXXXX)
  if ! bash "$nginx_config_renderer" "$nginx_config_source" "$public_host" "$rendered_file"; then
    rm -f "$rendered_file"
    return 1
  fi

  nginx_backup_file=$(mktemp /etc/nginx/sites-available/po-flow.backup.XXXXXX)
  if [[ -f "$nginx_config_target" ]]; then
    cp --preserve=mode,ownership,timestamps "$nginx_config_target" "$nginx_backup_file"
    nginx_had_existing=true
  fi
  install -m 0644 "$rendered_file" "$nginx_config_target"
  rm -f "$rendered_file"
  ln -sfn "$nginx_config_target" /etc/nginx/sites-enabled/po-flow
  if ! nginx -t; then
    restore_previous_nginx_config
    echo "Deployment failed Nginx configuration verification." >&2
    return 1
  fi
  systemctl reload nginx
}

deployment_committed=false
rollback_started=false

rollback_deployment() {
  local failure_status=$1
  local previous_compose
  local previous_revision

  if [[ "$deployment_committed" == true || "$rollback_started" == true ]]; then
    return
  fi
  rollback_started=true
  trap - ERR
  set +e

  echo "Deployment failed before commit; attempting rollback." >&2
  previous_compose="$current_release/infra/docker/compose.prod.yml"
  if [[ -n "$current_image" && -f "$previous_compose" ]]; then
    export APP_IMAGE="$current_image"
    previous_revision=$(image_revision "$current_image" 2>/dev/null || true)
    if [[ -n "$previous_revision" && "$previous_revision" != "<no value>" ]]; then
      export RELEASE_SHA="$previous_revision"
    fi
    docker compose --env-file "$environment_file" -f "$previous_compose" up -d api worker
  else
    docker compose --env-file "$environment_file" -f "$compose_file" stop api worker
  fi

  if [[ -n "$current_release" && -d "$current_release" ]]; then
    ln -sfn "$current_release" /srv/po-flow/current
  fi
  restore_previous_nginx_config
  nginx -t && systemctl reload nginx
  cleanup_nginx_backup

  echo "Rollback attempt completed. Database migrations are not reverted automatically." >&2
  exit "$failure_status"
}

extract_web_client() {
  local container_id
  local revision
  revision=$(image_revision "$image_tag")
  container_id=$(docker create "$image_tag")
  rm -rf "$web_directory"
  mkdir -p "$web_directory"
  if ! docker cp "$container_id:/opt/po-flow-web/." "$web_directory/"; then
    docker rm -f "$container_id" >/dev/null 2>&1 || true
    return 1
  fi
  docker rm -f "$container_id" >/dev/null
  bash "$web_verifier" "$web_directory" "$revision"
  find "$web_directory" -type d -exec chmod 0755 {} +
  find "$web_directory" -type f -exec chmod 0644 {} +
}

verify_public_web() {
  local index_body
  local translation_body
  local release_body
  local missing_status
  local http_status
  local origin_url="https://$public_host"
  local https_resolver="$public_host:443:127.0.0.1"
  local http_resolver="$public_host:80:127.0.0.1"

  for attempt in $(seq 1 20); do
    if index_body=$(curl --fail --silent --show-error --resolve "$https_resolver" "$origin_url/"); then
      break
    fi
    sleep 1
  done
  translation_body=$(curl --fail --silent --show-error --resolve "$https_resolver" "$origin_url/translations.html")
  release_body=$(curl --fail --silent --show-error --resolve "$https_resolver" "$origin_url/release.json")
  missing_status=$(
    curl --silent --resolve "$https_resolver" --output /dev/null --write-out '%{http_code}' "$origin_url/assets/definitely-missing.js"
  )
  http_status=$(curl --silent --resolve "$http_resolver" --output /dev/null --write-out '%{http_code}' "http://$public_host/")

  grep -Fq 'id="app"' <<<"$index_body"
  grep -Fq 'id="translation-app"' <<<"$translation_body"
  grep -Fq '"commit"' <<<"$release_body"
  if [[ "$missing_status" != "404" ]]; then
    echo "Missing static assets must return 404, received $missing_status." >&2
    return 1
  fi
  if [[ "$http_status" != "308" ]]; then
    echo "HTTP must redirect to HTTPS, received $http_status." >&2
    return 1
  fi
  echo "Public web smoke test passed over HTTPS for main and translation pages."
}

export APP_IMAGE="$image_tag"
export RELEASE_SHA="$release_sha"
if ! docker image inspect "$image_tag" >/dev/null 2>&1; then
  docker compose --env-file "$environment_file" -f "$compose_file" build api
fi
verify_image_identity
verify_tls_certificate
extract_web_client

trap 'rollback_deployment "$?"' ERR
docker compose --env-file "$environment_file" -f "$compose_file" up -d --wait postgres clamav
case "${PO_FLOW_INITIALIZE_REFERENCE_DATA:-false}" in
  true)
    docker compose --env-file "$environment_file" -f "$compose_file" run --rm -e CONFIRM_REFERENCE_DATA_SYNC=true api node dist/cli/sync-reference-data.js
    ;;
  false|"") ;;
  *)
    echo "PO_FLOW_INITIALIZE_REFERENCE_DATA must be true or false." >&2
    false
    ;;
esac
if [[ -n "${ADMIN_PASSWORD:-}" ]]; then
  docker compose --env-file "$environment_file" -f "$compose_file" run --rm \
    -e ADMIN_PASSWORD api node dist/cli/create-admin.js
fi
docker compose --env-file "$environment_file" -f "$compose_file" up -d api

for attempt in $(seq 1 30); do
  if curl --fail --silent http://127.0.0.1:8080/api/v1/health/ready >/dev/null; then
    docker compose --env-file "$environment_file" -f "$compose_file" up -d worker
    worker_container=$(docker compose --env-file "$environment_file" -f "$compose_file" ps --quiet worker)
    worker_healthy=false
    for worker_attempt in $(seq 1 60); do
      worker_status=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}' "$worker_container" 2>/dev/null || true)
      if [[ "$worker_status" == healthy ]]; then
        worker_healthy=true
        break
      fi
      if [[ "$worker_status" == unhealthy || -z "$worker_status" ]]; then
        break
      fi
      sleep 2
    done
    if [[ "$worker_healthy" != true ]]; then
      docker compose --env-file "$environment_file" -f "$compose_file" logs --tail=100 worker >&2
      echo "Deployment failed Worker heartbeat verification (status: ${worker_status:-missing})." >&2
      false
    fi
    install_nginx_config
    ln -sfn "$release_directory" /srv/po-flow/current
    verify_public_web
    deployment_committed=true
    cleanup_nginx_backup
    echo "Deployment healthy"
    echo "  release:  $release_directory"
    echo "  revision: $(image_revision "$image_tag")"
    echo "  image:     $(docker image inspect --format '{{.Id}}' "$image_tag")"
    echo "  rollback:  ${current_release:-none}"
    exit 0
  fi
  sleep 2
done

docker compose --env-file "$environment_file" -f "$compose_file" logs --tail=100 api >&2
echo "Deployment failed health verification." >&2
false
