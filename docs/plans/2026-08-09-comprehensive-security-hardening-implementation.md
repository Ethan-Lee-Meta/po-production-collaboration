# Comprehensive Security Hardening Implementation Plan

**Goal:** Close every confirmed security, reliability, operations, dependency, and browser-regression finding while preserving existing data and the one-command local workflow.

**Source design:** `docs/plans/2026-08-09-comprehensive-security-hardening-design.md`

**Architecture:** Add forward-only PostgreSQL state for durable login throttles, session lifecycle, job fencing, asynchronous comment imports, and Worker health; centralize upload structure/scanner policy in a reusable package; keep the Fastify/API, PostgreSQL queue, local storage, and vanilla TypeScript frontend architecture.

**Technology:** TypeScript, Node.js 22, Fastify 5, PostgreSQL 17, Drizzle ORM, ExcelJS, PDF.js, Nginx, Docker Compose, ClamAV, Vitest, Playwright, pnpm.

**Assumptions:** Production can allocate resources for a local ClamAV container and download its signature database; local development and automated tests use the explicit structure-only scanner mode. Existing sessions remain ordinary 8-hour sessions after migration. The remembered-device option applies to web cookie sessions; miniapp bearer sessions retain their existing lifetime.

## Task 1: Add forward-compatible security runtime schema

**Depends on:** None

**Files:**
- Modify: `packages/database/src/schema/identity.ts`
- Modify: `packages/database/src/schema/jobs.ts`
- Modify: `packages/database/src/schema/documents.ts`
- Modify: `packages/database/src/schema/index.ts`
- Modify: `packages/database/src/schema/schema.integration.test.ts`
- Create: `packages/database/drizzle/0017_security_runtime.sql`
- Create: `packages/database/drizzle/meta/0017_snapshot.json`
- Modify: `packages/database/drizzle/meta/_journal.json`

**Steps:**
1. Add failing schema assertions for remembered sessions, forced password change, hashed login-throttle buckets, per-claim job execution tokens, Worker runtime heartbeats, and asynchronous comment-import state.
2. Run `TEST_DATABASE_URL=postgresql://... pnpm --filter @po-flow/database test:integration`; expect the new assertions to fail against the old schema.
3. Add nullable/defaulted columns and new tables with indexes and bounded checks. Preserve all existing rows as ordinary sessions and completed comment-import batches.
4. Run `pnpm --filter @po-flow/database db:generate --name security_runtime --prefix index`; verify the migration and snapshot form a continuous parent chain.
5. Run the database integration suite against an isolated PostgreSQL database; expect all schema assertions to pass.
6. Commit with `feat(database): add security runtime state`.

**Acceptance:** Migration `0017` applies to a database containing existing users, sessions, jobs, and completed comment imports without deleting or rewriting business records.

## Task 2: Implement durable login throttling and remembered sessions

**Depends on:** Task 1

**Files:**
- Modify: `packages/contracts/src/identity.ts`
- Create: `packages/contracts/src/identity.test.ts`
- Modify: `packages/database/src/repositories/identity-repository.ts`
- Create: `packages/database/src/repositories/login-throttle-repository.ts`
- Create: `packages/database/src/repositories/login-throttle-repository.integration.test.ts`
- Modify: `apps/api/src/auth/service.ts`
- Modify: `apps/api/src/routes/auth.ts`
- Modify: `apps/api/src/auth.integration.test.ts`
- Modify: `apps/api/src/config.ts`
- Modify: `apps/api/src/config.test.ts`
- Modify: `infra/docker/api.env.production.example`

**Steps:**
1. Add contract and integration tests for omitted `rememberMe`, remembered 30-day sessions, ordinary 8-hour sessions, IP/username/combined throttles, generic failures, success reset, and cleanup of old buckets.
2. Run the focused contract and auth tests; expect them to fail.
3. Add `rememberMe: boolean = false`, calculate bounded cookie/session TTLs server-side, and store the session kind.
4. Hash normalized throttle keys and enforce combination, username, and IP thresholds transactionally in PostgreSQL. Keep the existing lightweight in-process IP limiter as defense in depth.
5. Ensure disabled users and password changes revoke all sessions.
6. Run `pnpm --filter @po-flow/contracts test && pnpm --filter @po-flow/api test`; expect the focused suites to pass.
7. Commit with `feat(auth): harden login sessions and throttling`.

**Acceptance:** A normal login expires after 8 hours, a remembered web login after 30 days, restart does not clear brute-force state, and response text does not reveal whether a username exists.

