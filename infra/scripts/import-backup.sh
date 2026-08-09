#!/usr/bin/env bash
set -Eeuo pipefail

release_directory=${PO_FLOW_RELEASE_DIRECTORY:-$(readlink -f /srv/po-flow/current)}
release_directory=$(readlink -f "$release_directory")
source "$release_directory/infra/scripts/lib/production-operations.sh"

artifact=
operator=
reason=
target_environment=
confirmed=false
while (($#)); do
  case "$1" in
    --artifact|--operator|--reason|--target-environment)
      (($# >= 2)) || po_fail "missing value for $1"
      case "$1" in
        --artifact) artifact=$2 ;;
        --operator) operator=$2 ;;
        --reason) reason=$2 ;;
        --target-environment) target_environment=$2 ;;
      esac
      shift 2
      ;;
    --confirm-empty) confirmed=true; shift ;;
    *) po_fail "unsupported import argument: $1" ;;
  esac
done

identity_file=${PO_FLOW_AGE_IDENTITY_FILE:-}
target_root=${PO_FLOW_IMPORT_TARGET_ROOT:-}
target_postgres=${PO_FLOW_IMPORT_POSTGRES_CONTAINER:-}
production_postgres=${PO_FLOW_POSTGRES_CONTAINER:-po-flow-postgres-1}
APP_IMAGE=${APP_IMAGE:-$(docker inspect po-flow-api-1 --format '{{.Config.Image}}')}

