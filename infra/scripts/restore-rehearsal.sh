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

cleanup() {
  docker rm --force "$rehearsal_container" >/dev/null 2>&1 || true
}
trap cleanup EXIT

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

printf 'Restore rehearsal passed: %s public tables restored from %s.\n' \
  "$public_table_count" "$backup_directory"
