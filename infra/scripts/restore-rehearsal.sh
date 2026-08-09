#!/usr/bin/env bash
set -Eeuo pipefail

backup_root=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
postgres_container=${PO_FLOW_POSTGRES_CONTAINER:-po-flow-postgres-1}
requested_directory=${1:-}

fail() {
  printf 'Restore rehearsal failed: %s\n' "$*" >&2
  exit 1
}

backup_root=$(readlink -f -- "$backup_root")
[[ -d "$backup_root" ]] || fail "backup root does not exist: $backup_root"

if [[ -z "$requested_directory" ]]; then
  requested_directory=$(find "$backup_root" -mindepth 1 -maxdepth 1 -type d \
    -printf '%T@ %p\n' | sort -n | tail -n 1 | cut -d' ' -f2-)
fi
[[ -n "$requested_directory" ]] || fail "no backup directory was found"
backup_directory=$(readlink -f -- "$requested_directory")

release_directory=$(readlink -f /srv/po-flow/current)
bash "$release_directory/infra/scripts/verify-backup.sh" "$backup_directory"

postgres_image=$(docker inspect --format '{{.Config.Image}}' "$postgres_container")
[[ -n "$postgres_image" ]] || fail "could not determine the production PostgreSQL image"

rehearsal_container="po-flow-restore-rehearsal-$$"
rehearsal_password="restore-rehearsal-only-$$"
storage_rehearsal_root=""

cleanup() {
  docker rm --force "$rehearsal_container" >/dev/null 2>&1 || true
  if [[ -n "$storage_rehearsal_root" && -d "$storage_rehearsal_root" ]]; then
    case "$storage_rehearsal_root" in
      /tmp/po-flow-storage-restore.*) rm -rf -- "$storage_rehearsal_root" ;;
      *) printf "Refusing to remove an unexpected restore directory: %s\n" "$storage_rehearsal_root" >&2 ;;
    esac
  fi
}
trap cleanup EXIT

storage_rehearsal_root=$(mktemp -d /tmp/po-flow-storage-restore.XXXXXX)
tar --extract --gzip --file "$backup_directory/storage.tar.gz" --directory "$storage_rehearsal_root" --no-same-owner --no-same-permissions
[[ -d "$storage_rehearsal_root/storage" ]] || fail "storage archive did not contain a storage directory"
unsafe_storage_entry=$(find "$storage_rehearsal_root/storage" ! -type d ! -type f -print -quit)
[[ -z "$unsafe_storage_entry" ]] || fail "storage archive extracted an unsafe entry: $unsafe_storage_entry"

printf 'Starting isolated PostgreSQL container %s using %s\n' \
  "$rehearsal_container" "$postgres_image"
docker run --detach --rm \
  --name "$rehearsal_container" \
  --network none \
  --memory 768m \
  --cpus 1 \
  --security-opt no-new-privileges=true \
  --env POSTGRES_DB=po_flow \
  --env POSTGRES_USER=po_flow \
  --env POSTGRES_PASSWORD="$rehearsal_password" \
  "$postgres_image" >/dev/null

ready=0
for _ in $(seq 1 60); do
  if docker exec "$rehearsal_container" pg_isready -U po_flow -d po_flow >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
[[ "$ready" == "1" ]] || fail "isolated PostgreSQL did not become ready"

docker exec -i "$rehearsal_container" pg_restore \
  --exit-on-error \
  --no-owner \
  --username=po_flow \
  --dbname=po_flow \
  <"$backup_directory/database.dump"

public_table_count=$(docker exec "$rehearsal_container" psql \
  --username=po_flow \
  --dbname=po_flow \
  --tuples-only \
  --no-align \
  --command="select count(*) from information_schema.tables where table_schema = 'public';")
public_table_count=${public_table_count//[[:space:]]/}
[[ "$public_table_count" =~ ^[0-9]+$ ]] || fail "could not count restored public tables"
(( public_table_count > 0 )) || fail "restore completed without any public tables"

storage_keys=$(docker exec "$rehearsal_container" psql --username=po_flow --dbname=po_flow --tuples-only --no-align --command="select storage_key from source_files union select storage_key from generated_files union select storage_key from comment_import_batches union select storage_key from style_images order by 1;")
storage_key_count=0
while IFS= read -r storage_key; do
  [[ -z "$storage_key" ]] && continue
  case "$storage_key" in
    ""|/*|..|../*|*/../*|*/..) fail "database references an unsafe storage key: $storage_key" ;;
  esac
  [[ -f "$storage_rehearsal_root/storage/$storage_key" ]] || fail "referenced storage object is missing from the archive: $storage_key"
  storage_key_count=$((storage_key_count + 1))
done <<< "$storage_keys"
printf "Storage restore verification passed: %s object references matched the archive.\n" "$storage_key_count"

printf 'Restore rehearsal passed: %s public tables restored from %s.\n' \
  "$public_table_count" "$backup_directory"