## Task 3: Add password and account lifecycle administration

**Depends on:** Tasks 1-2

**Files:**
- Modify: `packages/contracts/src/identity.ts`
- Modify: `apps/api/src/auth/guards.ts`
- Create: `apps/api/src/routes/account.ts`
- Create: `apps/api/src/routes/account.integration.test.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/src/cli/create-workflow-users.ts`
- Modify: `apps/web/src/api.ts`
- Create: `apps/web/src/account-security.ts`
- Create: `apps/web/src/account-security.test.ts`
- Modify: `apps/web/src/admin-page.ts`
- Modify: `apps/web/src/main.ts`
- Modify: `apps/web/src/styles.css`

**Steps:**
1. Add failing tests for self-service password change, forced-change routing, administrator reset, account disable/enable, session revocation, last-administrator protection, current-password confirmation, and audit events.
2. Implement account routes behind authentication, CSRF, and `system.admin` where applicable.
3. Mark newly provisioned workflow users and reset accounts as requiring password change; never place generated passwords in logs outside the explicit one-time CLI/admin response.
4. Add the web password-change screen and administrator account controls without changing existing customer/PO page layout.
5. Run API integration tests and web unit tests; expect all lifecycle cases to pass.
6. Commit with `feat(identity): add password and account lifecycle controls`.

**Acceptance:** A leaked password can be rotated, an account can be disabled, all sessions can be revoked, and no admin can accidentally disable the last active administrator.

## Task 4: Add bounded OOXML inspection and file scanning

**Depends on:** None

**Files:**
- Create: `packages/file-security/package.json`
- Create: `packages/file-security/tsconfig.json`
- Create: `packages/file-security/tsconfig.build.json`
- Create: `packages/file-security/src/index.ts`
- Create: `packages/file-security/src/ooxml-policy.ts`
- Create: `packages/file-security/src/ooxml-policy.test.ts`
- Create: `packages/file-security/src/scanner.ts`
- Create: `packages/file-security/src/scanner.test.ts`
- Modify: `pnpm-workspace.yaml`
- Modify: `pnpm-lock.yaml`
- Modify: `packages/file-storage/package.json`
- Modify: `packages/file-storage/src/types.ts`
- Modify: `packages/file-storage/src/local-file-storage.ts`
- Modify: `packages/file-storage/src/local-file-storage.test.ts`
- Modify: `apps/api/src/config.ts`
- Modify: `apps/worker/src/config.ts`

**Steps:**
1. Add a ZIP central-directory library and fixtures generated in tests for high compression ratio, too many entries, oversized uncompressed totals, macro/ActiveX/OLE/external-link parts, malformed archives, and valid XLSX.
2. Write failing policy tests proving rejection occurs before ExcelJS loads the workbook.
3. Implement lazy central-directory inspection with explicit limits and an allowlist/denylist for OOXML package parts and external relationships.
4. Define a scanner interface with structure-only test/development mode and a timeout-bounded ClamAV `INSTREAM` implementation. Treat unavailable, malformed, and timeout results as failures in production mode.
5. Extend local storage with quarantine, inspect, promote, and discard operations using random server-side names and atomic filesystem moves.
6. Run `pnpm --filter @po-flow/file-security test && pnpm --filter @po-flow/file-storage test`; expect malicious fixtures to be rejected and temporary files removed.
7. Commit with `feat(storage): quarantine and inspect uploaded documents`.

**Acceptance:** No XLSX reaches ExcelJS before central-directory limits pass, active OOXML content is rejected, and production scanner failure prevents promotion into formal storage.

## Task 5: Apply safe parsing limits and asynchronous comment imports

**Depends on:** Tasks 1 and 4

**Files:**
- Modify: `packages/po-parsers/src/readers/xlsx-reader.ts`
- Modify: `packages/po-parsers/src/readers/pdf-reader.ts`
- Modify: `packages/po-parsers/src/readers/pdf-image-reader.ts`
- Modify: `packages/po-parsers/src/readers/readers.test.ts`
- Modify: `packages/document-engine/src/customer-comments.ts`
- Modify: `packages/document-engine/src/contracts.ts`
- Modify: `packages/database/src/repositories/document-repository.ts`
- Modify: `apps/api/src/routes/documents.ts`
- Modify: `apps/api/src/documents.integration.test.ts`
- Create: `apps/worker/src/handlers/import-customer-comments.ts`
- Create: `apps/worker/src/handlers/import-customer-comments.test.ts`
- Modify: `apps/worker/src/index.ts`
- Modify: `apps/web/src/api.ts`
- Modify: `apps/web/src/main.ts`

