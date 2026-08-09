#!/usr/bin/env bash
set -Eeuo pipefail

api_url=${PO_FLOW_HEALTH_URL:-http://127.0.0.1:8080/api/v1/health/ready}
backup_root=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
backup_max_age_hours=${PO_FLOW_BACKUP_MAX_AGE_HOURS:-36}
disk_usage_limit=${PO_FLOW_DISK_USAGE_LIMIT:-85}
verify_latest_backup=${PO_FLOW_VERIFY_LATEST_BACKUP:-0}

failures=()

record_failure() {
  failures+=("$*")
}

check_container() {
  local container=$1
  local expected_health=${2:-}
  local status
  local health

  if ! docker inspect "$container" >/dev/null 2>&1; then
    record_failure "container is missing: $container"
    return
  fi

  status=$(docker inspect --format '{{.State.Status}}' "$container")
  [[ "$status" == "running" ]] || record_failure "$container status is $status"

  if [[ -n "$expected_health" ]]; then
    health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container")
    [[ "$health" == "$expected_health" ]] || \
      record_failure "$container health is $health, expected $expected_health"
  fi

  local restart_count
  restart_count=$(docker inspect --format '{{.RestartCount}}' "$container")
  [[ "$restart_count" == "0" ]] || \
    record_failure "$container restart count is $restart_count"
}

if ! curl --fail --silent --show-error --max-time 10 "$api_url" >/dev/null; then
  record_failure "API readiness check failed: $api_url"
fi

check_container "${PO_FLOW_POSTGRES_CONTAINER:-po-flow-postgres-1}" healthy
check_container "${PO_FLOW_API_CONTAINER:-po-flow-api-1}" healthy
worker_container=${PO_FLOW_WORKER_CONTAINER:-po-flow-worker-1}
check_container "$worker_container" healthy
check_container "${PO_FLOW_CLAMAV_CONTAINER:-po-flow-clamav-1}" healthy

if ! queue_health=$(docker exec "$worker_container" \
  node /opt/po-flow-worker/dist/healthcheck.js --operations 2>&1); then
  record_failure "Worker/queue health failed: $queue_health"
fi

if [[ ! -L /srv/po-flow/current ]]; then
  record_failure "/srv/po-flow/current is not a release symlink"
elif [[ ! -d "$(readlink -f /srv/po-flow/current)" ]]; then
  record_failure "current release target does not exist"
fi

for directory in /srv/po-flow/postgres /srv/po-flow/storage /srv/po-flow/clamav "$backup_root"; do
  [[ -d "$directory" ]] || record_failure "required directory is missing: $directory"
done

disk_usage=$(df -P /srv/po-flow | awk 'NR == 2 {gsub(/%/, "", $5); print $5}')
if [[ ! "$disk_usage" =~ ^[0-9]+$ ]]; then
  record_failure "could not determine disk usage"
elif (( disk_usage >= disk_usage_limit )); then
  record_failure "disk usage is ${disk_usage}%, limit is ${disk_usage_limit}%"
fi

latest_backup=$(find "$backup_root" -mindepth 1 -maxdepth 1 -type d \
  -name '????????T??????Z-????????' -exec test -f '{}/manifest.json' \; \
  -exec test -f '{}/gate-report.json' \; -printf '%T@ %p\n' 2>/dev/null \
  | sort -n | tail -n 1 | cut -d' ' -f2- || true)
if [[ -z "$latest_backup" ]]; then
  record_failure "no backup directory exists in $backup_root"
else
  latest_epoch=$(stat -c %Y "$latest_backup")
  now_epoch=$(date +%s)
  age_hours=$(( (now_epoch - latest_epoch) / 3600 ))
  if (( age_hours > backup_max_age_hours )); then
    record_failure "latest backup is ${age_hours} hours old, limit is ${backup_max_age_hours} hours"
  fi

  if [[ "$verify_latest_backup" == "1" ]]; then
    release_directory=$(readlink -f /srv/po-flow/current)
    if ! bash "$release_directory/infra/scripts/verify-backup.sh" "$latest_backup"; then
      record_failure "latest backup failed integrity verification"
    fi
  fi
fi

if ((${#failures[@]})); then
  printf 'PO Flow health check failed with %d problem(s):\n' "${#failures[@]}" >&2
  printf ' - %s\n' "${failures[@]}" >&2
  exit 1
fi

printf 'PO Flow health check passed. API ready, containers running, disk %s%%, latest backup %s.\n' \
  "$disk_usage" "$latest_backup"
