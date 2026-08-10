#!/usr/bin/env bash
set -Eeuo pipefail

repository_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
source "$repository_root/infra/scripts/lib/production-operations.sh"

app_image=${RECOVERY_APP_IMAGE:?RECOVERY_APP_IMAGE is required}
postgres_image=${RECOVERY_POSTGRES_IMAGE:-postgres:17-alpine}
run_suffix=${GITHUB_RUN_ID:-$$}-$$
source_container="po-flow-recovery-source-$run_suffix"
target_container="po-flow-recovery-target-$run_suffix"
recovery_root=$(mktemp -d "${TMPDIR:-/tmp}/po-flow-recovery-evidence.XXXXXX")
source_storage="$recovery_root/source/storage"
source_control="$recovery_root/source/control"
restored_root="$recovery_root/restored"
backup_root="$recovery_root/backups"
backup_id=20260810T040506Z-c1e1d00d
backup_directory="$backup_root/$backup_id"
instance_id=10000000-0000-4000-8000-000000000099
operation_id=20000000-0000-4000-8000-000000000099
release=abcdef0123456789abcdef0123456789abcdef01
database_password=recovery-evidence-only

cleanup() {
  docker rm -f "$source_container" "$target_container" >/dev/null 2>&1 || true
  if [[ -d "$recovery_root" ]] && docker image inspect "$app_image" >/dev/null 2>&1; then
    docker run --rm --user 0:0 --network none \
      --volume "$recovery_root:/recovery" \
      "$app_image" chown -R "$(id -u):$(id -g)" /recovery >/dev/null 2>&1 || true
  fi

  case "$recovery_root" in
    "${TMPDIR:-/tmp}"/po-flow-recovery-evidence.*) rm -rf -- "$recovery_root" ;;
    *) printf 'Refusing to remove unexpected recovery evidence path: %s\n' "$recovery_root" >&2 ;;
  esac
}
trap cleanup EXIT

for command in age age-keygen docker sha256sum tar; do po_require_command "$command"; done
docker image inspect "$app_image" >/dev/null
docker image inspect "$postgres_image" >/dev/null
mkdir -p "$source_storage/source" "$source_control" "$restored_root" "$backup_directory"
chmod 0755 "$recovery_root" "$recovery_root/source" "$source_storage" "$source_control" "$restored_root" "$backup_root" "$backup_directory"

printf 'durable recovery evidence\n' >"$source_storage/source/evidence.txt"
file_sha=$(sha256sum "$source_storage/source/evidence.txt" | awk '{print $1}')
created_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '{"createdAt":"%s","environment":"recovery-ci","instanceId":"%s","version":1}\n' \
  "$created_at" "$instance_id" >"$source_storage/.po-flow-identity.json"
chmod 0640 "$source_storage/.po-flow-identity.json"

start_postgres() {
  local name=$1
  docker run --detach --rm --name "$name" --network none \
    --env POSTGRES_DB=po_flow --env POSTGRES_USER=po_flow \
    --env POSTGRES_PASSWORD="$database_password" "$postgres_image" >/dev/null
  for _ in $(seq 1 60); do
    if docker exec "$name" pg_isready -U po_flow -d po_flow >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  po_fail "isolated PostgreSQL did not become ready: $name"
}

app_database_url="postgresql://po_flow:$database_password@127.0.0.1:5432/po_flow"
run_app() {
  local database_container=$1
  shift
  docker run --rm --user 0:0 --network "container:$database_container" \
    --read-only --tmpfs /tmp:size=64m,mode=1777 \
    --env DATABASE_URL="$app_database_url" "$app_image" "$@"
}

run_configured_app() {
  local database_container=$1
  shift
  docker run --rm --user 0:0 --network "container:$database_container" \
    --read-only --tmpfs /tmp:size=64m,mode=1777 \
    --env DATABASE_URL="$app_database_url" \
    --env NODE_ENV=development --env MIGRATION_MODE=verify \
    --env PO_FLOW_ENVIRONMENT=recovery-ci \
    --env PUBLIC_ORIGIN=http://recovery.invalid \
    --env SESSION_COOKIE_SECURE=false \
    --env STORAGE_ROOT=/evidence/storage --env CONTROL_ROOT=/evidence/control \
    --volume "$source_storage:/evidence/storage:ro" \
    --volume "$source_control:/evidence/control:ro" \
    "$app_image" "$@"
}

start_postgres "$source_container"
start_postgres "$target_container"
run_app "$source_container" node node_modules/@po-flow/database/dist/migrate.js