**Steps:**
1. Add failing tests for row/cell/sheet limits, parser cancellation/timeout, queued comment imports, status polling, duplicate files, invalid hidden IDs, success, and failure cleanup.
2. Add pre-load OOXML inspection to every XLSX parser entry and retain post-load row/cell checks as defense in depth.
3. Add bounded PDF parse deadlines and cancellation checks between pages and image operations.
4. Replace synchronous `/documents/comments/import` parsing with quarantine/promote/queue behavior returning 202; add a status endpoint.
5. Implement the Worker comment-import handler and update the web UI to poll queued/processing/completed/failed states.
6. Run parser, document-engine, API integration, Worker, and web tests.
7. Commit with `feat(imports): process customer comments asynchronously`.

**Acceptance:** A compressed or oversized workbook cannot exhaust the API process, comment imports remain idempotent, and the user receives a stable asynchronous result.

## Task 6: Fence Worker side effects and cancel lost leases

**Depends on:** Tasks 1 and 5

**Files:**
- Modify: `packages/database/src/repositories/job-repository.ts`
- Modify: `packages/database/src/repositories/job-repository.integration.test.ts`
- Modify: `packages/database/src/repositories/import-repository.ts`
- Modify: `packages/database/src/repositories/document-repository.ts`
- Modify: `apps/worker/src/queue/worker.ts`
- Modify: `apps/worker/src/queue/worker.test.ts`
- Modify: `apps/worker/src/handlers/parse-source-file.ts`
- Modify: `apps/worker/src/handlers/parse-source-file.test.ts`
- Modify: `apps/worker/src/handlers/generate-document.ts`
- Modify: `apps/worker/src/handlers/generate-document.test.ts`
- Modify: `packages/file-storage/src/types.ts`
- Modify: `packages/file-storage/src/local-file-storage.ts`

**Steps:**
1. Add failing concurrency tests where a lease expires, another Worker reclaims the job, and the stale handler attempts to write a review result or generated file.
2. Generate a fresh execution token on every claim and require job ID, worker ID, and token for heartbeat, complete, and fail.
3. Convert heartbeat loss into handler cancellation; make handlers check cancellation before expensive work and before each side effect.
4. Fence final business writes inside transactions that verify the current job ownership tuple.
5. Stage generated/style-image files and promote only after the fenced transaction; discard the loser’s staged file.
6. Run queue integration and all Worker handler tests.
7. Commit with `fix(worker): fence side effects after lease loss`.

**Acceptance:** A stale Worker cannot overwrite parse metadata, complete a generation batch, import comments, or leave committed files after losing its lease.

## Task 7: Add Worker health, queue monitoring, and safe retention

**Depends on:** Tasks 1 and 6

**Files:**
- Create: `packages/database/src/repositories/maintenance-repository.ts`
- Create: `packages/database/src/repositories/maintenance-repository.integration.test.ts`
- Modify: `apps/worker/src/index.ts`
- Create: `apps/worker/src/healthcheck.ts`
- Modify: `apps/worker/package.json`
- Modify: `packages/file-storage/src/types.ts`
- Modify: `packages/file-storage/src/local-file-storage.ts`
- Modify: `packages/file-storage/src/local-file-storage.test.ts`
- Modify: `infra/docker/compose.prod.yml`
- Modify: `infra/scripts/health-check.sh`
- Modify: `infra/docker/api.env.production.example`
- Modify: `docs/operations/backup-monitoring-and-restore.md`

**Steps:**
1. Add failing integration tests for Worker heartbeat freshness, stale processing counts, queue depth, dead letters, expired session removal, completed-job retention, idempotency cleanup, and orphan cleanup across every storage namespace.
2. Update Worker runtime heartbeat independently of job execution and add a healthcheck command that fails when no fresh runtime heartbeat exists.
3. Run bounded periodic maintenance with explicit status/time predicates; never delete audit or formal business rows.
4. Extend the host health script to report stale jobs, queue depth, dead letters, restart counts, and scanner health.
5. Add Docker healthcheck and resource settings for Worker and scanner services.
6. Run shell syntax, Compose config, maintenance integration tests, and healthcheck unit/smoke tests.
7. Commit with `feat(operations): monitor workers and clean retained state`.

**Acceptance:** A stuck-but-running Worker becomes unhealthy, dead letters are visible, and bounded cleanup removes only records/files past the approved retention windows.

