# Production Strong Gates and Backup Implementation Plan

**Goal:** Make every production deployment require verified environment identity, migration policy, a consistent fresh backup, and recent restore evidence, while providing an encrypted operations-only export that can restore all durable data into a clean environment without restoring sessions or transient runtime state.

**Source design:** `docs/plans/2026-08-09-production-strong-gates-and-backup-design.md`

**Architecture:** Add a small shared TypeScript operations package for validated control-plane files and reports; add forward-only PostgreSQL metadata for environment identity and reference ownership; keep host orchestration in fail-closed Bash scripts; mount the host control directory read-only into API and Worker; expose only sanitized backup catalog state to the administrator Web application.

**Technology:** TypeScript, Node.js 22, Fastify 5, PostgreSQL 17, Drizzle ORM, Docker Compose, Bash, GNU `flock`/coreutils, `age` public-key encryption, Vitest, Node test runner, Playwright, pnpm.

**Assumptions:** A short production write-maintenance window is approved. The production Linux host can install `age` and already provides Docker, Bash, GNU coreutils, `flock`, tar, curl, and OpenSSL. `/srv/po-flow/control` and `/srv/po-flow/backups` remain root-owned. Existing installations must run one explicit identity-adoption command; no startup path adopts an identity automatically. The next database migration is additive and is named `0020_production_operations`. The first gated release explicitly declares compatibility with the current `0019` schema because the previous release predates release-schema manifests.

## Task 1: Add validated control-plane contracts and secret-safe reports

**Depends on:** None

**Files:**
- Create: `packages/operations/package.json`
- Create: `packages/operations/tsconfig.json`
- Create: `packages/operations/tsconfig.build.json`
- Create: `packages/operations/src/index.ts`
- Create: `packages/operations/src/json-file.ts`
- Create: `packages/operations/src/environment-identity.ts`
- Create: `packages/operations/src/maintenance-state.ts`
- Create: `packages/operations/src/gate-report.ts`
- Create: `packages/operations/src/backup-catalog.ts`
- Create: `packages/operations/src/operations.test.ts`
- Modify: `pnpm-lock.yaml`
- Modify: `infra/docker/Dockerfile`

**Steps:**
1. Write failing tests for strict identity files, maintenance markers, operation IDs, backup catalog entries, atomic JSON writes, restrictive file modes, and redaction of passwords, connection strings, tokens, keys, and absolute paths.
2. Run `pnpm --filter @po-flow/operations test`; expect the package test command to be unavailable or fail before implementation.
3. Implement schema-validated readers/writers using temporary files plus atomic rename. Reject unknown versions, unsafe backup IDs, invalid timestamps, and paths outside the configured control root.
4. Implement one common gate-report shape with ordered checks, sanitized failure data, release/schema/backup references, and a deterministic report hash.
5. Add the package manifest/source to the production Docker build and workspace dependency graph.
6. Run `pnpm install --lockfile-only && pnpm --filter @po-flow/operations test && pnpm --filter @po-flow/operations typecheck`; expect all focused checks to pass.
7. Commit with `feat(operations): add validated production control state`.

**Acceptance:** API, Worker, and CLIs can consume the same versioned control files, malformed or secret-bearing reports are rejected/redacted, and writes never expose a partially written JSON file.

## Task 2: Add additive environment and reference-ownership metadata

**Depends on:** Task 1

