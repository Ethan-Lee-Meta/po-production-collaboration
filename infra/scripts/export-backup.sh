#!/usr/bin/env bash
set -Eeuo pipefail

release_directory=${PO_FLOW_RELEASE_DIRECTORY:-$(readlink -f /srv/po-flow/current)}
release_directory=$(readlink -f "$release_directory")
source "$release_directory/infra/scripts/lib/production-operations.sh"

PO_FLOW_BACKUP_ROOT=${PO_FLOW_BACKUP_ROOT:-/srv/po-flow/backups}
PO_FLOW_CONTROL_ROOT=${PO_FLOW_CONTROL_ROOT:-/srv/po-flow/control}
export_root=${PO_FLOW_EXPORT_ROOT:-/srv/po-flow/exports}
recipient=${PO_FLOW_AGE_RECIPIENT:-}
requested_directory=${1:-}

for command in age docker flock sha256sum tar readlink; do po_require_command "$command"; done
[[ "$recipient" =~ ^age1[0-9a-z]{58}$ ]] || \
  po_fail "PO_FLOW_AGE_RECIPIENT must contain a valid age X25519 recipient"
po_initialize_directories
if [[ "${PO_FLOW_LOCK_HELD:-0}" != "1" ]]; then po_acquire_lock; fi
install -d -o root -g root -m 0700 "$export_root"

backup_directory=$(po_resolve_backup_directory "$requested_directory")
bash "$release_directory/infra/scripts/verify-backup.sh" "$backup_directory"
backup_id=$(basename "$backup_directory")
destination="$export_root/$backup_id.tar.age"
checksum_file="$destination.sha256"
[[ ! -e "$destination" && ! -e "$checksum_file" ]] || \
  po_fail "encrypted export already exists for this immutable backup ID"

temporary_root=$(mktemp -d "$export_root/.$backup_id.XXXXXX")
temporary_artifact="$temporary_root/artifact.age"
cleanup() {
  rm -rf -- "$temporary_root"
}
trap cleanup EXIT
tar --create --file=- -C "$PO_FLOW_BACKUP_ROOT" "$backup_id" |
  age --recipient "$recipient" --output "$temporary_artifact"
chmod 0600 "$temporary_artifact"
[[ -s "$temporary_artifact" ]] || po_fail "age produced an empty export"
mv "$temporary_artifact" "$destination"
(
  cd "$export_root"
  sha256sum "$(basename "$destination")" >"$(basename "$checksum_file")"
  chmod 0600 "$(basename "$checksum_file")"
)
trap - EXIT
rm -rf -- "$temporary_root"

printf 'Encrypted portable backup exported: %s\n' "$destination"
