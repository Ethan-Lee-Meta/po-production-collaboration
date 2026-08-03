#!/usr/bin/env bash
set -Eeuo pipefail

release_directory=$(readlink -f /srv/po-flow/current)
compose_file="$release_directory/infra/docker/compose.prod.yml"
environment_file=/etc/po-flow/compose.env
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
destination="/srv/po-flow/backups/$timestamp"
APP_IMAGE=$(docker inspect po-flow-api-1 --format '{{.Config.Image}}')
export APP_IMAGE

install -d -m 0700 "$destination"
docker compose --env-file "$environment_file" -f "$compose_file" exec -T postgres \
  pg_dump --format=custom --no-owner --username=po_flow po_flow \
  >"$destination/database.dump"
tar --create --gzip --file "$destination/storage.tar.gz" -C /srv/po-flow storage
sha256sum "$destination/database.dump" "$destination/storage.tar.gz" \
  >"$destination/SHA256SUMS"

bash "$release_directory/infra/scripts/verify-backup.sh" "$destination"

if [[ -n "${PO_FLOW_OFFSITE_REMOTE:-}" ]]; then
  bash "$release_directory/infra/scripts/offsite-backup.sh" "$destination"
fi

find /srv/po-flow/backups -mindepth 1 -maxdepth 1 -type d -mtime +14 \
  -print -exec rm -rf -- {} +
