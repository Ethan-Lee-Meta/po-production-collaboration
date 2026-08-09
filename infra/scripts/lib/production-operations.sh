#!/usr/bin/env bash

po_fail() {
  printf 'PO Flow production operation failed: %s\n' "$*" >&2
  return 1
}

po_require_command() {
  command -v "$1" >/dev/null 2>&1 || po_fail "required command is unavailable: $1"
}

po_initialize_directories() {
  local runtime_gid=${PO_FLOW_RUNTIME_GID:-1000}
  install -d -o root -g "$runtime_gid" -m 0750 "$PO_FLOW_CONTROL_ROOT"
  install -d -o root -g root -m 0700 "$PO_FLOW_BACKUP_ROOT"
}

po_acquire_lock() {
  exec 9>"$PO_FLOW_CONTROL_ROOT/operations.lock"
  flock -n 9 || po_fail "another production operation holds the control lock"
}

po_new_uuid() {
  if [[ -r /proc/sys/kernel/random/uuid ]]; then
    tr '[:upper:]' '[:lower:]' </proc/sys/kernel/random/uuid
  else
    uuidgen | tr '[:upper:]' '[:lower:]'
  fi
}

po_validate_operation_text() {
  local value=$1
  local label=$2
  if [[ -z "$value" || ${#value} -gt 500 ]]; then
    po_fail "$label is missing or too long"
    return
  fi
  if [[ "$value" == *$'\n'* || "$value" == *$'\r'* || "$value" == *'"'* || "$value" == *\\* ]]; then
    po_fail "$label contains unsupported control or quoting characters"
    return
  fi
}

po_create_maintenance_marker() {
  local operation_id=$1
  local instance_id=$2
  local operator=$3
  local reason=$4
  local release=${5:-}
  local started_at=$6
  local runtime_gid=${PO_FLOW_RUNTIME_GID:-1000}
  local temporary

  [[ "$operation_id" =~ ^[0-9a-f-]{36}$ ]] || po_fail "operation ID is invalid"
  [[ "$instance_id" =~ ^[0-9a-f-]{36}$ ]] || po_fail "instance ID is invalid"
  po_validate_operation_text "$operator" "operator"
  po_validate_operation_text "$reason" "reason"
  if [[ -n "$release" && ! "$release" =~ ^[0-9a-f]{7,40}$ ]]; then
    po_fail "target release is invalid"
  fi
  temporary=$(mktemp "$PO_FLOW_CONTROL_ROOT/.maintenance.XXXXXX")
  chmod 0640 "$temporary"
  chown root:"$runtime_gid" "$temporary"
  if [[ -n "$release" ]]; then
    printf '{"environment":"%s","instanceId":"%s","mode":"read-only","operationId":"%s","operator":"%s","reason":"%s","startedAt":"%s","targetRelease":"%s","version":1}\n' \
      "$PO_FLOW_ENVIRONMENT" "$instance_id" "$operation_id" "$operator" "$reason" "$started_at" "$release" >"$temporary"
  else
    printf '{"environment":"%s","instanceId":"%s","mode":"read-only","operationId":"%s","operator":"%s","reason":"%s","startedAt":"%s","version":1}\n' \
      "$PO_FLOW_ENVIRONMENT" "$instance_id" "$operation_id" "$operator" "$reason" "$started_at" >"$temporary"
  fi
  mv -f "$temporary" "$PO_FLOW_CONTROL_ROOT/maintenance.json"
}

po_remove_maintenance_marker() {
  local operation_id=$1
  local marker="$PO_FLOW_CONTROL_ROOT/maintenance.json"
  [[ -f "$marker" ]] || return 0
  if ! grep -Fq "\"operationId\":\"$operation_id\"" "$marker"; then
    po_fail "refusing to remove a maintenance marker owned by another operation"
  fi
  rm -f -- "$marker"
}

po_read_instance_id() {
  local identity="$PO_FLOW_STORAGE_ROOT/.po-flow-identity.json"
  local value
  [[ -f "$identity" ]] || po_fail "storage environment identity is missing"
  value=$(sed -n 's/.*"instanceId"[[:space:]]*:[[:space:]]*"\([0-9a-fA-F-]*\)".*/\1/p' "$identity" | head -n 1)
  value=${value,,}
  [[ "$value" =~ ^[0-9a-f-]{36}$ ]] || po_fail "storage environment identity is invalid"
  printf '%s\n' "$value"
}

po_wait_for_drain() {
  local operation_id=$1
  local deadline=$((SECONDS + ${PO_FLOW_DRAIN_TIMEOUT_SECONDS:-180}))
  local active_mutations
  local worker_state
  local worker_total
  local worker_idle
  local database_writes
  local api_container=${PO_FLOW_API_CONTAINER:-po-flow-api-1}
  local worker_container=${PO_FLOW_WORKER_CONTAINER:-po-flow-worker-1}
  while (( SECONDS < deadline )); do
    active_mutations=$(curl --fail --silent --show-error --max-time 5 \
      "${PO_FLOW_MAINTENANCE_STATUS_URL:-http://127.0.0.1:8080/api/v1/health/maintenance}" 2>/dev/null || true)
    worker_state=$(docker exec "$PO_FLOW_POSTGRES_CONTAINER" psql -U po_flow -d po_flow -Atc \
      "select count(*)::text || ':' || count(*) filter (where current_job_id is null)::text from worker_heartbeats where maintenance_operation_id = '$operation_id' and heartbeat_at > now() - interval '30 seconds';" 2>/dev/null || true)
    database_writes=$(docker exec "$PO_FLOW_POSTGRES_CONTAINER" psql -U po_flow -d po_flow -Atc \
      "select count(*) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and xact_start is not null and state <> 'idle';" 2>/dev/null || true)
    if ! docker inspect "$api_container" >/dev/null 2>&1 && \
      ! docker inspect "$worker_container" >/dev/null 2>&1 && \
      [[ "$database_writes" == "0" ]]; then
      return 0
    fi
    worker_total=${worker_state%%:*}
    worker_idle=${worker_state#*:}
    if [[ "$active_mutations" == *'"activeMutations":0'* && "$worker_total" =~ ^[1-9][0-9]*$ && "$worker_total" == "$worker_idle" && "$database_writes" == "0" ]]; then
      return 0
    fi
    sleep 2
  done
  po_fail "maintenance drain timed out before API, Worker, and database became idle"
}

po_resolve_backup_directory() {
  local requested=${1:-}
  local resolved_root
  local resolved
  resolved_root=$(readlink -f -- "$PO_FLOW_BACKUP_ROOT")
  [[ -d "$resolved_root" ]] || po_fail "backup root does not exist"
  if [[ -z "$requested" ]]; then
    requested=$(find "$resolved_root" -mindepth 1 -maxdepth 1 -type d \
      -name '????????T??????Z-????????' -exec test -f '{}/manifest.json' \; \
      -printf '%T@ %p\n' | sort -n | tail -n 1 | cut -d' ' -f2-)
  fi
  [[ -n "$requested" && -d "$requested" && ! -L "$requested" ]] || po_fail "verified backup directory was not found"
  resolved=$(readlink -f -- "$requested")
  case "$resolved" in
    "$resolved_root"/*) ;;
    *) po_fail "backup directory is outside the configured backup root" ;;
  esac
  printf '%s\n' "$resolved"
}

po_assert_empty_import_target() {
  local target_root=$1
  local target_postgres=$2
  local database_tables

  if [[ -e "$target_root" ]]; then
    [[ -d "$target_root" && ! -L "$target_root" ]] || po_fail "import target is not a real directory"
    [[ -z "$(find "$target_root" -mindepth 1 -maxdepth 1 -print -quit)" ]] || \
      po_fail "import target directory is not empty"
  fi
  database_tables=$(docker exec "$target_postgres" psql -U po_flow -d po_flow -Atc \
    "select count(*) from information_schema.tables where table_schema not in ('information_schema','pg_catalog') and table_type = 'BASE TABLE';")
  [[ "$database_tables" == "0" ]] || po_fail "import database target is not empty"
}

po_run_backup_cli() {
  local image=$1
  local backup_directory=$2
  shift 2
  docker run --rm --network none --read-only --user 0:0 \
    --security-opt no-new-privileges=true --cap-drop ALL \
    --volume "$backup_directory:/backup:ro" \
    "$image" node dist/cli/backup-operation.js "$@"
}

po_record_control_operation() {
  local image=$1
  local backup_directory=$2
  shift 2
  docker run --rm --network none --read-only --user "0:${PO_FLOW_RUNTIME_GID:-1000}" \
    --security-opt no-new-privileges=true --cap-drop ALL \
    --volume "$backup_directory:/backup:ro" \
    --volume "$PO_FLOW_CONTROL_ROOT:/control" \
    "$image" node dist/cli/backup-operation.js "$@" --control-root /control
}

po_verify_restore_receipt() {
  local image=$1
  local backup_directory=$2
  docker run --rm --network none --read-only --user 0:0 \
    --security-opt no-new-privileges=true --cap-drop ALL \
    --volume "$backup_directory:/backup:ro" \
    --volume "$PO_FLOW_CONTROL_ROOT:/control:ro" \
    "$image" node dist/cli/backup-operation.js verify-receipt \
    --manifest /backup/manifest.json --control-root /control
}
