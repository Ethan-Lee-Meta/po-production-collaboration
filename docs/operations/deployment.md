# Deployment

## Current Staging Shape

- Host Nginx serves the committed prototype and proxies `/api/`.
- Docker Compose runs PostgreSQL 17 and the Fastify API on an internal network.
- API port 8080 is bound only to `127.0.0.1`; PostgreSQL has no host port.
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
