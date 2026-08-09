# Production Strong Gates and Backup Design

**Status:** Approved

**Date:** 2026-08-09

## Purpose

Strengthen PO FLOW so a production deployment cannot silently damage business data, reference data, audit history, or stored files. Provide an operations-only path to export all durable data and restore it into a clean installation when an in-place upgrade or rollback is unsafe.

This design uses the approved layered strong-gate approach. Safety takes priority over zero-downtime deployment, so a short write-maintenance window is acceptable.

## Durable Data Contract

The following data must survive upgrades, rollback recovery, export, and clean-environment import:

- purchase orders, styles, production-node state, quantities, notes, and timestamps;
- customer, legal-entity, reference, translation, and document-generation data;
- users, roles, credential hashes, and account state;
- audit logs and per-PO activity history;
- uploaded PO source files, style images, generated documents, and other database-referenced storage objects.

The following runtime state must not be restored into a clean environment:

- web and miniapp sessions;
- remembered-device and automatic-login tokens;
- worker leases, job locks, transient retries, and temporary processing state;
- maintenance locks and in-progress deployment state.

After a clean import, every device must authenticate again. Existing users and credential hashes remain valid unless an operator separately chooses to rotate credentials.

## Options Considered

### 1. Minimal script hardening

Add a backup command before migration and improve shell error handling. This is quick, but it cannot prove database/storage consistency, detect environment mix-ups, or prevent an incompatible rollback.

### 2. Layered production strong gates — selected

Separate control-plane state from application data, verify environment identity, pause writes for consistent snapshots, classify migrations, require backup evidence, and permit rollback only when the database remains compatible. This provides strong protection without introducing a separate orchestration platform.

### 3. External deployment and backup platform

Move deployment, snapshots, restore drills, and secrets to a managed cloud platform. This can eventually provide stronger automation, but it adds cost, provider coupling, and operational scope that are not required for the current single-production environment.

## Filesystem and Environment Boundaries

Production keeps code, database data, object storage, backups, releases, and control state in separate locations:

```text
/srv/po-flow/releases/       immutable application releases
/srv/po-flow/postgres/       PostgreSQL data
/srv/po-flow/storage/        uploaded and generated files
/srv/po-flow/backups/        verified internal backup sets
/srv/po-flow/control/        maintenance marker, operation lock, gate receipts
```

Application deployment may replace a release and the `current` symlink, but it must not replace or initialize the database or storage roots.

Each initialized environment receives one random instance UUID. The same UUID and environment name are stored in a database metadata record and in a root-owned storage identity file. API startup, workers, backup, restore, reference sync, and deployment compare both identities. A missing or mismatched identity blocks writes and all destructive operations.

Identity adoption for an existing installation is an explicit one-time operation. It first checks database connectivity, storage references, target paths, and environment name, then records the identity without moving business data.

## Startup and Initialization

Production API startup runs in migration verification mode. It confirms that the database migration head is known and supported by the release, but it does not apply unknown migrations.

Initialization is split into explicit operations:

- first initialization creates the empty schema, instance identity, initial reference data, and first administrator;
- ordinary startup only starts services and verifies identity/schema compatibility;
- administrator creation or password rotation is always a separate command;
- reference-data synchronization is always a separate command.

Local one-command startup may initialize an empty environment once. Later restarts do not reset the administrator or reapply reference data.

## Migration Governance

Migration history is append-only. The repository records the ordered parent chain and a SHA-256 hash for every committed migration and Drizzle metadata snapshot. CI and deployment fail if an existing migration changes, a parent is missing, or the generated metadata differs from the committed metadata.

A migration preflight classifies SQL into three groups:

- **safe additive:** new tables, nullable columns, additive indexes, and compatible constraints;
- **review required:** non-null changes, type changes, data rewrites, table or column renames, and long-running index operations;
- **blocked destructive:** `DROP`, `TRUNCATE`, destructive replacement, unqualified bulk deletion, or an unapproved irreversible operation.

Review-required migrations need an explicit repository policy entry containing the migration identifier, reason, expected lock/runtime impact, rollback compatibility, and approval marker. Blocked destructive operations are rejected by the normal deployment command.

Every release publishes its supported schema range. The deploy gate compares the current schema, target schema, target release, and previous release before maintenance begins.

## Reference Data Ownership

Reference synchronization defaults to dry-run and produces a change plan. Applying the plan requires an explicit confirmation flag and audit reason.

Seed-managed values and administrator-managed values have distinct ownership metadata. The synchronizer may create missing seed records and update fields still owned by the seed. Once an administrator edits a protected field, that field becomes administrator-owned and ordinary synchronization cannot overwrite it. Conflicts appear in the dry-run report for manual resolution.

No normal API, Worker, Docker Compose, or deployment startup path invokes reference synchronization.

## Maintenance Control and Consistent Backup

The control plane uses an exclusive operation lock so only one deploy, backup, import, or restore rehearsal can run at a time. Lock metadata includes the operation ID, operator, host, process, and start time. A stale lock is not removed automatically without an explicit audited recovery command.

Before a deployment changes the schema or release, it writes a maintenance marker under `/srv/po-flow/control/`. API mutation endpoints return a safe maintenance response, while health checks and authorized read-only access remain available. Workers stop claiming new work and acknowledge that they are paused. The gate waits for active mutations and claimed work to drain before backup begins.

A backup set contains:

