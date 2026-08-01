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

if [[ ! -f "$compose_file" || ! -f "$environment_file" ]]; then
  echo "Release or environment configuration is missing." >&2
  exit 66
fi

export APP_IMAGE="$image_tag"
if ! docker image inspect "$image_tag" >/dev/null 2>&1; then
  docker compose --env-file "$environment_file" -f "$compose_file" build api
fi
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
    echo "Deployment healthy: $image_tag"
    exit 0
  fi
  sleep 2
done

docker compose --env-file "$environment_file" -f "$compose_file" logs --tail=100 api >&2
echo "Deployment failed health verification." >&2
exit 1
