# Local Production Hardening Implementation Plan

**Goal:** Make the hardening branch pass its pull-request gates while providing a tested `pnpm local:up` workflow and closing the identified production safety gaps.

**Source design:** `docs/plans/2026-08-08-local-production-hardening-design.md`

**Architecture:** Use a cross-platform Node.js local-process orchestrator, PostgreSQL advisory locking for cross-instance style-image mutation serialization, and a deployment-rendered Nginx hostname template.

**Technology:** Node.js 22, TypeScript, pnpm 11.18, Fastify, postgres.js, Drizzle ORM, PostgreSQL 17, Docker Compose, Bash, Nginx, Vitest, and Node's built-in test runner.

**Assumptions:** Production continues to run one or more API containers against the same PostgreSQL database; Docker Desktop is the supported local database runtime on macOS and Windows; local runtime data under `.data/` may be created but never committed; no production deployment, push, or pull request is authorized by this plan.

## Task 1: Restore a clean quality-gate baseline

**Depends on:** None

**Files:**
- Modify: `apps/api/src/config.ts`
- Modify: `apps/api/src/plugins/error-handler.ts`
- Modify: `packages/database/drizzle/meta/0011_snapshot.json`
- Modify: `packages/database/drizzle/meta/0012_snapshot.json`
- Modify: `packages/database/drizzle/meta/0015_snapshot.json`

**Steps:**
1. Install the frozen workspace dependencies with `corepack pnpm install --frozen-lockfile`.
2. Run `corepack pnpm format`; expect the known five files to be normalized.
3. Run `corepack pnpm format:check`; expect no formatting errors.
4. Inspect the snapshot-only changes to confirm they are mechanical JSON formatting.
5. Commit with `style: normalize hardening metadata`.

**Acceptance:** `corepack pnpm format:check` succeeds without excluding Drizzle metadata.

## Task 2: Add a cross-instance style-image mutation lock

**Depends on:** Task 1

**Files:**
- Create: `packages/database/src/advisory-lock.ts`
- Create: `packages/database/src/advisory-lock.integration.test.ts`
- Modify: `packages/database/src/client.ts`
- Modify: `packages/database/src/index.ts`

**Steps:**
1. Add a failing PostgreSQL integration test using two connections; expect a second callback using the same lock key to wait until the first releases it.
2. Implement a reserved-session advisory-lock helper with guaranteed unlock and connection release in `finally`.
3. Add a failure-path test proving a thrown callback releases the lock.
4. Run `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow corepack pnpm --filter @po-flow/database test`; expect all database tests to pass when Docker is available.
5. Commit with `fix: serialize style image mutations`.

**Acceptance:** Separate database connections cannot enter the same named mutation section concurrently, and exceptions do not leak the lock.

## Task 3: Put uploads and test-PO deletion inside the shared lock

**Depends on:** Task 2

