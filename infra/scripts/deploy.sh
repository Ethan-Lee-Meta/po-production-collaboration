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

if [[ ! -f "$compose_file" || ! -f "$environment_file" || ! -f "$api_environment_file" || ! -f "$nginx_config_source" || ! -f "$nginx_config_renderer" || ! -f "$web_verifier" || ! -f "$release_directory/infra/release-schema.json" || ! -f "$release_directory/infra/scripts/lib/production-operations.sh" ]]; then
  echo "Release, Compose/API environment, or verification configuration is missing." >&2
  exit 66
fi

source "$release_directory/infra/scripts/lib/production-operations.sh"
target_schema=$(sed -n 's/.*"currentSchema"[[:space:]]*:[[:space:]]*"\([0-9a-z_]*\)".*/\1/p' "$release_directory/infra/release-schema.json" | head -n 1)
[[ "$target_schema" =~ ^[0-9]{4}_[a-z0-9_]+$ ]] || po_fail "target release schema is invalid"
PO_FLOW_BACKUP_ROOT=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
PO_FLOW_CONTROL_ROOT=${PO_FLOW_CONTROL_ROOT:-/srv/po-flow/control}
PO_FLOW_STORAGE_ROOT=${PO_FLOW_STORAGE_ROOT:-/srv/po-flow/storage}
PO_FLOW_POSTGRES_CONTAINER=${PO_FLOW_POSTGRES_CONTAINER:-po-flow-postgres-1}
PO_FLOW_ENVIRONMENT=${PO_FLOW_ENVIRONMENT:-production}
po_initialize_directories
po_acquire_lock

public_origin=
public_host=
public_www_host=

