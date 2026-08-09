#!/usr/bin/env bash
set -Eeuo pipefail

release_directory=${PO_FLOW_RELEASE_DIRECTORY:-$(readlink -f /srv/po-flow/current)}
release_directory=$(readlink -f "$release_directory")
source "$release_directory/infra/scripts/lib/production-operations.sh"

PO_FLOW_BACKUP_ROOT=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
PO_FLOW_POSTGRES_CONTAINER=${PO_FLOW_POSTGRES_CONTAINER:-po-flow-postgres-1}
requested_directory=${1:-}
backup_directory=$(po_resolve_backup_directory "$requested_directory")
APP_IMAGE=${APP_IMAGE:-$(docker inspect po-flow-api-1 --format '{{.Config.Image}}')}

for required_file in database.dump storage.tar.gz manifest.json gate-report.json SHA256SUMS; do
  [[ -f "$backup_directory/$required_file" && ! -L "$backup_directory/$required_file" ]] || \
    po_fail "backup set is missing a required regular file: $required_file"
done

expected_checksum_entries=$'database.dump\ngate-report.json\nmanifest.json\nstorage.tar.gz'
actual_checksum_entries=$(awk '{print $2}' "$backup_directory/SHA256SUMS" | sed 's/^\*//' | sort)
[[ "$actual_checksum_entries" == "$expected_checksum_entries" ]] || \
  po_fail "checksum catalog contains missing or unexpected entries"
(
  cd "$backup_directory"
  sha256sum --check --strict SHA256SUMS
)

gzip --test "$backup_directory/storage.tar.gz"
while IFS= read -r archive_path; do
  case "$archive_path" in
    storage|storage/|storage/*) ;;
    *) po_fail "storage archive contains an unexpected path" ;;
  esac
  case "$archive_path" in
    /*|../*|*/../*|*/..) po_fail "storage archive contains path traversal" ;;
  esac
done < <(tar --list --gzip --file "$backup_directory/storage.tar.gz")

docker inspect "$PO_FLOW_POSTGRES_CONTAINER" >/dev/null 2>&1 || \
  po_fail "PostgreSQL container is unavailable"
dump_catalog=$(docker exec -i "$PO_FLOW_POSTGRES_CONTAINER" pg_restore --list <"$backup_directory/database.dump")
for excluded_table in sessions login_throttle_buckets jobs worker_heartbeats idempotency_records; do
  if grep -Eq "TABLE DATA public $excluded_table " <<<"$dump_catalog"; then
    po_fail "runtime table data was included in the durable backup: $excluded_table"
  fi
done

report_operation_id=$(sed -n 's/.*"operationId"[[:space:]]*:[[:space:]]*"\([0-9a-f-]*\)".*/\1/p' "$backup_directory/gate-report.json" | head -n 1)
[[ "$report_operation_id" =~ ^[0-9a-f-]{36}$ ]] || po_fail "gate report operation ID is invalid"
po_run_backup_cli "$APP_IMAGE" "$backup_directory" verify \
  --manifest /backup/manifest.json --report /backup/gate-report.json \
  --operation-id "$report_operation_id" >/dev/null

directory_name=$(basename "$backup_directory")
if [[ "$directory_name" != .* && ! "$directory_name" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$ ]]; then
  po_fail "published backup directory name is invalid"
fi
if [[ "$directory_name" != .* ]] && ! grep -Fq "\"backupId\": \"$directory_name\"" "$backup_directory/manifest.json"; then
  po_fail "backup directory does not match the manifest backup ID"
fi

printf 'Backup verified: %s\n' "$backup_directory"
