# Deployment

## Current Staging Shape

- Host Nginx serves the committed prototype and proxies `/api/`.
- Docker Compose runs PostgreSQL 17, the Fastify API and a single durable Worker on internal networks.
- API port 8080 is bound only to `127.0.0.1`; PostgreSQL has no host port.
- The Worker has no host port and starts only after API migrations and readiness checks succeed.
- Persistent data lives under `/srv/po-flow/postgres` and `/srv/po-flow/storage`.
- Runtime configuration lives in root-only files under `/etc/po-flow`.
- Releases are immutable commit directories under `/srv/po-flow/releases`.

The IP-only staging endpoint uses HTTP and development-mode cookies. It must not carry real customer documents or production credentials. A domain and TLS certificate are required before switching to production-mode secure cookies.

## Deploy

```bash
ADMIN_PASSWORD='<bootstrap-secret>' \
  /srv/po-flow/current/infra/scripts/deploy.sh \
  /srv/po-flow/releases/<commit-sha> \
  po-flow-api:<commit-sha>
```

The administrator password is read only from the process environment by the one-time provisioning command. It is not stored in Compose files or Git.

## Verify

```bash
curl --fail http://127.0.0.1:8080/api/v1/health/ready
docker compose --env-file /etc/po-flow/compose.env \
  -f /srv/po-flow/current/infra/docker/compose.prod.yml ps
ss -lntp
ufw status verbose
```

## Backup

`infra/scripts/backup.sh` writes a PostgreSQL custom-format dump, storage archive and SHA-256 manifest under `/srv/po-flow/backups`. Backups remain local until off-host encrypted storage is configured.

## Verified Deployment

The staging deployment on `47.120.61.170` was verified on 2026-08-01 against application commit `53dcaae9dad3`:

- Nginx, Docker, the API and PostgreSQL recovered automatically after a full server reboot.
- The API and PostgreSQL containers reported healthy; the public readiness endpoint reported both database and storage ready.
- Port 8080 listened only on `127.0.0.1`, PostgreSQL exposed no host port, and UFW allowed only SSH, HTTP and HTTPS.
- The previous `jianyi` service and its application data were removed after rollback verification was complete.
- Backup `20260801T125757Z` completed with verified SHA-256 checksums for the database dump and storage archive.
- GitHub CI completed successfully for the deployed commit.

This is a staging foundation, not the completed production product. The browser prototype still uses fixture data and is not connected to the API. PO document parsing, workflow status persistence, spreadsheet export and the remaining document generators must be completed before operational use. HTTPS and off-host encrypted backups are also required before real customer data is introduced.