for command in age docker flock sha256sum tar readlink openssl; do po_require_command "$command"; done
[[ "$confirmed" == true ]] || po_fail "--confirm-empty is required"
[[ -n "$artifact" && -f "$artifact" && ! -L "$artifact" ]] || po_fail "encrypted artifact must be a regular file"
[[ -n "$identity_file" && -f "$identity_file" && ! -L "$identity_file" ]] || po_fail "PO_FLOW_AGE_IDENTITY_FILE must be a regular file"
identity_mode=$(stat -c %a "$identity_file")
[[ "$identity_mode" == "400" || "$identity_mode" == "600" ]] || po_fail "age identity file must use mode 0400 or 0600"
[[ "$target_environment" =~ ^[a-z][a-z0-9-]{0,63}$ ]] || po_fail "target environment is invalid"
po_validate_operation_text "$operator" "operator"
po_validate_operation_text "$reason" "reason"
[[ -n "$target_root" && "$target_root" == /* ]] || po_fail "PO_FLOW_IMPORT_TARGET_ROOT must be absolute"
if [[ "${PO_FLOW_ALLOW_TEST_TARGET_ROOT:-0}" != "1" ]]; then
  case "$target_root" in
    /srv/po-flow/import-targets/*) ;;
    *) po_fail "import target must remain under /srv/po-flow/import-targets" ;;
  esac
fi
[[ -n "$target_postgres" && "$target_postgres" != "$production_postgres" ]] || \
  po_fail "an isolated non-production PostgreSQL container is required"
docker inspect "$target_postgres" >/dev/null 2>&1 || po_fail "import PostgreSQL container is unavailable"

if [[ -e "$target_root" ]]; then
  [[ -d "$target_root" && ! -L "$target_root" ]] || po_fail "import target is not a real directory"
  [[ -z "$(find "$target_root" -mindepth 1 -maxdepth 1 -print -quit)" ]] || po_fail "import target directory is not empty"
else
  install -d -o root -g root -m 0700 "$target_root"
fi
database_tables=$(docker exec "$target_postgres" psql -U po_flow -d po_flow -Atc \
  "select count(*) from information_schema.tables where table_schema not in ('information_schema','pg_catalog') and table_type = 'BASE TABLE';")
[[ "$database_tables" == "0" ]] || po_fail "import database target is not empty"

PO_FLOW_CONTROL_ROOT="$target_root/control"
PO_FLOW_BACKUP_ROOT="$target_root/backup-staging"
PO_FLOW_ENVIRONMENT="$target_environment"
PO_FLOW_STORAGE_ROOT="$target_root/storage"
install -d -o root -g "${PO_FLOW_RUNTIME_GID:-1000}" -m 0750 "$PO_FLOW_CONTROL_ROOT"
install -d -o root -g root -m 0700 "$PO_FLOW_BACKUP_ROOT"
po_acquire_lock

staging_root=$(mktemp -d "$PO_FLOW_BACKUP_ROOT/.import.XXXXXX")
archive_listing="$staging_root/archive-list.txt"
archive_verbose_listing="$staging_root/archive-list-verbose.txt"
cleanup() {
  rm -rf -- "$staging_root"
}
trap cleanup EXIT

if [[ -f "$artifact.sha256" ]]; then
  (cd "$(dirname "$artifact")" && sha256sum --check --strict "$(basename "$artifact.sha256")")
fi
age --decrypt --identity "$identity_file" "$artifact" | tar --list --file=- >"$archive_listing"
age --decrypt --identity "$identity_file" "$artifact" | tar --list --verbose --file=- >"$archive_verbose_listing"
while IFS= read -r verbose_entry; do
  case "${verbose_entry:0:1}" in
    -|d) ;;
    *) po_fail "encrypted archive contains a link or special filesystem entry" ;;
  esac
done <"$archive_verbose_listing"
backup_id=$(head -n 1 "$archive_listing" | sed 's#/$##')
[[ "$backup_id" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$ ]] || po_fail "encrypted archive has an invalid backup ID"
entry_count=0
while IFS= read -r archive_path; do
  entry_count=$((entry_count + 1))
  (( entry_count <= 10000 )) || po_fail "encrypted archive contains too many entries"
  case "$archive_path" in
    "$backup_id"|"$backup_id"/|"$backup_id"/*) ;;
    *) po_fail "encrypted archive contains an unexpected top-level path" ;;
  esac
  case "$archive_path" in
    /*|../*|*/../*|*/..) po_fail "encrypted archive contains path traversal" ;;
  esac
done <"$archive_listing"
age --decrypt --identity "$identity_file" "$artifact" |
  tar --extract --file=- --directory "$staging_root" --no-same-owner --no-same-permissions
backup_directory="$staging_root/$backup_id"
unsafe_backup_entry=$(find "$backup_directory" ! -type d ! -type f -print -quit)
[[ -z "$unsafe_backup_entry" ]] || po_fail "portable backup extracted an unsafe entry"
unexpected_backup_entry=$(find "$backup_directory" -mindepth 1 -maxdepth 1 \
  ! -name database.dump ! -name storage.tar.gz ! -name manifest.json \
  ! -name gate-report.json ! -name SHA256SUMS -print -quit)
[[ -z "$unexpected_backup_entry" ]] || po_fail "portable backup contains an unexpected file"
PO_FLOW_BACKUP_ROOT="$staging_root" PO_FLOW_POSTGRES_CONTAINER="$target_postgres" \
  APP_IMAGE="$APP_IMAGE" bash "$release_directory/infra/scripts/verify-backup.sh" "$backup_directory"
manifest_environment=$(sed -n 's/.*"environment"[[:space:]]*:[[:space:]]*"\([a-z0-9-]*\)".*/\1/p' "$backup_directory/manifest.json" | head -n 1)
instance_id=$(sed -n 's/.*"instanceId"[[:space:]]*:[[:space:]]*"\([0-9a-f-]*\)".*/\1/p' "$backup_directory/manifest.json" | head -n 1)
[[ "$manifest_environment" == "$target_environment" ]] || po_fail "target environment does not match the backup identity"

operation_id=$(po_new_uuid)
started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
po_create_maintenance_marker "$operation_id" "$instance_id" "$operator" "$reason" "" "$started_at"

docker exec -i "$target_postgres" pg_restore --exit-on-error --no-owner \
  --username=po_flow --dbname=po_flow <"$backup_directory/database.dump"
install -d -o root -g root -m 0700 "$staging_root/restored"
tar --extract --gzip --file "$backup_directory/storage.tar.gz" \
  --directory "$staging_root/restored" --no-same-owner --no-same-permissions
[[ -d "$staging_root/restored/storage" ]] || po_fail "portable storage archive is incomplete"

target_password=${PO_FLOW_IMPORT_POSTGRES_PASSWORD:-}
[[ -n "$target_password" ]] || po_fail "PO_FLOW_IMPORT_POSTGRES_PASSWORD is required"
docker run --rm --network "container:$target_postgres" --read-only --user 0:0 \
  --security-opt no-new-privileges=true --cap-drop ALL \
  --env DATABASE_HOST=127.0.0.1 --env DATABASE_PORT=5432 \
  --env DATABASE_NAME=po_flow --env DATABASE_USER=po_flow \
  --env DATABASE_PASSWORD="$target_password" \
  --volume "$backup_directory:/backup:ro" \
  --volume "$staging_root/restored/storage:/restore/storage:ro" \
  "$APP_IMAGE" node dist/cli/verify-restored-backup.js \
  --manifest /backup/manifest.json --storage-root /restore/storage
docker run --rm --network "container:$target_postgres" --read-only \
  --security-opt no-new-privileges=true --cap-drop ALL \
  --env DATABASE_HOST=127.0.0.1 --env DATABASE_PORT=5432 \
  --env DATABASE_NAME=po_flow --env DATABASE_USER=po_flow \
  --env DATABASE_PASSWORD="$target_password" "$APP_IMAGE" \
  node dist/cli/sanitize-restored-runtime.js --backup-id "$backup_id" \
  --operator "$operator" --reason "$reason" >/dev/null

mv "$staging_root/restored/storage" "$PO_FLOW_STORAGE_ROOT"
docker run --rm --network "container:$target_postgres" --read-only --user 0:0 \
  --security-opt no-new-privileges=true --cap-drop ALL \
  --env NODE_ENV=production --env DATABASE_HOST=127.0.0.1 \
  --env DATABASE_PORT=5432 --env DATABASE_NAME=po_flow \
  --env DATABASE_USER=po_flow --env DATABASE_PASSWORD="$target_password" \
  --env STORAGE_ROOT=/restore/storage --env CONTROL_ROOT=/restore/control \
  --env PO_FLOW_ENVIRONMENT="$target_environment" --env MIGRATION_MODE=verify \
  --env PUBLIC_ORIGIN=https://import-validation.invalid \
  --volume "$PO_FLOW_STORAGE_ROOT:/restore/storage:ro" \
  --volume "$PO_FLOW_CONTROL_ROOT:/restore/control:ro" \
  "$APP_IMAGE" node dist/cli/verify-environment.js >/dev/null
po_remove_maintenance_marker "$operation_id"
ready_file=$(mktemp "$PO_FLOW_CONTROL_ROOT/.import-ready.XXXXXX")
chmod 0640 "$ready_file"
chown root:"${PO_FLOW_RUNTIME_GID:-1000}" "$ready_file"
printf '{"backupId":"%s","environment":"%s","importedAt":"%s","status":"ready","version":1}\n' \
  "$backup_id" "$target_environment" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  >"$ready_file"
mv "$ready_file" "$PO_FLOW_CONTROL_ROOT/import-ready.json"

trap - EXIT
rm -rf -- "$staging_root"
printf 'Encrypted backup imported into verified empty target: %s\n' "$target_root"
