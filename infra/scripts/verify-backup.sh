#!/usr/bin/env bash
set -Eeuo pipefail

backup_root=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
postgres_container=${PO_FLOW_POSTGRES_CONTAINER:-po-flow-postgres-1}
requested_directory=${1:-}

fail() {
  printf 'Backup verification failed: %s\n' "$*" >&2
  exit 1
}

backup_root=$(readlink -f -- "$backup_root")
[[ -d "$backup_root" ]] || fail "backup root does not exist: $backup_root"

if [[ -z "$requested_directory" ]]; then
  requested_directory=$(find "$backup_root" -mindepth 1 -maxdepth 1 -type d \
    -printf '%T@ %p\n' | sort -n | tail -n 1 | cut -d' ' -f2-)
fi
[[ -n "$requested_directory" ]] || fail "no backup directory was found"
[[ -d "$requested_directory" ]] || fail "backup directory does not exist: $requested_directory"

backup_directory=$(readlink -f -- "$requested_directory")
case "$backup_directory" in
  "$backup_root"/*) ;;
  *) fail "backup directory is outside $backup_root" ;;
esac

for required_file in database.dump storage.tar.gz SHA256SUMS; do
  [[ -f "$backup_directory/$required_file" ]] || \
    fail "missing $required_file in $backup_directory"
done

(
  cd "$backup_directory"
  sha256sum --check SHA256SUMS
)

validate_storage_archive() {
  local archive_path

  while IFS= read -r archive_path; do
    case "$archive_path" in
      storage|storage/) ;;
      storage/*) ;;
      *) fail "storage archive contains an unexpected path: $archive_path" ;;
    esac

    case "$archive_path" in
      /*|../*|*/../*|*/..) fail "storage archive contains an unsafe path: $archive_path" ;;
    esac
  done < <(tar --list --gzip --file "$backup_directory/storage.tar.gz")
}

gzip --test "$backup_directory/storage.tar.gz"
validate_storage_archive

docker inspect "$postgres_container" >/dev/null 2>&1 || \
  fail "PostgreSQL container is not available: $postgres_container"
docker exec -i "$postgres_container" pg_restore --list \
  <"$backup_directory/database.dump" >/dev/null

printf 'Backup verified: %s\n' "$backup_directory"