**Files:**
- Create: `packages/database/src/schema/operations.ts`
- Modify: `packages/database/src/schema/index.ts`
- Create: `packages/database/src/repositories/operations-repository.ts`
- Create: `packages/database/src/repositories/operations-repository.integration.test.ts`
- Modify: `packages/database/src/repositories/maintenance-repository.ts`
- Modify: `packages/database/src/repositories/maintenance-repository.integration.test.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `packages/database/src/schema/schema.integration.test.ts`
- Create: `packages/database/drizzle/0020_production_operations.sql`
- Create: `packages/database/drizzle/meta/0020_snapshot.json`
- Modify: `packages/database/drizzle/meta/_journal.json`

**Steps:**
1. Add failing integration assertions for a singleton environment identity, per-record/per-field reference ownership, Worker maintenance acknowledgement, durable count summaries, runtime-state cleanup, and an operations audit event.
2. Run `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow_test pnpm --filter @po-flow/database test:integration`; expect the new assertions to fail against schema `0019`.
3. Add only new tables, nullable/defaulted columns, checks, and indexes. Do not rename, truncate, drop, or rewrite existing business rows.
4. Implement repository methods to create/adopt/verify identity, read schema and durable counts, record/read reference ownership, mark Worker maintenance acknowledgement, remove sessions/login throttles/idempotency/leases/transient jobs after import, and append a system audit event.
5. Run `pnpm --filter @po-flow/database db:generate --name production_operations --prefix index`; confirm the generated SQL and snapshot are exactly `0020` and have parent `0019`.
6. Apply the migration to an isolated database already containing `0019` data and rerun database integration tests.
7. Commit with `feat(database): add production operations metadata`.

**Acceptance:** Migration `0020` preserves every existing user, PO, audit row, and file reference while adding the metadata needed for identity, ownership, maintenance acknowledgement, and post-import sanitation.

## Task 3: Enforce immutable migration history and release compatibility

**Depends on:** Task 2

**Files:**
- Create: `infra/migration-policy.json`
- Create: `infra/release-schema.json`
- Create: `scripts/migration-policy.mjs`
- Create: `scripts/migration-policy.test.mjs`
- Modify: `package.json`
- Modify: `.github/workflows/ci.yml`

**Steps:**
1. Add failing Node tests using temporary migration fixtures for altered hashes, broken journal parents, missing snapshots, additive SQL, review-required SQL, blocked `DROP`/`TRUNCATE`, unqualified destructive deletes, missing approval metadata, and incompatible previous-release ranges.
2. Record the SHA-256 hash and classification of every committed migration and snapshot through `0020`. Declare current/lowest supported schema and the reviewed legacy `0019 -> 0020` rollback compatibility window.
3. Implement `pnpm migration:check` to compare the Drizzle journal, SQL files, snapshots, hashes, policy approvals, and release schema range. Make unknown destructive syntax fail closed.
4. Implement a preflight mode that accepts the database’s applied migration hashes plus current/target release manifests and returns a machine-readable compatibility report.
5. Add the policy check to CI before Drizzle regeneration comparison.
6. Run `pnpm migration:check && pnpm test:local`; expect all fixtures and the real chain to pass.
7. Commit with `build(database): gate migration history and compatibility`.

**Acceptance:** Editing any historical migration, breaking the parent chain, introducing unapproved risky SQL, or selecting an incompatible rollback release fails before production maintenance begins.

## Task 4: Separate migration verification, initialization, adoption, and startup

**Depends on:** Tasks 1-3

**Files:**
- Modify: `packages/database/src/migration.ts`
- Modify: `packages/database/src/migrate.ts`
- Create: `packages/database/src/migration.integration.test.ts`
- Modify: `apps/api/src/bootstrap.ts`
- Modify: `apps/api/src/bootstrap.integration.test.ts`
- Modify: `apps/api/src/config.ts`
- Modify: `apps/api/src/config.test.ts`
- Modify: `apps/api/src/server.ts`
- Create: `apps/api/src/cli/initialize-environment.ts`
- Create: `apps/api/src/cli/adopt-environment.ts`
- Create: `apps/api/src/cli/verify-environment.ts`
- Modify: `apps/api/package.json`
- Modify: `infra/docker/api.env.production.example`
- Modify: `infra/docker/compose.prod.yml`

**Steps:**
1. Add failing tests proving production startup rejects an unknown/behind schema, verification never applies a migration, initialization accepts only an empty target, adoption requires an explicit environment/operator/reason, and database/storage identity mismatches block startup.
2. Split migration APIs into `apply`, `inspect`, and `verify-supported` operations. Keep `db:migrate` explicit and idempotent.
3. Add `MIGRATION_MODE=verify` and required production `PO_FLOW_ENVIRONMENT`/`CONTROL_ROOT` configuration. Development/test may select `apply` only through explicit commands, not normal API server startup.
4. Implement CLIs that create the database identity and storage identity atomically, adopt a verified existing installation once, and verify identity/schema without changing them.
5. Mount `/srv/po-flow/control` read-only into API and Worker and ensure production containers cannot create or replace the host identity.
6. Run API bootstrap/config tests, database migration integration tests, and `docker compose -f infra/docker/compose.prod.yml config` with safe synthetic environment values.
7. Commit with `feat(startup): verify production identity and schema`.

**Acceptance:** Starting API/Worker cannot migrate or adopt production; an existing installation continues only after a one-time audited adoption; a swapped database or storage directory fails readiness before serving writes.

## Task 5: Make reference synchronization planned, owned, and explicit

**Depends on:** Tasks 2 and 4

**Files:**
- Modify: `packages/database/src/seeds/customers.ts`
- Modify: `packages/database/src/seeds/document-templates.ts`
- Modify: `packages/database/src/seeds/translations.ts`
- Modify: `packages/database/src/seeds/workflow-v3.ts`
- Modify: `packages/database/src/repositories/customer-repository.ts`
- Modify: `packages/database/src/repositories/translation-repository.ts`
- Create: `apps/api/src/reference-data-sync.ts`
- Create: `apps/api/src/reference-data-sync.integration.test.ts`
- Modify: `apps/api/src/cli/sync-reference-data.ts`
- Modify: `apps/api/src/bootstrap.ts`
- Modify: `apps/api/src/bootstrap.integration.test.ts`
- Modify: `scripts/local-environment.mjs`
- Modify: `scripts/local-environment.test.mjs`
- Modify: `package.json`

**Steps:**
1. Add failing tests for dry-run default, missing-record creation, unchanged seed-owned updates, administrator-owned field preservation, conflict reporting, required apply confirmation/reason, and no synchronization or administrator reset on ordinary local restart.
2. Build a deterministic reference change plan before writing. Persist seed ownership only for fields that still match their last seed value; mark customer/translation fields administrator-owned when changed through admin repositories.
3. Require `--apply --reason <text>` (or equivalent explicit CLI inputs) to write the plan. Keep system-owned role/workflow definitions separate from administrator-owned customer/translation fields.
4. Remove every reference-sync and administrator-create call from ordinary startup/deploy paths. Add explicit `local:init`, `local:adopt`, `local:migrate`, and `reference-data:sync` commands with actionable failure messages.
5. Make `local:up` initialize only a genuinely empty environment once; otherwise verify identity/schema and reuse the stored administrator without rewriting it.
6. Run `pnpm test:local`, focused API/database integration tests, and two consecutive synthetic `local:up` preparations; expect the second run to produce no seed/admin writes.
7. Commit with `feat(reference-data): require owned explicit synchronization`.

**Acceptance:** An administrator edit survives startup and later sync, every proposed overwrite is visible before apply, and local/production restart never resets an account or reference record.

## Task 6: Enforce read-only maintenance mode in API and pause Worker claims

**Depends on:** Tasks 1, 2, and 4

**Files:**
- Create: `apps/api/src/plugins/maintenance-mode.ts`
- Create: `apps/api/src/plugins/maintenance-mode.test.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/src/app.test.ts`
- Modify: `apps/api/src/plugins/error-handler.ts`
- Modify: `apps/api/src/plugins/error-handler.test.ts`
- Modify: `apps/worker/src/config.ts`
- Modify: `apps/worker/src/config.test.ts`
- Modify: `apps/worker/src/index.ts`
- Modify: `apps/worker/src/queue/worker.ts`
- Modify: `apps/worker/src/queue/worker.test.ts`
- Modify: `infra/docker/compose.prod.yml`

**Steps:**
1. Add failing tests showing GET/HEAD/health/backup-status remain available, state-changing routes return sanitized `503 MAINTENANCE_MODE`, logout remains allowed, Worker finishes or releases its current fenced job, acknowledges the marker, and claims nothing new.
2. Add a Fastify hook that checks the validated read-only maintenance marker immediately before mutations and tracks active mutating requests for drain reporting.
3. Extend the Worker loop to observe the same marker before every claim, heartbeat its acknowledgement/current-job state, and remain alive but paused until maintenance clears.
4. Add a local-only drain-status health response containing counts/status only, with no filesystem path or secret.
5. Run API/Worker tests and a synthetic marker toggle against the locally built services.
6. Commit with `feat(runtime): pause writes and workers for maintenance`.

**Acceptance:** Once the host creates a valid marker, no new API mutation or Worker job begins; current work drains visibly; reads and health/status remain available.

## Task 7: Produce manifest-backed backups and expiring restore receipts

**Depends on:** Tasks 1-4 and 6

**Files:**
- Create: `apps/api/src/cli/describe-backup.ts`
- Create: `apps/api/src/cli/sanitize-restored-runtime.ts`
- Modify: `apps/api/package.json`
- Create: `infra/scripts/lib/production-operations.sh`
- Modify: `infra/scripts/backup.sh`
- Modify: `infra/scripts/verify-backup.sh`
- Modify: `infra/scripts/restore-rehearsal.sh`
- Modify: `infra/scripts/health-check.sh`
- Create: `scripts/production-operations.test.mjs`
- Modify: `package.json`
- Modify: `infra/systemd/operations.env.example`
- Modify: `infra/systemd/po-flow-backup.service`
- Modify: `infra/systemd/po-flow-restore-rehearsal.service`

**Steps:**
1. Add failing script/CLI tests for restrictive directories, immutable backup IDs, manifest counts, schema/release/instance identity, excluded runtime categories, checksum mismatch, unsafe archive paths, missing database-referenced files, stale receipts, and sanitized JSON reports.
2. Add common lock, operation-ID, maintenance-marker, cleanup-trap, report, and safe-path helpers using a root-owned `flock` under `/srv/po-flow/control`.
3. Enter maintenance, wait for Worker acknowledgement and active database transactions to drain, then create `database.dump`, `storage.tar.gz`, `manifest.json`, `SHA256SUMS`, and `gate-report.json` in a private temporary directory before atomic publication.
4. Extend verification to compare the manifest, dump catalog, storage archive, migration hashes, durable table counts, and every database storage reference.
5. Make restore rehearsal import into isolated PostgreSQL and storage, compare durable counts/references, confirm excluded runtime state can be sanitized, and atomically write a receipt tied to backup/schema/verifier/report hashes with a seven-day expiry.
6. Ensure failed or incomplete backup directories are never selected as latest and retention never deletes an unverified or in-use set.
7. Run `pnpm test:operations`, `bash -n infra/scripts/*.sh infra/scripts/lib/*.sh`, and an isolated backup/verify/rehearsal round trip.
8. Commit with `feat(backups): add manifests and restore receipts`.

**Acceptance:** A backup is valid only when its dump, files, manifest, hashes, database references, and identity agree; a deploy can prove a specific restore rehearsal is recent and authentic.

## Task 8: Add encrypted portable export and empty-target import

**Depends on:** Task 7

**Files:**
- Create: `infra/scripts/export-backup.sh`
- Create: `infra/scripts/import-backup.sh`
- Modify: `infra/scripts/lib/production-operations.sh`
- Modify: `scripts/production-operations.test.mjs`
- Modify: `package.json`
- Modify: `infra/systemd/operations.env.example`

**Steps:**
1. Add failing tests for missing recipient key, wrong decryption identity, plaintext cleanup, nonempty database/storage refusal, unsafe target paths, altered archives, preserved users/audit/files, cleared sessions/throttles/idempotency/leases/transient jobs, and import audit metadata.
2. Implement `backup:export` using `age` recipient encryption around a verified backup set. Use a private temporary directory and remove plaintext staging on every success/failure path.
3. Implement `backup:import` with explicit operator, reason, target environment, and empty-target confirmation. Refuse production defaults unless all identity and emptiness checks pass.
4. Restore the dump and storage into isolated target locations, verify counts/references/schema, clear runtime state through the dedicated CLI, record the system audit event, and only then make the imported target eligible for cutover.
5. Keep maintenance enabled until final target readiness succeeds. Never overwrite an existing production data root in place.
6. Run export/import round-trip tests with a temporary `age` key pair and synthetic users, sessions, audit rows, POs, and storage files.
7. Commit with `feat(backups): add encrypted clean-environment restore`.

**Acceptance:** The portable artifact is encrypted, cannot import into a nonempty target, preserves all durable agreed data, revokes every old session/runtime claim, and leaves verifiable audit evidence.

## Task 9: Turn deployment and rollback into a fail-closed state machine

**Depends on:** Tasks 3-8

**Files:**
- Modify: `infra/scripts/deploy.sh`
- Modify: `infra/scripts/health-check.sh`
- Modify: `infra/scripts/lib/production-operations.sh`
- Modify: `infra/docker/compose.prod.yml`
- Modify: `infra/docker/api.env.production.example`
- Modify: `scripts/production-operations.test.mjs`

**Steps:**
1. Add failing orchestration tests for preflight failure before maintenance, lock contention, drain timeout, backup failure, stale restore receipt, migration failure, activation failure, compatible rollback success, incompatible rollback refusal, rollback health failure, and explicit audited emergency override.
2. Implement the ordered state machine: lock, configuration/identity/migration preflight, maintenance/drain, fresh backup/verification, receipt check, explicit migration, release activation, full health suite, maintenance removal, lock release.
3. Remove reference sync and administrator bootstrap switches from deploy. Require those separate commands before or after deployment as documented operations.
4. Before rollback, load the previous and current release-schema manifests and current database head. Reactivate the previous release only when compatible.
5. After deploy or rollback, verify API readiness, database identity/schema, Worker heartbeat, storage references, public Web routes, release metadata, Nginx, and TLS. Leave maintenance enabled on every unverified path.
6. Emit one final JSON gate report and append a secret-safe system audit event for deploy, rollback, failure, or emergency override.
7. Run all orchestration fixtures, shell syntax, production Compose config, Nginx tests, and production-container smoke tests.
8. Commit with `feat(deploy): enforce production backup and rollback gates`.

**Acceptance:** No schema/release change can occur without all prerequisites; a failed deploy is either fully verified on a compatible previous release or remains safely read-only with an actionable recovery report.

## Task 10: Add administrator-only sanitized backup status

**Depends on:** Tasks 1 and 7

**Files:**
- Create: `packages/contracts/src/operations.ts`
- Create: `packages/contracts/src/operations.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `apps/api/src/routes/backup-status.ts`
- Create: `apps/api/src/backup-status.integration.test.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/src/config.ts`
- Modify: `apps/api/src/config.test.ts`
- Modify: `apps/web/src/types.ts`
- Modify: `apps/web/src/api.ts`
- Create: `apps/web/src/backup-status-admin.ts`
- Create: `apps/web/src/backup-status-admin.css`
- Create: `apps/web/src/backup-status-admin.test.ts`
- Modify: `apps/web/src/admin-page.ts`
- Modify: `apps/web/src/admin-page.test.ts`

**Steps:**
1. Add failing contract/API/Web tests for administrator authorization, status-only fields, backup/rehearsal expiry labels, inconsistent file counts, maintenance/failure display, inaccessible raw archive paths, and escaped error text.
2. Add `GET /api/v1/admin/backup-status` behind authentication and `system.admin`. Read only the validated sanitized catalog under `CONTROL_ROOT`; return unavailable status rather than filesystem errors.
3. Add the eighth administrator module with clear healthy/warning/blocked states, last backup/verification/rehearsal times, release/schema, counts, and maintenance state.
4. Do not add create/export/import/download buttons or return server paths, credentials, raw reports, keys, dumps, or archives.
5. Run contract, API, and Web tests plus Web build.
6. Commit with `feat(admin): show sanitized backup readiness`.

**Acceptance:** Administrators can determine whether deployment backup gates are healthy, while even an administrator session cannot retrieve or locate raw production backup material through the API.

## Task 11: Add failure-injection CI and full recovery evidence

**Depends on:** Tasks 1-10

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: `playwright.config.ts`
- Create: `e2e/backup-status.spec.ts`
- Modify: `scripts/e2e-environment.mjs`
- Modify: `scripts/e2e-environment.test.mjs`
- Modify: `package.json`

**Steps:**
1. Add CI fixtures for changed migration history, corrupt dumps, missing storage objects, wrong checksums, wrong `age` key, stale receipt, identity mismatch, nonempty import target, blocked write during maintenance, paused Worker, and incompatible rollback.
2. Add an isolated recovery job that creates synthetic durable and runtime data, backs it up, restores into an empty PostgreSQL/storage target, verifies durable counts/files, and proves sessions/runtime state were removed.
3. Add a Playwright administrator check for backup health, warning/blocked states, keyboard navigation, and absence of any raw-download action.
4. Upgrade GitHub action versions that currently emit runtime deprecation annotations while retaining the dedicated trusted Mac Runner and fork-PR exclusion.
5. Run `pnpm check`, `pnpm test:operations`, `pnpm test:e2e`, migration metadata comparison, Bash syntax, Nginx config test, and production-image smoke tests.
6. Commit with `test(operations): prove gated backup recovery`.

**Acceptance:** CI fails on every designed corruption or bypass path and produces successful evidence for a complete durable-data round trip into a clean target.

## Task 12: Update operating procedures and perform the local upgrade rehearsal

**Depends on:** Tasks 1-11

**Files:**
- Modify: `README.md`
- Modify: `docs/operations/deployment.md`
- Modify: `docs/operations/production-readiness.md`
- Modify: `docs/operations/backup-monitoring-and-restore.md`
- Modify: `docs/operations/customer-master-data.md`
- Modify: `infra/systemd/operations.env.example`
- Modify: `infra/docker/api.env.production.example`

**Steps:**
1. Document data/control/release path ownership, required tools, first initialization, existing-instance adoption, explicit migration, reference dry-run/apply, backup create/verify/export, restore rehearsal, clean import, deploy, compatible rollback, incompatible recovery, emergency override, and administrator status interpretation.
2. Replace stale README/production-readiness statements about the old branch and unmerged main with current, evidence-based status; continue to state clearly that production has not been deployed.
3. Back up the current local database and `.data/storage`, run migration `0020`, review and execute explicit local identity adoption, then restart twice to prove no administrator or reference rewrite.
4. Run a complete local maintenance → backup → verify → encrypted export → empty-target import → durable count/reference comparison → session cleanup → readiness sequence using disposable targets.
5. Run the final gate: `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow_test pnpm check`, `pnpm migration:check`, `pnpm test:operations`, `pnpm test:e2e`, `bash -n infra/scripts/*.sh infra/scripts/lib/*.sh`, and the production Compose/Nginx/image smoke checks.
6. Record local evidence and remaining external production prerequisites without claiming a real production deployment.
7. Commit with `docs(operations): document strong production recovery gates`.

**Acceptance:** A new operator can safely initialize or adopt an environment, deploy only through the gates, export all durable data, restore it into a clean installation, understand every failure state, and verify the result without access to undocumented knowledge.

## Verification Matrix

| Requirement | Tasks | Automated/manual evidence |
| --- | --- | --- |
| Code, database, storage, backup, and control separation | 1, 2, 4, 9, 12 | Identity mismatch tests, Compose mounts, documented path/permission inspection |
| Forward-only immutable migrations | 2, 3, 4 | `0020` upgrade test, migration hash/parent-chain fixtures, production verify-only startup |
| Explicit reference synchronization and admin ownership | 2, 5 | Dry-run/apply integration tests and consecutive-start no-write evidence |
| Fresh consistent backup before deployment | 6, 7, 9 | Maintenance/drain tests, manifest/reference verification, deployment failure fixtures |
| Recent proven restore capability | 7, 9, 11 | Isolated restore receipt and stale/tampered receipt rejection |
| Durable data/log/file/user portability | 2, 7, 8, 11, 12 | Encrypted export/import round trip and count/reference comparison |
| Sessions and runtime state excluded after import | 2, 8, 11 | Session/token/throttle/lease/job cleanup assertions |
| Compatible rollback only | 3, 9 | Compatible-success and incompatible-refusal orchestration fixtures |
| Mandatory post-deploy/post-rollback health | 6, 9, 11 | API/database/Worker/storage/Web/release smoke evidence |
| Secret-safe reports and audited overrides | 1, 7, 9 | Redaction tests, JSON reports, audit-event assertions |
| Administrator status without raw backup access | 10, 11 | Authorization/API contract and Playwright absence-of-download checks |
| Full primary recovery journey | 11, 12 | Maintenance through encrypted clean import and final readiness evidence |

## Later Phase

Provider-specific offsite upload, alert delivery, multi-region orchestration, automatic reverse migrations, and Web backup downloads remain out of scope. Future integrations must consume the sanitized catalog and signed gate reports rather than bypassing these controls.