load_public_origin() {
  public_origin=$(grep -m1 "^PUBLIC_ORIGIN=" "$api_environment_file" | cut -d= -f2- || true)
  if [[ ! "$public_origin" =~ ^https://[A-Za-z0-9.-]+$ ]]; then
    echo "PUBLIC_ORIGIN in $api_environment_file must be an HTTPS hostname without a path or port." >&2
    return 1
  fi
  public_host=$(printf '%s\n' "$public_origin" | sed 's#^https://##' | tr '[:upper:]' '[:lower:]')
  public_www_host="www.$public_host"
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
  if ! openssl x509 -in "$certificate" -noout -checkhost "$public_www_host"; then
    echo "TLS certificate does not match required alias $public_www_host." >&2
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
activation_started=false
migration_started=false
maintenance_operation_id=
preflight_root=$(mktemp -d /tmp/po-flow-deploy-preflight.XXXXXX)

describe_applied_migrations() {
  local destination=$1
  APP_IMAGE="$image_tag" RELEASE_SHA="$release_sha" \
    docker compose --env-file "$environment_file" -f "$compose_file" \
      run --rm --no-deps -T api node dist/cli/describe-migrations.js >"$destination"
}

run_release_preflight() {
  local current_manifest=$1
  local target_manifest=$2
  local applied_file=$3
  cp "$current_manifest" "$preflight_root/current-release.json"
  cp "$target_manifest" "$preflight_root/target-release.json"
  cp "$applied_file" "$preflight_root/applied.json"
  docker run --rm --network none --read-only --user 0:0 \
    --security-opt no-new-privileges=true --cap-drop ALL \
    --volume "$release_directory:/release:ro" \
    --volume "$preflight_root:/preflight:ro" \
    "$image_tag" node /release/scripts/migration-policy.mjs --preflight \
    --root /release --applied /preflight/applied.json \
    --current-release /preflight/current-release.json \
    --target-release /preflight/target-release.json
}

cleanup_preflight() {
  if [[ "$preflight_root" == /tmp/po-flow-deploy-preflight.* ]]; then
    rm -rf -- "$preflight_root"
  fi
}
trap cleanup_preflight EXIT

rollback_deployment() {
  local failure_status=$1
  local previous_compose
  local previous_revision
  local rollback_applied="$preflight_root/rollback-applied.json"

  if [[ "$deployment_committed" == true || "$rollback_started" == true ]]; then
    return
  fi
  rollback_started=true
  trap - ERR
  set +e

  echo "Deployment gate failed; evaluating safe rollback." >&2
  if [[ "$migration_started" != true && "$activation_started" != true ]]; then
    if [[ -n "$maintenance_operation_id" ]]; then
      po_remove_maintenance_marker "$maintenance_operation_id" || true
    fi
    cleanup_preflight
    echo "No schema or release activation occurred; the previous release remains active." >&2
    exit "$failure_status"
  fi
  previous_compose="$current_release/infra/docker/compose.prod.yml"
  if [[ -n "$current_image" && -f "$previous_compose" && -f "$current_release/infra/release-schema.json" ]]; then
    if ! describe_applied_migrations "$rollback_applied" || \
      ! run_release_preflight "$release_directory/infra/release-schema.json" \
        "$current_release/infra/release-schema.json" "$rollback_applied"; then
      docker compose --env-file "$environment_file" -f "$compose_file" stop api worker
      cleanup_preflight
      echo "Rollback refused because the previous release is not compatible with the current schema. Maintenance remains enabled." >&2
      exit "$failure_status"
    fi
    export APP_IMAGE="$current_image"
    previous_revision=$(image_revision "$current_image" 2>/dev/null || true)
    previous_revision=${previous_revision,,}
    if [[ -n "$previous_revision" && "$previous_revision" != "<no value>" ]]; then
      export RELEASE_SHA="$previous_revision"
    fi
    if ! docker compose --env-file "$environment_file" -f "$previous_compose" up -d --wait api worker; then
      cleanup_preflight
      echo "Compatible rollback failed health startup. Maintenance remains enabled." >&2
      exit "$failure_status"
    fi
  else
    docker compose --env-file "$environment_file" -f "$compose_file" stop api worker
    cleanup_preflight
    echo "Rollback metadata is unavailable; services stopped and maintenance remains enabled." >&2
    exit "$failure_status"
  fi

  if [[ -n "$current_release" && -d "$current_release" ]]; then
    ln -sfn "$current_release" /srv/po-flow/current
  fi
  restore_previous_nginx_config
  if ! nginx -t || ! systemctl reload nginx || \
    ! curl --fail --silent --show-error --max-time 10 \
      http://127.0.0.1:8080/api/v1/health/ready >/dev/null; then
    cleanup_preflight
    echo "Rollback health verification failed. Maintenance remains enabled." >&2
    exit "$failure_status"
  fi
  if ! APP_IMAGE="$image_tag" RELEASE_SHA="$release_sha" \
    docker compose --env-file "$environment_file" -f "$compose_file" \
      run --rm --no-deps -T api node dist/cli/record-production-operation.js \
      --operation rollback --operation-id "$maintenance_operation_id" \
      --operator "${PO_FLOW_DEPLOY_OPERATOR:-release-operator}" \
      --reason "verified compatible rollback after deployment failure" \
      --release "$previous_revision"; then
    cleanup_preflight
    echo "Rollback audit recording failed. Maintenance remains enabled." >&2
    exit "$failure_status"
  fi
  if [[ -n "${latest_backup:-}" ]]; then
    if ! po_record_control_operation "$image_tag" "$latest_backup" record-deployment \
      --manifest /backup/manifest.json --operation-id "$maintenance_operation_id" \
      --operation rollback --target-release "$previous_revision" \
      --schema-head "$target_schema" \
      --started-at "$deployment_started_at"; then
      cleanup_preflight
      echo "Rollback gate report failed. Maintenance remains enabled." >&2
      exit "$failure_status"
    fi
  fi
  if ! po_remove_maintenance_marker "$maintenance_operation_id"; then
    cleanup_preflight
    echo "Rollback could not clear its maintenance marker." >&2
    exit "$failure_status"
  fi
  if [[ -n "${latest_backup:-}" ]]; then
    po_record_control_operation "$image_tag" "$latest_backup" refresh-maintenance \
      --manifest /backup/manifest.json || true
  fi
  cleanup_nginx_backup
  cleanup_preflight

  echo "Compatible rollback verified. Database migrations were retained and maintenance was cleared." >&2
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
  local www_index_body
  local www_http_status
  local www_origin_url="https://$public_www_host"
  local www_https_resolver="$public_www_host:443:127.0.0.1"
  local www_http_resolver="$public_www_host:80:127.0.0.1"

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
  www_index_body=$(curl --fail --silent --show-error --resolve "$www_https_resolver" "$www_origin_url/")
  www_http_status=$(curl --silent --resolve "$www_http_resolver" --output /dev/null --write-out '%{http_code}' "http://$public_www_host/")

  grep -Fq 'id="app"' <<<"$index_body"
  grep -Fq '粤ICP备2026124020号' <<<"$index_body"
  grep -Fq 'href="https://beian.miit.gov.cn/"' <<<"$index_body"
  grep -Fq 'id="app"' <<<"$www_index_body"
  grep -Fq '粤ICP备2026124020号' <<<"$www_index_body"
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
  if [[ "$www_http_status" != "308" ]]; then
    echo "www HTTP must redirect to the primary HTTPS origin, received $www_http_status." >&2
    return 1
  fi
  echo "Public web smoke test passed over HTTPS for primary, www and translation pages."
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
applied_file="$preflight_root/applied-before.json"
describe_applied_migrations "$applied_file"
current_manifest="$release_directory/infra/release-schema.json"
if [[ -n "$current_release" && -f "$current_release/infra/release-schema.json" ]]; then
  current_manifest="$current_release/infra/release-schema.json"
fi
run_release_preflight "$current_manifest" \
  "$release_directory/infra/release-schema.json" "$applied_file"

maintenance_operation_id=$(po_new_uuid)
instance_id=$(po_read_instance_id)
deployment_started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
deploy_operator=${PO_FLOW_DEPLOY_OPERATOR:-release-operator}
deploy_reason=${PO_FLOW_DEPLOY_REASON:-verified gated production deployment}
po_create_maintenance_marker "$maintenance_operation_id" "$instance_id" \
  "$deploy_operator" "$deploy_reason" \
  "$release_sha" "$deployment_started_at"
po_wait_for_drain "$maintenance_operation_id"

PO_FLOW_LOCK_HELD=1 \
PO_FLOW_MAINTENANCE_OPERATION_ID="$maintenance_operation_id" \
PO_FLOW_RELEASE_DIRECTORY="$release_directory" \
APP_IMAGE="$image_tag" RELEASE_SHA="$release_sha" \
  bash "$release_directory/infra/scripts/backup.sh"
latest_backup=$(po_resolve_backup_directory "")
PO_FLOW_LOCK_HELD=1 PO_FLOW_RELEASE_DIRECTORY="$release_directory" \
APP_IMAGE="$image_tag" \
  bash "$release_directory/infra/scripts/restore-rehearsal.sh" "$latest_backup"
po_verify_restore_receipt "$image_tag" "$latest_backup"

migration_started=true
APP_IMAGE="$image_tag" RELEASE_SHA="$release_sha" \
  docker compose --env-file "$environment_file" -f "$compose_file" \
    run --rm --no-deps -T api \
    node node_modules/@po-flow/database/dist/migrate.js

activation_started=true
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
    PO_FLOW_RELEASE_DIRECTORY="$release_directory" \
      bash "$release_directory/infra/scripts/health-check.sh"
    APP_IMAGE="$image_tag" RELEASE_SHA="$release_sha" \
      docker compose --env-file "$environment_file" -f "$compose_file" \
        run --rm --no-deps -T api node dist/cli/record-production-operation.js \
        --operation deploy --operation-id "$maintenance_operation_id" \
        --operator "$deploy_operator" --reason "$deploy_reason" \
        --release "$release_sha"
    po_record_control_operation "$image_tag" "$latest_backup" record-deployment \
      --manifest /backup/manifest.json --operation-id "$maintenance_operation_id" \
      --operation deploy --target-release "$release_sha" \
      --schema-head "$target_schema" \
      --started-at "$deployment_started_at"
    po_remove_maintenance_marker "$maintenance_operation_id"
    po_record_control_operation "$image_tag" "$latest_backup" refresh-maintenance \
      --manifest /backup/manifest.json
    deployment_committed=true
    cleanup_nginx_backup
    cleanup_preflight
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