**Files:**
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/src/routes/style-images.ts`
- Modify: `apps/api/src/routes/purchase-orders.ts`
- Modify: `apps/api/src/style-images.integration.test.ts`
- Modify: `packages/database/src/repositories/test-purchase-order-deletion-repository.ts`

**Steps:**
1. Inject one named mutation coordinator into both route groups.
2. Wrap multipart storage plus repository replacement in the upload critical section.
3. Wrap deletion planning, reversible file staging, database deletion, and finalization in the same critical section.
4. Preserve rollback behavior when database deletion fails and safe `INTERNAL_ERROR` behavior after a committed deletion.
5. Add an integration test that pauses an upload/deletion operation and proves the competing operation cannot pass the critical boundary.
6. Run `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow corepack pnpm --filter @po-flow/api test`; expect the style-image and deletion cases to pass.
7. Commit with `fix: make style image cleanup race safe`.

**Acceptance:** No style-image upload can create a database reference during the test-PO deletion file/database critical section, including across API processes sharing PostgreSQL.

## Task 4: Render a canonical production Nginx host

**Depends on:** Task 1

**Files:**
- Modify: `infra/nginx/po-flow.conf`
- Create: `infra/scripts/render-nginx-config.sh`
- Create: `infra/scripts/render-nginx-config.test.sh`
- Modify: `infra/scripts/deploy.sh`
- Modify: `.github/workflows/ci.yml`
- Modify: `docs/operations/deployment.md`
- Modify: `docs/operations/production-readiness.md`

**Steps:**
1. Add a failing renderer test for safe hostname substitution, unsafe hostname rejection, fixed canonical redirect, unknown-host rejection, and the absence of `includeSubDomains`.
2. Convert the Nginx configuration into a strict hostname template with separate default rejection servers.
3. Implement a Bash renderer that validates a DNS hostname and replaces the placeholder without interpreting replacement metacharacters.
4. Update deployment installation and rollback to render the target or previous release template before `nginx -t`.
5. Add the renderer test to the operations CI step.
6. Run `bash infra/scripts/render-nginx-config.test.sh` and `bash -n infra/scripts/*.sh`; expect both to succeed.
7. Commit with `fix: bind production nginx to canonical host`.

**Acceptance:** The installed Nginx configuration serves only `PUBLIC_ORIGIN`'s hostname, unknown hosts are rejected, and HSTS does not claim unverified subdomains.

## Task 5: Make reference-data ownership operationally explicit

**Depends on:** Task 1

**Files:**
- Modify: `apps/api/src/bootstrap.ts`
- Modify: `apps/api/src/bootstrap.integration.test.ts`
- Modify: `apps/api/src/cli/sync-reference-data.ts`
- Modify: `README.md`
- Modify: `HANDOFF.md`
- Modify: `docs/operations/deployment.md`
- Modify: `docs/operations/production-readiness.md`

**Steps:**
1. Refactor synchronization names and comments so administrator-owned insert-only data and system-owned versioned data are explicit.
2. Extend integration tests to prove edited customers/templates/translations survive while required role permissions and workflow definitions can advance.
3. Keep migration-only normal startup and the production confirmation gate.
4. Document release-directed synchronization after a verified backup instead of describing it as permanently first-run-only.
5. Run `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow corepack pnpm --filter @po-flow/api test`; expect bootstrap tests to pass.
6. Commit with `docs: define reference data ownership`.

**Acceptance:** Operators can tell which data sync may update, administrator edits remain protected, and future releases have a safe documented synchronization path.

## Task 6: Implement the one-command local environment

**Depends on:** Tasks 1 and 5

**Files:**
- Create: `scripts/local-environment.mjs`
- Create: `scripts/local-environment.test.mjs`
- Create: `scripts/serve-local-web.mjs`
- Modify: `package.json`
- Modify: `README.md`
- Modify: `HANDOFF.md`

**Steps:**
1. Add failing Node tests for prerequisite validation, password generation/reuse, local environment defaults, safe static-path resolution, API proxy selection, and child cleanup.
2. Implement `local:up` and `local:down` using Node built-ins and explicit argument arrays.
3. Store the generated administrator password with restrictive permissions under `.data/local/admin-password`; never pass it as a command-line argument.
4. Build and serve Web on loopback with `/api/` reverse-proxied to the local API.
5. Prefix API, Worker, and Web logs; forward `SIGINT`/`SIGTERM`; stop sibling processes if one exits unexpectedly; keep PostgreSQL data intact.
6. Document normal startup, password recovery, shutdown, Docker-not-running errors, and ARM Mac versus Linux X64 image parity.
7. Run `node --test scripts/*.test.mjs`; expect all orchestration tests to pass without Docker.
8. With Docker running, run `corepack pnpm local:up`, verify Web/API readiness and administrator login, interrupt it, then run `corepack pnpm local:down`.
9. Commit with `feat: add one-command local environment`.

**Acceptance:** A prepared Mac or Windows machine starts PostgreSQL, initializes the application, and exposes Web/API/Worker from one command without fixed credentials or destructive shutdown behavior.

## Task 7: Run the complete branch gate

**Depends on:** Tasks 2–6

**Files:**
- Modify only if a gate exposes a defect in an in-scope file.

**Steps:**
1. Run `corepack pnpm check`; expect formatting, lint, typecheck, tests, and builds to pass.
2. Run the CI Drizzle generate-and-compare command; expect `No schema changes` and an empty directory diff.
3. Run `git diff --check origin/main...HEAD`; expect no output.
4. Run `bash -n infra/scripts/*.sh` and `bash infra/scripts/render-nginx-config.test.sh`; expect success.
5. With Docker running, run the PostgreSQL integration suites and build/smoke the production image on the available platform; record that Linux X64 GitHub CI remains authoritative for production parity.
6. Inspect `git status`, commit any in-scope gate fixes, and leave the branch unpushed.

**Acceptance:** All locally available gates pass, remaining platform-specific CI evidence is explicitly identified, and the branch contains no unrelated changes.

## Verification matrix

| Requirement | Task | Evidence | Expected result |
| --- | --- | --- | --- |
| CI formatting is clean | 1, 7 | `corepack pnpm format:check` | Exit 0 with all snapshots included |
| Style-image deletion is race safe | 2, 3 | PostgreSQL/API concurrency tests | Competing mutation waits and no missing-file reference is created |
| Production host is canonical | 4 | Renderer test and `nginx -t` during deployment | Unknown hosts rejected; fixed-host HTTPS redirect |
| Reference data preserves admin edits | 5 | Bootstrap PostgreSQL tests | Admin-owned values unchanged; system definitions synchronized |
| One-command local startup works | 6 | Node tests plus local smoke | Web, API, Worker, and PostgreSQL become usable from one command |
| Shutdown preserves data | 6 | Signal test and `local:down` inspection | Processes stop without removing the named volume |
| End-to-end branch readiness | 7 | `pnpm check`, Drizzle diff, shell checks, Docker smoke | All available gates pass; Linux X64 CI is the remaining authority |
