#!/usr/bin/env bash
set -Eeuo pipefail

backup_root=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
rclone_config=${PO_FLOW_RCLONE_CONFIG:-/etc/po-flow/rclone.conf}
offsite_remote=${PO_FLOW_OFFSITE_REMOTE:-}
requested_directory=${1:-}

fail() {
  printf 'Offsite backup failed: %s\n' "$*" >&2
  exit 1
}

command -v rclone >/dev/null 2>&1 || fail "rclone is not installed"
[[ -f "$rclone_config" ]] || fail "rclone config does not exist: $rclone_config"
[[ -n "$offsite_remote" ]] || \
  fail "PO_FLOW_OFFSITE_REMOTE is required and should reference an encrypted rclone crypt remote"
[[ "$offsite_remote" == *:* ]] || \
  fail "PO_FLOW_OFFSITE_REMOTE must use remote:path syntax"

remote_name=${offsite_remote%%:*}
if ! rclone --config "$rclone_config" config redacted "$remote_name" | \
  grep --quiet --extended-regexp '^[[:space:]]*type[[:space:]]*=[[:space:]]*crypt[[:space:]]*$'; then
  fail "PO_FLOW_OFFSITE_REMOTE must reference an rclone remote with type = crypt"
fi

backup_root=$(readlink -f -- "$backup_root")
[[ -d "$backup_root" ]] || fail "backup root does not exist: $backup_root"

if [[ -z "$requested_directory" ]]; then
  requested_directory=$(find "$backup_root" -mindepth 1 -maxdepth 1 -type d \
    -printf '%T@ %p\n' | sort -n | tail -n 1 | cut -d' ' -f2-)
fi
[[ -n "$requested_directory" ]] || fail "no backup directory was found"
backup_directory=$(readlink -f -- "$requested_directory")
case "$backup_directory" in
  "$backup_root"/*) ;;
  *) fail "backup directory is outside $backup_root" ;;
esac

release_directory=$(readlink -f /srv/po-flow/current)
bash "$release_directory/infra/scripts/verify-backup.sh" "$backup_directory"

backup_name=$(basename "$backup_directory")
remote_directory="${offsite_remote%/}/$backup_name"

rclone --config "$rclone_config" copy "$backup_directory" "$remote_directory" \
  --immutable \
  --create-empty-src-dirs
rclone --config "$rclone_config" cryptcheck "$backup_directory" "$remote_directory" \
  --one-way

printf 'Encrypted offsite backup verified: %s -> %s\n' \
  "$backup_directory" "$remote_directory"
