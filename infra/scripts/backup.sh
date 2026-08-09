#!/usr/bin/env bash
set -Eeuo pipefail

release_directory=${PO_FLOW_RELEASE_DIRECTORY:-$(readlink -f /srv/po-flow/current)}
release_directory=$(readlink -f "$release_directory")
source "$release_directory/infra/scripts/lib/production-operations.sh"

PO_FLOW_BACKUP_ROOT=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
PO_FLOW_CONTROL_ROOT=${PO_FLOW_CONTROL_ROOT:-/srv/po-flow/control}
PO_FLOW_STORAGE_ROOT=${PO_FLOW_STORAGE_ROOT:-/srv/po-flow/storage}
PO_FLOW_POSTGRES_CONTAINER=${PO_FLOW_POSTGRES_CONTAINER:-po-flow-postgres-1}
PO_FLOW_ENVIRONMENT=${PO_FLOW_ENVIRONMENT:-production}
environment_file=${PO_FLOW_COMPOSE_ENV_FILE:-/etc/po-flow/compose.env}
compose_file="$release_directory/infra/docker/compose.prod.yml"
operator=${PO_FLOW_BACKUP_OPERATOR:-scheduled-backup}
reason=${PO_FLOW_BACKUP_REASON:-scheduled verified production backup}
release_sha=${RELEASE_SHA:-$(basename "$release_directory")}
release_sha=${release_sha,,}

for command in docker flock sha256sum tar curl readlink openssl; do po_require_command "$command"; done
[[ "$release_sha" =~ ^[0-9a-f]{7,40}$ ]] || po_fail "release revision is invalid"
po_initialize_directories
if [[ "${PO_FLOW_LOCK_HELD:-0}" != "1" ]]; then po_acquire_lock; fi

operation_id=$(po_new_uuid)
maintenance_operation_id=${PO_FLOW_MAINTENANCE_OPERATION_ID:-$operation_id}
instance_id=$(po_read_instance_id)
started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
backup_id="$timestamp-$(openssl rand -hex 4)"
temporary_directory="$PO_FLOW_BACKUP_ROOT/.$backup_id.tmp"
destination="$PO_FLOW_BACKUP_ROOT/$backup_id"
APP_IMAGE=${APP_IMAGE:-$(docker inspect po-flow-api-1 --format '{{.Config.Image}}')}
export APP_IMAGE RELEASE_SHA="$release_sha"

cleanup() {
  local status=$?
  if [[ -z "${PO_FLOW_MAINTENANCE_OPERATION_ID:-}" ]]; then
    po_remove_maintenance_marker "$maintenance_operation_id" >/dev/null 2>&1 || true
  fi
  if [[ -d "$temporary_directory" ]]; then
    rm -rf -- "$temporary_directory"
  fi
  exit "$status"
}
trap cleanup EXIT

[[ ! -e "$destination" && ! -e "$temporary_directory" ]] || po_fail "backup ID already exists"
install -d -o root -g root -m 0700 "$temporary_directory"
if [[ -z "${PO_FLOW_MAINTENANCE_OPERATION_ID:-}" ]]; then
  po_create_maintenance_marker "$maintenance_operation_id" "$instance_id" "$operator" "$reason" "$release_sha" "$started_at"
fi
po_wait_for_drain "$maintenance_operation_id"

docker exec "$PO_FLOW_POSTGRES_CONTAINER" pg_dump \
  --format=custom --no-owner --username=po_flow --dbname=po_flow \
  --exclude-table-data=public.sessions \
  --exclude-table-data=public.login_throttle_buckets \
  --exclude-table-data=public.jobs \
  --exclude-table-data=public.worker_heartbeats \
  --exclude-table-data=public.idempotency_records \
  >"$temporary_directory/database.dump"
tar --create --gzip --file "$temporary_directory/storage.tar.gz" -C "$(dirname "$PO_FLOW_STORAGE_ROOT")" "$(basename "$PO_FLOW_STORAGE_ROOT")"

docker compose --env-file "$environment_file" -f "$compose_file" \
  run --rm --no-deps -T api \
  node dist/cli/describe-backup.js \
  --backup-id "$backup_id" --created-at "$started_at" --release "$release_sha" \
  >"$temporary_directory/manifest.json"
po_run_backup_cli "$APP_IMAGE" "$temporary_directory" report \
  --manifest /backup/manifest.json --operation-id "$operation_id" \
  >"$temporary_directory/gate-report.json"
(
  cd "$temporary_directory"
  sha256sum database.dump storage.tar.gz manifest.json gate-report.json >SHA256SUMS
)

bash "$release_directory/infra/scripts/verify-backup.sh" "$temporary_directory"
mv "$temporary_directory" "$destination"
verified_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
if [[ -z "${PO_FLOW_MAINTENANCE_OPERATION_ID:-}" ]]; then
  po_remove_maintenance_marker "$maintenance_operation_id"
fi
po_record_control_operation "$APP_IMAGE" "$destination" record \
  --manifest /backup/manifest.json --report /backup/gate-report.json \
  --operation-id "$operation_id" --verified-at "$verified_at"

if [[ -n "${PO_FLOW_OFFSITE_REMOTE:-}" ]]; then
  bash "$release_directory/infra/scripts/offsite-backup.sh" "$destination"
fi

find "$PO_FLOW_BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d \
  -name '????????T??????Z-????????' -mtime +"${PO_FLOW_BACKUP_RETENTION_DAYS:-14}" \
  -exec test -f '{}/manifest.json' \; -print -exec rm -rf -- {} +

trap - EXIT
printf 'Verified backup published: %s\n' "$destination"
