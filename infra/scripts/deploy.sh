#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 <release-directory> <image-tag>" >&2
  exit 64
fi

release_directory=$(realpath "$1")
image_tag=$2
compose_file="$release_directory/infra/docker/compose.prod.yml"
environment_file=/etc/po-flow/compose.env
nginx_config_source="$release_directory/infra/nginx/po-flow.conf"
nginx_config_target=/etc/nginx/sites-available/po-flow
web_directory="$release_directory/apps/web/dist"

if [[ ! -f "$compose_file" || ! -f "$environment_file" || ! -f "$nginx_config_source" ]]; then
  echo "Release or environment configuration is missing." >&2
  exit 66
fi

# Nginx only needs directory traversal; release contents keep their archive modes.
chmod o+x "$release_directory"

install_nginx_config() {
  local backup_file
  local had_existing=false
  backup_file=$(mktemp /etc/nginx/sites-available/po-flow.backup.XXXXXX)
  if [[ -f "$nginx_config_target" ]]; then
    cp --preserve=mode,ownership,timestamps "$nginx_config_target" "$backup_file"
    had_existing=true
  fi
  install -m 0644 "$nginx_config_source" "$nginx_config_target"
  ln -sfn "$nginx_config_target" /etc/nginx/sites-enabled/po-flow
  if ! nginx -t; then
    if [[ "$had_existing" == true ]]; then
      mv "$backup_file" "$nginx_config_target"
    else
      rm "$nginx_config_target"
    fi
    rm -f "$backup_file"
    echo "Deployment failed Nginx configuration verification." >&2
    return 1
  fi
  rm -f "$backup_file"
  systemctl reload nginx
}

extract_web_client() {
  local container_id
  container_id=$(docker create "$image_tag")
  rm -rf "$web_directory"
  mkdir -p "$web_directory"
  if ! docker cp "$container_id:/opt/po-flow-web/." "$web_directory/"; then
    docker rm -f "$container_id" >/dev/null 2>&1 || true
    return 1
  fi
  docker rm -f "$container_id" >/dev/null
  if [[ ! -f "$web_directory/index.html" || ! -f "$web_directory/assets/main.js" ]]; then
    echo "Deployment image does not contain the production web client." >&2
    return 1
  fi
  find "$web_directory" -type d -exec chmod 0755 {} +
  find "$web_directory" -type f -exec chmod 0644 {} +
}

export APP_IMAGE="$image_tag"
if ! docker image inspect "$image_tag" >/dev/null 2>&1; then
  docker compose --env-file "$environment_file" -f "$compose_file" build api
fi
extract_web_client
docker compose --env-file "$environment_file" -f "$compose_file" up -d postgres
if [[ -n "${ADMIN_PASSWORD:-}" ]]; then
  docker compose --env-file "$environment_file" -f "$compose_file" run --rm \
    -e ADMIN_PASSWORD api node dist/cli/create-admin.js
fi
docker compose --env-file "$environment_file" -f "$compose_file" up -d api

for attempt in $(seq 1 30); do
  if curl --fail --silent http://127.0.0.1:8080/api/v1/health/ready >/dev/null; then
    docker compose --env-file "$environment_file" -f "$compose_file" up -d worker
    sleep 2
    if [[ -z $(docker compose --env-file "$environment_file" -f "$compose_file" ps --status running --quiet worker) ]]; then
      docker compose --env-file "$environment_file" -f "$compose_file" logs --tail=100 worker >&2
      echo "Deployment failed worker verification." >&2
      exit 1
    fi
    ln -sfn "$release_directory" /srv/po-flow/current
    install_nginx_config
    echo "Deployment healthy: $image_tag"
    exit 0
  fi
  sleep 2
done

docker compose --env-file "$environment_file" -f "$compose_file" logs --tail=100 api >&2
echo "Deployment failed health verification." >&2
exit 1