```text
database.dump
storage.tar.gz
manifest.json
SHA256SUMS
gate-report.json
```

The manifest records the backup ID, source instance UUID, environment, creation time, application commit, schema head, migration hashes, PostgreSQL version, table counts, durable audit-log count, user count, referenced-file count, archived-file count, and excluded runtime-state categories.

Backup creation uses restrictive permissions and a private temporary directory. A backup becomes valid only after archive checksums pass and every database storage reference is found in the archive.

Each deployment requires a newly created and verified backup. It also requires a successful isolated restore-rehearsal receipt no older than seven days. The receipt is tied to a backup ID, schema head, verifier version, and result hash.

## Portable Export and Clean Import

Internal deployment snapshots remain operations-only and root-readable. A portable export additionally requires recipient-key encryption. The command does not leave a plaintext portable archive after encryption succeeds.

The supported sequence is:

```text
backup:create
backup:verify
backup:export
backup:restore-rehearsal
backup:import
```

`backup:import` accepts only a verified export and an empty target instance. It refuses a target containing business records or storage objects. It verifies encryption, checksums, manifest compatibility, database restore, record counts, migration state, and all storage references before cutover.

After database import it clears sessions, remembered-device tokens, worker leases, transient jobs, and runtime locks. It writes a system audit event containing the operator, backup ID, source release/schema, target release/schema, and verification result. Maintenance remains enabled until final readiness checks pass.

## Deployment and Rollback Flow

```text
acquire lock
  -> preflight configuration, identity, migration policy, and compatibility
  -> enter maintenance and drain writes/workers
  -> create and verify fresh backup
  -> verify recent restore-rehearsal receipt
  -> apply approved forward migrations
  -> activate target release
  -> verify API, database, worker, storage references, Web routes, and release metadata
  -> exit maintenance and release lock
```

If activation or post-deploy verification fails, the deployer checks whether the previous release supports the current schema. When compatible, it reactivates the previous release and performs the full health suite. Maintenance is removed only after rollback verification succeeds.

When the schema is incompatible, or rollback verification fails, automatic rollback stops. The environment stays in maintenance mode and the report directs the operator to the verified restore/import path. Database migrations are never automatically reversed or destructively deleted.

## Gate Reports and Error Handling

Every operation emits both a concise human summary and a machine-readable JSON report. Reports include the operation ID, timestamps, release/schema identities, backup ID where relevant, all checks, sanitized failures, and final status.

All commands fail closed with a non-zero exit code when required configuration is missing, identities differ, a backup is stale or corrupt, migration policy fails, files are missing, a target is not empty, or health checks fail.

Operations are idempotent. Retrying after a partial failure does not overwrite a valid backup, apply a migration twice, or silently reuse an incomplete report.

Logs mask credentials, connection strings, session tokens, encryption keys, and sensitive filesystem details. An emergency manual maintenance override requires an operator identity and reason and is appended to the audit trail.

## Administrator Backup Status

The administrator Web application receives a read-only backup-status module. It shows:

- latest successful backup and age;
- latest checksum/reference verification;
- latest isolated restore rehearsal and expiry;
- source release and schema head;
- database/file counts and consistency status;
- current maintenance or gate-failure state.

The API returns sanitized catalog data only. It never exposes raw dumps, archives, encryption material, database credentials, or absolute server paths. Backup creation, export, import, and restore remain operations-only CLI functions.

## Testing Strategy

Unit tests cover identity comparison, migration-chain hashes, SQL risk classification, policy approval, manifest generation, schema compatibility, report sanitization, and reference-data ownership.

Integration tests use isolated PostgreSQL and storage roots to cover:

- initialization followed by ordinary restart without administrator/reference reset;
- migration verification versus explicit migration application;
- maintenance write blocking and worker pause acknowledgement;
- backup creation, checksum verification, and database-to-storage reference validation;
- encrypted export and import into an empty target;
- cleanup of sessions and runtime state while durable users and audit history remain;
- compatible rollback and incompatible rollback refusal.

Fault-injection tests cover truncated dumps, missing files, changed checksums, dangling storage references, stale rehearsal receipts, wrong decryption keys, altered migration history, dangerous SQL, mismatched environment identity, failed health checks, and abandoned operation locks.

The restore rehearsal creates a new empty database and storage root, imports a real backup, compares durable counts and references, confirms excluded runtime data is absent, and destroys only the isolated rehearsal target after recording the signed result receipt.

CI runs deterministic policy, unit, integration, build, and shell checks. A production candidate additionally runs the complete isolated restore rehearsal and production-container smoke test.

## Acceptance Criteria

- Ordinary startup cannot migrate production, synchronize references, or reset an administrator.
- A deployment cannot proceed without matching environment identities, an approved migration chain, a fresh verified backup, and a recent successful restore rehearsal.
- Administrator-owned reference fields survive startup and reference synchronization.
- A clean import preserves all agreed durable business data, users, logs, and files while revoking all old sessions and runtime state.
- An incompatible rollback is refused and leaves the system safely in maintenance mode.
- Administrators can see sanitized backup health but cannot download production data.
- Every gate and emergency override produces a durable, secret-safe audit record.

## Deferred Scope

This phase does not add automatic reverse migrations, raw backup download through the Web application, provider-specific offsite upload, provider-specific alert delivery, or multi-region orchestration. The backup catalog and JSON reports provide stable integration points for those later capabilities.
