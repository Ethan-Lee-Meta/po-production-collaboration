# Deployment

> Current status (2026-08-07): this page contains historical staging evidence and a deployment procedure. It does not prove that current main is deployed.

Before any production deployment, complete the explicit external gate in [production-readiness.md](production-readiness.md): public HTTPS domain, certificate and renewal, root-only environment files, backup restore rehearsal, off-site backup/alerting, and real WeChat configuration.

## Historical Staging Shape

- Host Nginx serves the production web build extracted from the application image and proxies `/api/`.
- Docker Compose runs PostgreSQL 17, ClamAV, the Fastify API and a single durable Worker on internal networks.
- API port 8080 is bound only to `127.0.0.1`; PostgreSQL has no host port.
- The Worker and ClamAV have no host ports. API/Worker wait for a healthy scanner; Nginx cutover waits for API readiness and a fresh durable Worker heartbeat.
- Persistent data lives under `/srv/po-flow/postgres`, `/srv/po-flow/storage` and `/srv/po-flow/clamav`.
- Runtime configuration lives in root-only files under `/etc/po-flow`.
- Releases are immutable commit directories under `/srv/po-flow/releases`.

The IP-only staging endpoint uses HTTP and development-mode cookies. It must not carry real customer documents or production credentials. A domain and TLS certificate are required before switching to production-mode secure cookies.

## Deploy after the production gate

The deploy script fails before cutover unless `/etc/po-flow/api.env`,
`/etc/po-flow/compose.env`, a matching TLS certificate/key, and a valid HTTPS
`PUBLIC_ORIGIN` are present. Set `PO_FLOW_INITIALIZE_REFERENCE_DATA=true` on
the first deployment and on a later release only when that release explicitly
requires a system-owned role, permission, or workflow synchronization.

```bash
PO_FLOW_INITIALIZE_REFERENCE_DATA=true ADMIN_PASSWORD=<bootstrap-secret> /srv/po-flow/releases/<commit-sha>/infra/scripts/deploy.sh /srv/po-flow/releases/<commit-sha> po-flow:<commit-sha>
```

The administrator password is read only from the process environment by the one-time provisioning command. It is not stored in Compose files or Git.

Normal web sessions expire after eight hours. “Remember this device” is opt-in and creates a 30-day absolute session; password change, account disable, administrator revocation and logout invalidate remembered sessions. Production does not use SMS verification.

The database password remains only in `/etc/po-flow/compose.env` as
`POSTGRES_PASSWORD`. Compose passes it as a raw credential component and the
API/Worker safely construct the PostgreSQL URI at runtime, so production
passwords may contain URI-reserved characters such as `@`, `:`, `/`, `?`, `#`
and `%` without manual encoding.

The deploy script extracts `/opt/po-flow-web` from the exact application image
into the release, keeps the release directory traversable by Nginx, and renders
the committed site template with the validated `PUBLIC_ORIGIN` hostname.
Unknown HTTP hosts and TLS server names are rejected, and HTTP redirects only
to the fixed configured hostname. HSTS applies to the configured host without
claiming unverified subdomains. The rendered configuration is validated with
`nginx -t`, and Nginx reloads only after the API and Worker checks pass. A
missing web build, unsafe hostname, or failed Nginx syntax check aborts the
deployment and restores the previously installed site configuration.

Reference-data synchronization has two ownership boundaries. Customer,
document-template, and supported translation values are administrator-owned
and insert-only; existing edits are preserved. Required roles, permissions,
and workflow definitions are system-owned and may advance when a release
explicitly requests synchronization. In production, synchronization still
requires `CONFIRM_REFERENCE_DATA_SYNC=true` inside the guarded deployment
command and must follow a verified backup.

Production uploads are quarantined, structure-checked and scanned through the local ClamAV service before promotion. `FILE_SCAN_MODE=clamav` is mandatory in production. Scanner startup may take several minutes on its first signature download; deployment fails before application cutover if ClamAV does not become healthy. Allocate the scanner up to 1 GiB memory and persist `/srv/po-flow/clamav`.

## Verify

```bash
curl --fail http://127.0.0.1:8080/api/v1/health/ready
docker compose --env-file /etc/po-flow/compose.env \
  -f /srv/po-flow/current/infra/docker/compose.prod.yml ps
docker compose --env-file /etc/po-flow/compose.env \
  -f /srv/po-flow/current/infra/docker/compose.prod.yml exec -T worker \
  node /opt/po-flow-worker/dist/healthcheck.js --operations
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

The production web client now reads the API and database. Customer-specific PO extraction, complete spreadsheet/PDF/ZIP generators, HTTPS and off-host encrypted backups remain required before all planned business workflows are complete.

## Verified Import Pipeline

The import-pipeline release on `47.120.61.170` was verified on 2026-08-01 against release commit `1e5e7abf5489` and image `po-flow-api:1e5e7abf5489`:

- The full local quality gate passed with 79 tests; both GitHub CI checks passed for the deployed commit.
- An authenticated Wallis PDF upload returned `202`, persisted its source record and job, and reached `review` through parser `manual_review` version `1.0.0`.
- Uploading identical bytes under different filenames returned `409 DUPLICATE_FILE`; customer identity remained explicit on the import record.
- Historical behavior: built-in roles were synchronized on startup. Current code synchronizes reference data only through the explicit CLI, preserving manually edited reference data during normal startup.
- During a controlled PostgreSQL outage, the Worker logged exponential queue retries, kept the same container ID with restart count zero, and processed a new import after the database recovered.
- PostgreSQL, API, Worker and Nginx recovered after a full server reboot. The public UI and readiness endpoint returned `200`, while API port 8080 remained bound to loopback and PostgreSQL exposed no host port.
- Nginx loaded the committed 26 MB request limit and could read the immutable release through the minimum directory traversal permission.
- Backup `20260801T140357Z` contains the post-import database dump and storage archive; both entries passed their SHA-256 checks.

Customer-specific PDF/XLSX extraction still requires redacted real PO fixtures before it can be implemented and trusted. Until then, imported files intentionally enter manual review instead of producing guessed PO data. Workflow status persistence, spreadsheet/PDF/ZIP generation, frontend/API integration, HTTPS and off-host encrypted backups remain incomplete.

## Current Verified Release

Release `581b517d6313` was deployed on 2026-08-03 with editable batch PO previews, optional order/ex-factory dates, automatic workflow activation, the full production-node table, PO image placeholders and corrected customer-progress workbooks. The detailed evidence and remaining external prerequisites are recorded in [the PO import and progress UI deployment verification](./2026-08-03-po-import-progress-ui-deployment-verification.md).
