#!/usr/bin/env bash
set -Eeuo pipefail

release_directory=${PO_FLOW_RELEASE_DIRECTORY:-$(readlink -f /srv/po-flow/current)}
release_directory=$(readlink -f "$release_directory")
source "$release_directory/infra/scripts/lib/production-operations.sh"

PO_FLOW_BACKUP_ROOT=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
PO_FLOW_CONTROL_ROOT=${PO_FLOW_CONTROL_ROOT:-/srv/po-flow/control}
PO_FLOW_POSTGRES_CONTAINER=${PO_FLOW_POSTGRES_CONTAINER:-po-flow-postgres-1}
requested_directory=${1:-}
backup_directory=$(po_resolve_backup_directory "$requested_directory")
APP_IMAGE=${APP_IMAGE:-$(docker inspect po-flow-api-1 --format '{{.Config.Image}}')}
verifier_release=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$APP_IMAGE")
verifier_release=${verifier_release,,}
[[ "$verifier_release" =~ ^[0-9a-f]{7,40}$ ]] || po_fail "verifier image revision is invalid"

po_initialize_directories
if [[ "${PO_FLOW_LOCK_HELD:-0}" != "1" ]]; then po_acquire_lock; fi
bash "$release_directory/infra/scripts/verify-backup.sh" "$backup_directory"

postgres_image=$(docker inspect --format '{{.Config.Image}}' "$PO_FLOW_POSTGRES_CONTAINER")
rehearsal_container="po-flow-restore-rehearsal-$$"
rehearsal_password="$(openssl rand -hex 24)"
storage_rehearsal_root=$(mktemp -d /tmp/po-flow-storage-restore.XXXXXX)
operation_id=$(po_new_uuid)

cleanup() {
  docker rm --force "$rehearsal_container" >/dev/null 2>&1 || true
  case "$storage_rehearsal_root" in
    /tmp/po-flow-storage-restore.*) rm -rf -- "$storage_rehearsal_root" ;;
    *) po_fail "refusing to remove an unexpected rehearsal directory" ;;
  esac
}
trap cleanup EXIT

tar --extract --gzip --file "$backup_directory/storage.tar.gz" \
  --directory "$storage_rehearsal_root" --no-same-owner --no-same-permissions
[[ -d "$storage_rehearsal_root/storage" ]] || po_fail "storage archive has no storage root"
unsafe_entry=$(find "$storage_rehearsal_root/storage" ! -type d ! -type f -print -quit)
[[ -z "$unsafe_entry" ]] || po_fail "storage archive extracted an unsafe entry"

docker run --detach --rm --name "$rehearsal_container" --network none \
  --memory 768m --cpus 1 --security-opt no-new-privileges=true \
  --env POSTGRES_DB=po_flow --env POSTGRES_USER=po_flow \
  --env POSTGRES_PASSWORD="$rehearsal_password" "$postgres_image" >/dev/null
ready=0
for _ in $(seq 1 60); do
  if docker exec "$rehearsal_container" pg_isready -U po_flow -d po_flow >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
[[ "$ready" == "1" ]] || po_fail "isolated PostgreSQL did not become ready"

docker exec -i "$rehearsal_container" pg_restore --exit-on-error --no-owner \
  --username=po_flow --dbname=po_flow <"$backup_directory/database.dump"
database_url="postgresql://po_flow:$rehearsal_password@127.0.0.1:5432/po_flow"
docker run --rm --network "container:$rehearsal_container" --read-only --user 0:0 \
  --security-opt no-new-privileges=true --cap-drop ALL \
  --env DATABASE_URL="$database_url" \
  --volume "$backup_directory:/backup:ro" \
  --volume "$storage_rehearsal_root/storage:/restore/storage:ro" \
  "$APP_IMAGE" node dist/cli/verify-restored-backup.js \
  --manifest /backup/manifest.json --storage-root /restore/storage \
  --schema-mode backup

runtime_rows=$(docker exec "$rehearsal_container" psql -U po_flow -d po_flow -Atc \
  'select (select count(*) from sessions) + (select count(*) from login_throttle_buckets) + (select count(*) from jobs) + (select count(*) from worker_heartbeats) + (select count(*) from idempotency_records);')
[[ "$runtime_rows" == "0" ]] || po_fail "restored backup retained excluded runtime state"
docker run --rm --network "container:$rehearsal_container" --read-only \
  --security-opt no-new-privileges=true --cap-drop ALL \
  --env DATABASE_URL="$database_url" "$APP_IMAGE" \
  node node_modules/@po-flow/database/dist/migrate.js
docker run --rm --network "container:$rehearsal_container" --read-only --user 0:0 \
  --security-opt no-new-privileges=true --cap-drop ALL \
  --env DATABASE_URL="$database_url" \
  --volume "$backup_directory:/backup:ro" \
  --volume "$storage_rehearsal_root/storage:/restore/storage:ro" \
  "$APP_IMAGE" node dist/cli/verify-restored-backup.js \
  --manifest /backup/manifest.json --storage-root /restore/storage \
  --schema-mode upgraded
docker run --rm --network "container:$rehearsal_container" --read-only \
  --security-opt no-new-privileges=true --cap-drop ALL \
  --env DATABASE_URL="$database_url" "$APP_IMAGE" \
  node dist/cli/sanitize-restored-runtime.js \
  --operator restore-rehearsal --reason "verified isolated restore runtime sanitation" >/dev/null

completed_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
po_record_control_operation "$APP_IMAGE" "$backup_directory" record-rehearsal \
  --manifest /backup/manifest.json --operation-id "$operation_id" \
  --completed-at "$completed_at" --verifier-release "$verifier_release"

printf 'Restore rehearsal passed for %s; receipt expires in seven days.\n' "$backup_directory"
