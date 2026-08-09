#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -ne 5 ]]; then
  echo "Usage: $0 <initialize|adopt> <release-directory> <image-tag> <operator> <reason>" >&2
  exit 64
fi

mode=$1
release_directory=$(realpath "$2")
image_tag=$3
operator=$4
reason=$5
case "$mode" in initialize|adopt) ;; *) echo "Mode must be initialize or adopt." >&2; exit 64 ;; esac
case "$release_directory" in
  /srv/po-flow/releases/*) ;;
  *) echo "Release directory must be under /srv/po-flow/releases." >&2; exit 64 ;;
esac
[[ ${EUID:-$(id -u)} -eq 0 ]] || {
  echo "Production environment preparation must run as root." >&2
  exit 77
}

compose_file="$release_directory/infra/docker/compose.prod.yml"
compose_environment=/etc/po-flow/compose.env
api_environment=/etc/po-flow/api.env
[[ -f "$compose_file" && -f "$compose_environment" && -f "$api_environment" ]] || {
  echo "Release or root-only production environment files are missing." >&2
  exit 66
}
source "$release_directory/infra/scripts/lib/production-operations.sh"
if grep -Eq '^[[:space:]]*DATABASE_URL=' "$api_environment"; then
  po_fail "production API environment must use raw database components, not DATABASE_URL"
fi
po_validate_operation_text "$operator" operator
po_validate_operation_text "$reason" reason
docker image inspect "$image_tag" >/dev/null 2>&1 || po_fail "application image is unavailable"
release_sha=$(basename "$release_directory" | tr '[:upper:]' '[:lower:]')
image_revision=$(docker image inspect \
  --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
  "$image_tag" | tr '[:upper:]' '[:lower:]')
[[ "$release_sha" =~ ^[0-9a-f]{7,40}$ && -n "$image_revision" && "$image_revision" != "<no value>" ]] || \
  po_fail "release or image revision identity is invalid"
if [[ "$release_sha" != "$image_revision" && "$release_sha" != "$image_revision"* && "$image_revision" != "$release_sha"* ]]; then
  po_fail "application image revision does not match the release directory"
fi

PO_FLOW_BACKUP_ROOT=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
PO_FLOW_CONTROL_ROOT=${PO_FLOW_CONTROL_ROOT:-/srv/po-flow/control}
PO_FLOW_STORAGE_ROOT=${PO_FLOW_STORAGE_ROOT:-/srv/po-flow/storage}
PO_FLOW_ENVIRONMENT=${PO_FLOW_ENVIRONMENT:-production}
runtime_uid=${PO_FLOW_RUNTIME_UID:-1000}
runtime_gid=${PO_FLOW_RUNTIME_GID:-1000}
po_initialize_directories
install -d -o "$runtime_uid" -g "$runtime_gid" -m 0750 "$PO_FLOW_STORAGE_ROOT"
po_acquire_lock

if [[ "$mode" == adopt && "${CONFIRM_EXISTING_ENVIRONMENT_BACKUP:-false}" != true ]]; then
  po_fail "adoption requires CONFIRM_EXISTING_ENVIRONMENT_BACKUP=true after a verified legacy database and storage backup"
fi

docker compose --env-file "$compose_environment" -f "$compose_file" up -d --wait postgres
postgres_container=$(docker compose --env-file "$compose_environment" -f "$compose_file" ps --quiet postgres)
[[ -n "$postgres_container" ]] || po_fail "production PostgreSQL container was not found"
database_password=$(docker inspect "$postgres_container" \
  --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | sed -n 's/^POSTGRES_PASSWORD=//p' | tail -n 1)
[[ -n "$database_password" ]] || po_fail "POSTGRES_PASSWORD is missing from the Compose environment"

runtime_arguments=(
  --rm
  --network "container:$postgres_container"
  --read-only
  --tmpfs /tmp:size=32m,mode=1777
  --env-file "$api_environment"
  --env NODE_ENV=production
  --env DATABASE_HOST=127.0.0.1
  --env DATABASE_PORT=5432
  --env DATABASE_NAME=po_flow
  --env DATABASE_USER=po_flow
  --env DATABASE_PASSWORD
  --env "STORAGE_ROOT=/environment/storage"
  --env "CONTROL_ROOT=/environment/control"
  --env "PO_FLOW_ENVIRONMENT=$PO_FLOW_ENVIRONMENT"
  --env MIGRATION_MODE=verify
  --volume "$PO_FLOW_STORAGE_ROOT:/environment/storage"
  --volume "$PO_FLOW_CONTROL_ROOT:/environment/control"
)

run_image() {
  DATABASE_PASSWORD="$database_password" docker run "${runtime_arguments[@]}" \
    "$image_tag" "$@"
}

if [[ "$mode" == adopt ]]; then
  run_image \
    node node_modules/@po-flow/database/dist/migrate.js
  confirmation=--confirm-adopt
  command=adopt-environment.js
else
  confirmation=--confirm-empty
  command=initialize-environment.js
fi

run_image node "dist/cli/$command" \
  "$confirmation" --operator "$operator" --reason "$reason"
run_image \
  node dist/cli/verify-environment.js

printf 'Production environment %s and verified. Reference data and administrator provisioning remain explicit.\n' \
  "$([[ "$mode" == adopt ]] && printf adopted || printf initialized)"