## Task 8: Correct HTTP headers, caching, request IDs, and OpenAPI access

**Depends on:** Task 2

**Files:**
- Modify: `infra/nginx/po-flow.conf`
- Modify: `infra/scripts/render-nginx-config.test.sh`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/src/app.test.ts`
- Modify: `apps/api/src/routes/style-images.ts`
- Modify: `apps/api/src/style-images.integration.test.ts`
- Modify: `apps/api/src/routes/documents.ts`
- Modify: `apps/api/src/documents.integration.test.ts`
- Modify: `apps/api/src/plugins/request-context.ts`

**Steps:**
1. Add failing tests for security headers on every Nginx location, `no-store` on protected content, server-generated UUID request IDs, and production administrator-only OpenAPI.
2. Make Nginx header inheritance explicit without requiring Nginx 1.29.3, preserving the intended per-location cache policy.
3. Ignore caller-provided request IDs, generate a UUID for every request, return it in the response, and keep the audit column bounded.
4. Protect OpenAPI with authentication and `system.admin` only in production; keep development discovery available.
5. Run API tests and `bash infra/scripts/render-nginx-config.test.sh`.
6. Commit with `fix(http): enforce production security boundaries`.

**Acceptance:** Runtime responses for `/`, assets, translations, release metadata, API errors, images, and downloads contain their expected security/cache headers, and unprivileged production callers cannot enumerate OpenAPI.

## Task 9: Resolve dependency advisories and add CI security gates

**Depends on:** Task 4

**Files:**
- Modify: `pnpm-workspace.yaml`
- Modify: `pnpm-lock.yaml`
- Modify: `package.json`
- Modify: `.github/workflows/ci.yml`
- Create: `scripts/security-audit.mjs`
- Create: `scripts/security-audit.test.mjs`
- Create: `docs/operations/dependency-security.md`

**Steps:**
1. Add tests for parsing pnpm audit JSON and enforcing only exact, documented advisory exceptions with review dates.
2. Upgrade or override vulnerable `uuid`, `nanoid`, and `esbuild` paths to patched compatible versions; run focused ExcelJS generation/parsing and Drizzle generation checks.
3. Add `pnpm security:audit` for production dependencies and a separately reported full-workspace audit.
4. Add the production audit to trusted CI before image construction and document the exception process.
5. Run `pnpm audit --prod`, `pnpm audit`, `pnpm security:audit`, and `pnpm check`; expect no unhandled advisory.
6. Commit with `build(security): gate vulnerable dependencies`.

**Acceptance:** Production CI fails on a new moderate-or-higher production advisory, and all currently reported advisories are patched or precisely documented.

## Task 10: Split frontend bootstrap and add remembered-login UI

**Depends on:** Tasks 2-3

**Files:**
- Create: `apps/web/src/bootstrap.ts`
- Create: `apps/web/src/router.ts`
- Create: `apps/web/src/session-controller.ts`
- Create: `apps/web/src/session-controller.test.ts`
- Modify: `apps/web/src/main.ts`
- Modify: `apps/web/src/api.ts`
- Modify: `apps/web/src/types.ts`
- Modify: `apps/web/src/styles.css`
- Modify: `apps/web/build.mjs`

**Steps:**
1. Add tests for remembered-login request shape, forced password-change routing, startup retry, logout, and hash navigation.
2. Extract only application bootstrap, route dispatch, and session/login state from `main.ts`; preserve existing page renderers and event behavior.
3. Add the “记住此设备（30 天）” checkbox with an unchecked default and clear explanatory copy.
4. Ensure no token is written to localStorage/sessionStorage and all user-facing API errors remain escaped.
5. Run web tests, typecheck, and build.
6. Commit with `refactor(web): isolate bootstrap and session routing`.

**Acceptance:** Existing pages render identically, remembered login is opt-in, forced password change cannot be bypassed through hash navigation, and startup failures show a recoverable action.

## Task 11: Add isolated browser end-to-end coverage

**Depends on:** Tasks 3, 5, 8, and 10

**Files:**
- Modify: `package.json`
- Modify: `pnpm-workspace.yaml`
- Modify: `pnpm-lock.yaml`
- Create: `playwright.config.ts`
- Create: `e2e/app-startup.spec.ts`
- Create: `e2e/authentication.spec.ts`
- Create: `e2e/customer-admin.spec.ts`
- Create: `e2e/upload-security.spec.ts`
- Create: `scripts/e2e-environment.mjs`
- Create: `scripts/e2e-environment.test.mjs`
- Modify: `.github/workflows/ci.yml`

**Steps:**
1. Add Playwright and an environment orchestrator that requires an explicit isolated `E2E_DATABASE_URL`, creates temporary storage, migrates/seeds only that database, and terminates every child process.
2. Add browser tests for startup, normal login, remembered cookie lifetime, logout, forced password change, permission denial, customer edit/save, malicious workbook rejection, and asynchronous comment-import status.
3. Add a dedicated CI PostgreSQL database/container and pinned Chromium runtime; never point E2E at the local development or production database.
4. Run `pnpm test:e2e`; expect all browser workflows to pass headlessly.
5. Commit with `test(e2e): cover critical production workflows`.

**Acceptance:** The previously observed splash-screen/login failure and inert customer-edit interactions would fail CI, and the suite cannot connect to a non-explicit database.

## Task 12: Complete production integration and documentation

**Depends on:** Tasks 1-11

**Files:**
- Modify: `scripts/local-environment.mjs`
- Modify: `scripts/local-environment.test.mjs`
- Modify: `compose.local.yml`
- Modify: `infra/docker/Dockerfile`
- Modify: `infra/docker/compose.prod.yml`
- Modify: `infra/scripts/deploy.sh`
- Modify: `infra/scripts/verify-web-artifacts.sh`
- Modify: `README.md`
- Modify: `HANDOFF.md`
- Modify: `docs/operations/deployment.md`
- Modify: `docs/operations/production-readiness.md`

**Steps:**
1. Update local orchestration for schema migration, structure-only scanning, new Worker health, and the unchanged one-command startup contract.
2. Add production ClamAV service/configuration, startup ordering, scanner readiness, and fail-closed deployment checks.
3. Build the production image and run the existing API/Worker/PostgreSQL/Nginx smoke test with new headers and health assertions.
4. Run `pnpm local:down`, `pnpm local:up`, verify login/customer editing/upload rejection, then stop only the processes started by the verification when appropriate.
5. Run `pnpm check`, isolated database integration suites, `pnpm security:audit`, `pnpm test:e2e`, `docker compose config`, `bash -n infra/scripts/*.sh`, `git diff --check`, and migration metadata generation comparison.
6. Update operations documentation with scanner resources, remembered sessions, password reset, retention, Worker alerts, and rollout/rollback checks.
7. Commit with `feat: complete comprehensive production hardening`.

**Acceptance:** The full local and production-shaped workflows pass from upload through parsing, review, customer maintenance, document generation, download, logout, cleanup, backup verification, and Worker failure detection.

## Verification Matrix

| Requirement | Task | Automated/manual evidence |
| --- | --- | --- |
| Existing-data-compatible migration | 1 | Isolated PostgreSQL migration with seeded pre-0017 rows |
| 8-hour and 30-day sessions | 2, 10 | Auth integration and browser cookie assertions |
| Durable brute-force controls | 2 | Restart-safe repository/API integration tests |
| Password reset, disable, revoke | 3 | Account lifecycle API and browser tests |
| ZIP/decompression and active-content limits | 4, 5 | Malicious generated fixtures rejected before ExcelJS |
| Production malware scan fail-closed | 4, 12 | Scanner timeout/unavailable tests and Compose smoke |
| Async comment import | 5 | API/Worker/web state-transition tests |
| Lost-lease side effects fenced | 6 | Two-Worker concurrency integration tests |
| Worker health and retention | 7 | Heartbeat, backlog, dead-letter, and cleanup tests |
| Security headers and protected caching | 8 | Nginx/API runtime header assertions |
| Trusted request IDs and private OpenAPI | 8 | API tests with spoofed/oversized headers and roles |
| Dependency advisory gate | 9 | Clean production audit and CI security job |
| Frontend maintainability | 10 | Bootstrap/session/router unit tests and unchanged build |
| Real browser regression protection | 11 | Headless Playwright critical journeys |
| One-command local and production integration | 12 | `local:up`, production image smoke, full `pnpm check` |

## Final End-to-End Verification

Use a new isolated PostgreSQL database and temporary storage. Start API, Worker, web proxy, and the configured scanner; log in with a forced-change user, set a new password, opt into remembered login, upload a valid PO, reject a crafted oversized XLSX, accept the valid import, edit customer master data, generate and download a document, submit an asynchronous customer-comment workbook, verify audit and queue completion, log out, and confirm the protected image/document and remembered session are no longer reusable. Then simulate a lost Worker lease and scanner outage and confirm neither stale results nor unscanned files are committed.