docker exec -i "$source_container" psql -v ON_ERROR_STOP=1 -U po_flow -d po_flow <<SQL
insert into environment_instances (key, instance_id, environment)
values ('primary', '$instance_id', 'recovery-ci');
insert into users (id, username, display_name, password_hash)
values ('40000000-0000-4000-8000-000000000099', 'recovery-admin', 'Recovery Admin', 'not-a-real-login-hash');
insert into audit_events (actor_id, action, entity_type, source_client, reason)
values ('40000000-0000-4000-8000-000000000099', 'system.recovery_fixture', 'system', 'system', 'isolated CI evidence');
insert into source_files (sha256, original_name, stored_name, storage_key, media_type, size_bytes)
values ('$file_sha', 'evidence.txt', 'evidence.txt', 'source/evidence.txt', 'text/plain', 26);
insert into sessions (user_id, token_hash, csrf_token_hash, expires_at)
values ('40000000-0000-4000-8000-000000000099', repeat('a', 64), repeat('b', 64), now() + interval '1 day');
insert into login_throttle_buckets (dimension, key_hash, failure_count)
values ('ip', repeat('c', 64), 1);
insert into jobs (type, payload) values ('recovery-fixture', '{}'::jsonb);
insert into worker_heartbeats (worker_id, process_started_at) values ('recovery-worker', now());
insert into idempotency_records (actor_id, principal_key, scope, key, request_hash, expires_at)
values ('40000000-0000-4000-8000-000000000099', 'recovery-admin', 'fixture', 'once', repeat('d', 64), now() + interval '1 day');
SQL

docker exec "$source_container" pg_dump --format=custom --no-owner \
  --username=po_flow --dbname=po_flow \
  --exclude-table-data=public.sessions \
  --exclude-table-data=public.login_throttle_buckets \
  --exclude-table-data=public.jobs \
  --exclude-table-data=public.worker_heartbeats \
  --exclude-table-data=public.idempotency_records \
  >"$backup_directory/database.dump"
tar --create --gzip --file "$backup_directory/storage.tar.gz" \
  -C "$(dirname "$source_storage")" "$(basename "$source_storage")"
run_configured_app "$source_container" node dist/cli/describe-backup.js \
  --backup-id "$backup_id" --created-at "$created_at" --release "$release" \
  >"$backup_directory/manifest.json"
docker run --rm --user 0:0 --network none --read-only \
  --volume "$backup_directory:/backup:ro" "$app_image" \
  node dist/cli/backup-operation.js report --manifest /backup/manifest.json \
  --operation-id "$operation_id" >"$backup_directory/gate-report.json"
(
  cd "$backup_directory"
  sha256sum database.dump storage.tar.gz manifest.json gate-report.json >SHA256SUMS
  sha256sum --check --strict SHA256SUMS >/dev/null
)
docker run --rm --user 0:0 --network none --read-only \
  --volume "$backup_directory:/backup:ro" "$app_image" \
  node dist/cli/backup-operation.js verify --manifest /backup/manifest.json \
  --report /backup/gate-report.json --operation-id "$operation_id" >/dev/null

corrupt_root="$recovery_root/corrupt"
cp -R "$backup_directory" "$corrupt_root"
printf 'tampered\n' >>"$corrupt_root/database.dump"
if (cd "$corrupt_root" && sha256sum --check --strict SHA256SUMS >/dev/null 2>&1); then
  po_fail "tampered checksum fixture was accepted"
fi
dump_size=$(wc -c <"$backup_directory/database.dump" | tr -d ' ')
dd if="$backup_directory/database.dump" of="$recovery_root/corrupt.dump" bs=1 count=$((dump_size / 2)) status=none
if docker exec -i "$target_container" pg_restore --list <"$recovery_root/corrupt.dump" >/dev/null 2>&1; then
  po_fail "corrupt PostgreSQL dump fixture was accepted"
fi

docker exec -i "$target_container" pg_restore --exit-on-error --no-owner \
  --username=po_flow --dbname=po_flow <"$backup_directory/database.dump"
tar --extract --gzip --file "$backup_directory/storage.tar.gz" --directory "$restored_root"
docker run --rm --user 0:0 --network "container:$target_container" --read-only \
  --tmpfs /tmp:size=64m,mode=1777 --env DATABASE_URL="$app_database_url" \
  --volume "$backup_directory:/backup:ro" \
  --volume "$restored_root/storage:/restore/storage:ro" "$app_image" \
  node dist/cli/verify-restored-backup.js --manifest /backup/manifest.json \
  --storage-root /restore/storage >/dev/null

runtime_rows=$(docker exec "$target_container" psql -U po_flow -d po_flow -Atc \
  'select (select count(*) from sessions) + (select count(*) from login_throttle_buckets) + (select count(*) from jobs) + (select count(*) from worker_heartbeats) + (select count(*) from idempotency_records);')
[[ "$runtime_rows" == "0" ]] || po_fail "restored target retained excluded runtime rows"
durable_rows=$(docker exec "$target_container" psql -U po_flow -d po_flow -Atc \
  "select (select count(*) from users)::text || ':' || (select count(*) from audit_events)::text || ':' || (select count(*) from source_files)::text;")
[[ "$durable_rows" == "1:1:1" ]] || po_fail "restored durable row counts differ from the source"

mv "$restored_root/storage/source/evidence.txt" "$recovery_root/missing-evidence.txt"
if docker run --rm --user 0:0 --network "container:$target_container" --read-only \
  --tmpfs /tmp:size=64m,mode=1777 --env DATABASE_URL="$app_database_url" \
  --volume "$backup_directory:/backup:ro" \
  --volume "$restored_root/storage:/restore/storage:ro" "$app_image" \
  node dist/cli/verify-restored-backup.js --manifest /backup/manifest.json \
  --storage-root /restore/storage >/dev/null 2>&1; then
  po_fail "missing referenced storage fixture was accepted"
fi
mv "$recovery_root/missing-evidence.txt" "$restored_root/storage/source/evidence.txt"

cp "$restored_root/storage/.po-flow-identity.json" "$recovery_root/identity.good.json"
node -e 'const fs=require("node:fs");const p=process.argv[1];const v=JSON.parse(fs.readFileSync(p));v.instanceId="90000000-0000-4000-8000-000000000099";fs.writeFileSync(p,JSON.stringify(v)+"\n")' \
  "$restored_root/storage/.po-flow-identity.json"
if docker run --rm --user 0:0 --network "container:$target_container" --read-only \
  --tmpfs /tmp:size=64m,mode=1777 --env DATABASE_URL="$app_database_url" \
  --volume "$backup_directory:/backup:ro" \
  --volume "$restored_root/storage:/restore/storage:ro" "$app_image" \
  node dist/cli/verify-restored-backup.js --manifest /backup/manifest.json \
  --storage-root /restore/storage >/dev/null 2>&1; then
  po_fail "mismatched environment identity fixture was accepted"
fi
cp "$recovery_root/identity.good.json" "$restored_root/storage/.po-flow-identity.json"

mkdir "$recovery_root/nonempty-import"
printf 'occupied\n' >"$recovery_root/nonempty-import/existing.txt"
if po_assert_empty_import_target "$recovery_root/nonempty-import" "$target_container" >/dev/null 2>&1; then
  po_fail "nonempty import directory fixture was accepted"
fi
mkdir "$recovery_root/empty-import"
if po_assert_empty_import_target "$recovery_root/empty-import" "$target_container" >/dev/null 2>&1; then
  po_fail "nonempty import database fixture was accepted"
fi

age-keygen --output "$recovery_root/primary.agekey" >/dev/null 2>&1
age-keygen --output "$recovery_root/wrong.agekey" >/dev/null 2>&1
recipient=$(age-keygen -y "$recovery_root/primary.agekey")
tar --create --file=- -C "$backup_root" "$backup_id" | \
  age --recipient "$recipient" --output "$recovery_root/$backup_id.tar.age"
age --decrypt --identity "$recovery_root/primary.agekey" "$recovery_root/$backup_id.tar.age" | \
  tar --list --file=- >/dev/null
if age --decrypt --identity "$recovery_root/wrong.agekey" \
  "$recovery_root/$backup_id.tar.age" >/dev/null 2>&1; then
  po_fail "wrong age identity fixture decrypted the portable backup"
fi

receipt_control="$recovery_root/receipt-control"
mkdir "$receipt_control"
old_completed_at=$(date -u -v-8d +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '8 days ago' +%Y-%m-%dT%H:%M:%SZ)
docker run --rm --user 0:0 --network none --read-only --tmpfs /tmp:size=16m \
  --volume "$backup_directory:/backup:ro" --volume "$receipt_control:/control" \
  "$app_image" node dist/cli/backup-operation.js record-rehearsal \
  --manifest /backup/manifest.json --control-root /control \
  --operation-id 50000000-0000-4000-8000-000000000099 \
  --completed-at "$old_completed_at" --verifier-release "$release" >/dev/null
if docker run --rm --user 0:0 --network none --read-only \
  --volume "$backup_directory:/backup:ro" --volume "$receipt_control:/control:ro" \
  "$app_image" node dist/cli/backup-operation.js verify-receipt \
  --manifest /backup/manifest.json --control-root /control >/dev/null 2>&1; then
  po_fail "stale restore receipt fixture was accepted"
fi

printf 'Recovery evidence passed: durable=1:1:1 runtime=0 storage=verified failures=rejected\n'
