# PO Production Platform Implementation Plan

**Goal:** Deliver a production-ready modular monolith that can authenticate an administrator, persist customer and PO data, enforce transactional workflow quantities, process files asynchronously, serve the administrator web app and mini program, and deploy reproducibly from GitHub to `47.120.61.170`.

**Source design:** `docs/plans/2026-08-01-production-architecture-design.md`

**Architecture:** TypeScript pnpm monorepo with Fastify API, React/Vite admin web, Taro mini program, PostgreSQL, a PostgreSQL-backed worker queue, versioned parser/document plugins, Nginx, and Docker Compose.

**Technology:** TypeScript, Node.js LTS, pnpm, Fastify, Zod, Drizzle ORM, PostgreSQL, React, Vite, Taro, Vitest, Playwright, Biome, Docker Compose, Nginx, GitHub Actions, GHCR.

**Assumptions:** SSH key authentication for `root@47.120.61.170` works; old application data may be deleted only after a read-only inventory and explicit generated deletion manifest; no real PO fixtures, V3 workbook, invoice templates, WeChat credentials, domain, or TLS certificate are currently in the repository; deployment by IP is staging-only until a domain and HTTPS are configured.

## Delivery Rules

- Work on `codex/production-foundation`, never directly on `main`.
- Keep `main` deployable and push each verified milestone to GitHub.
- Use small commits with tests and migration notes.
- Do not delete server files until the inventory and deletion manifest are stored under `docs/operations/`.
- Do not claim a parser or document template is complete without a real fixture and round-trip test.
- Preserve `prototype/` as the approved interaction reference until the production UI replaces every validated flow.

## Task 1: Establish the Monorepo and CI Baseline

**Depends on:** None

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `pnpm-lock.yaml`
- Create: `tsconfig.base.json`
- Create: `biome.json`
- Create: `.editorconfig`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `.github/workflows/ci.yml`
- Create: `apps/api/package.json`
- Create: `apps/api/tsconfig.json`
- Create: `apps/worker/package.json`
- Create: `apps/worker/tsconfig.json`
- Create: `packages/contracts/package.json`
- Create: `packages/contracts/tsconfig.json`
- Create: `packages/domain/package.json`
- Create: `packages/domain/tsconfig.json`

**Steps:**
1. Create branch `codex/production-foundation` from the latest `main` and push it to GitHub.
2. Define root scripts for `format`, `lint`, `typecheck`, `test`, and `build` using pnpm recursive execution.
3. Configure strict TypeScript with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, and Node/DOM library boundaries per package.
4. Configure Biome for fast formatting and linting without ESLint/Prettier duplication.
5. Add minimal package manifests and TypeScript project references.
6. Run `pnpm install`; expect a committed lockfile and no unresolved workspace dependency.
7. Run `pnpm lint && pnpm typecheck && pnpm test && pnpm build`; expect all empty-package baseline checks to pass.
8. Add GitHub Actions using the committed pnpm version and Node LTS, with dependency cache and the same four checks.
9. Commit with `build: establish production monorepo`.

**Acceptance:** A clean clone can run one install command and the full CI command set successfully.

## Task 2: Implement Shared Contracts and Core Domain Rules

**Depends on:** Task 1

**Files:**
- Create: `packages/contracts/src/index.ts`
- Create: `packages/contracts/src/common.ts`
- Create: `packages/contracts/src/auth.ts`
- Create: `packages/contracts/src/customers.ts`
- Create: `packages/contracts/src/purchase-orders.ts`
- Create: `packages/contracts/src/progress.ts`
- Create: `packages/contracts/src/documents.ts`
- Create: `packages/domain/src/index.ts`
- Create: `packages/domain/src/progress/quantity.ts`
- Create: `packages/domain/src/progress/release.ts`
- Create: `packages/domain/src/documents/compatibility.ts`
- Create: `packages/domain/src/purchase-orders/versioning.ts`
- Test: `packages/domain/src/**/*.test.ts`

**Steps:**
1. Write failing tests for partial quantity, exact release, over-release rejection, overproduction confirmation, minimum multi-field release, canceled PO rejection, and idempotent repeat semantics.
2. Port and strengthen the proven quantity rules from `prototype/domain.js` as framework-independent TypeScript.
3. Write failing tests for single/multi PO document templates, customer isolation, grouping keys, missing fields, and allowed PO states.
4. Implement document compatibility and PO version classification as pure functions.
5. Define Zod request/response schemas and stable error-code enums in `packages/contracts`.
6. Run `pnpm --filter @po-flow/domain test`; expect all domain tests to pass.
7. Run `pnpm typecheck`; expect contracts and domain packages to expose no `any` at public boundaries.
8. Commit with `feat: add shared contracts and domain rules`.

**Acceptance:** Quantity, PO-version, and document-selection behavior is fully testable without HTTP or PostgreSQL.

## Task 3: Add PostgreSQL Schema, Migrations, and Test Database

**Depends on:** Tasks 1-2

**Files:**
- Create: `packages/database/package.json`
- Create: `packages/database/tsconfig.json`
- Create: `packages/database/drizzle.config.ts`
- Create: `packages/database/src/client.ts`
- Create: `packages/database/src/schema/*.ts`
- Create: `packages/database/src/migrations/*`
- Create: `packages/database/src/repositories/*.ts`
- Test: `packages/database/src/**/*.integration.test.ts`
- Create: `infra/docker/compose.dev.yml`
- Create: `infra/docker/postgres/init.sql`

**Steps:**
1. Define enums and tables for customers, identity, PO/version/files, workflow/status, comments, documents, jobs, idempotency, and audit.
2. Add foreign keys, uniqueness constraints, checks, timestamps, and indexes from the approved design.
3. Generate the initial Drizzle migration and commit SQL for review.
4. Start PostgreSQL with `docker compose -f infra/docker/compose.dev.yml up -d postgres`; expect a healthy container bound only to localhost.
5. Run migrations against a disposable test database.
6. Add integration tests for `(customer_id, po_number)`, source hash uniqueness, immutable event relationships, and migration rollback compatibility.
7. Add repository transactions that accept an explicit transaction handle; prohibit hidden nested transactions.
8. Run `pnpm --filter @po-flow/database test:integration`; expect all tests to pass against real PostgreSQL.
9. Commit with `feat: add PostgreSQL persistence foundation`.

**Acceptance:** A fresh PostgreSQL instance migrates from zero and enforces the core uniqueness and history constraints.

## Task 4: Build API Composition, Configuration, and Observability

**Depends on:** Tasks 1 and 3

**Files:**
- Create: `apps/api/src/app.ts`
- Create: `apps/api/src/server.ts`
- Create: `apps/api/src/config.ts`
- Create: `apps/api/src/plugins/database.ts`
- Create: `apps/api/src/plugins/request-context.ts`
- Create: `apps/api/src/plugins/error-handler.ts`
- Create: `apps/api/src/routes/health.ts`
- Create: `packages/observability/package.json`
- Create: `packages/observability/src/index.ts`
- Test: `apps/api/src/**/*.test.ts`

**Steps:**
1. Write Fastify inject tests for `/api/v1/health/live`, `/ready`, unknown routes, validation errors, and request IDs.
2. Validate all environment variables at startup with Zod and fail fast without printing secrets.
3. Compose Fastify plugins explicitly and return RFC 9457-style errors with stable codes.
4. Add readiness checks for PostgreSQL and storage directories.
5. Generate OpenAPI from route schemas; do not maintain handwritten duplicate DTOs.
6. Run `pnpm --filter @po-flow/api test`; expect no network port requirement.
7. Run the API locally and request `/api/v1/health/ready`; expect `200` with dependency status.
8. Commit with `feat: add API runtime and health checks`.

**Acceptance:** The API starts from validated configuration, reports liveness/readiness correctly, and emits structured request logs without secrets.

## Task 5: Deliver Administrator Authentication and RBAC

**Depends on:** Tasks 3-4

**Files:**
- Create: `apps/api/src/modules/identity/*`
- Create: `packages/contracts/src/permissions.ts`
- Create: `packages/database/src/repositories/identity-repository.ts`
- Create: `apps/api/src/cli/create-admin.ts`
- Test: `apps/api/src/modules/identity/*.test.ts`
- Test: `apps/api/src/modules/identity/*.integration.test.ts`

**Steps:**
1. Write failing tests for valid login, invalid password, disabled account, expired session, CSRF protection, and permission rejection.
2. Implement Argon2id password hashing and opaque server-side sessions stored as hashes.
3. Set HttpOnly, SameSite, environment-aware Secure cookies; refuse production mode without HTTPS configuration.
4. Add reusable route permission guards and seed the approved role matrix.
5. Add a non-interactive administrator creation CLI that reads the initial password from stdin or environment, never command arguments.
6. Audit login success/failure, logout, role change, and administrator creation.
7. Run identity unit and integration tests.
8. Commit with `feat: add administrator authentication and RBAC`.

**Acceptance:** An administrator can log in and access protected routes while unauthorized roles receive stable `403` errors and audited events.

## Task 6: Deliver Customer and Manual PO Vertical Slice

**Depends on:** Tasks 2-5

**Files:**
- Create: `apps/api/src/modules/customers/*`
- Create: `apps/api/src/modules/purchase-orders/*`
- Create: `packages/database/src/repositories/customer-repository.ts`
- Create: `packages/database/src/repositories/purchase-order-repository.ts`
- Test: `apps/api/src/modules/customers/*.test.ts`
- Test: `apps/api/src/modules/purchase-orders/*.test.ts`
- Create: `packages/database/src/seeds/customers.ts`

**Steps:**
1. Seed stable customer IDs/codes for the six approved customer families.
2. Write API tests for customer list/detail and manual PO create/list/detail.
3. Implement cursor pagination and filters for customer, order date, ex-factory date, import date, latest update, PO state, owner, and keyword.
4. Create PO and initial version transactionally, including immutable audit metadata.
5. Reject duplicate `(customer_id, po_number)` with a stable conflict response.
6. Add shipping-date modification, cancellation, and new-version endpoints with required reason and optimistic version check.
7. Run API and database tests.
8. Commit with `feat: add customer and PO management APIs`.

**Acceptance:** An authenticated administrator can create and query a customer-scoped PO and all modifications are versioned/audited.

## Task 7: Implement Workflow Snapshots and Transactional Progress

**Depends on:** Tasks 2-6

**Files:**
- Create: `apps/api/src/modules/workflow/*`
- Create: `apps/api/src/modules/progress/*`
- Create: `packages/database/src/repositories/workflow-repository.ts`
- Create: `packages/database/src/repositories/progress-repository.ts`
- Create: `packages/database/src/seeds/workflow-v3-example.ts`
- Test: `apps/api/src/modules/progress/*.integration.test.ts`

**Steps:**
1. Seed the dynamic example workflow while labeling it non-final until the real V3 workbook is supplied.
2. Create a frozen PO workflow snapshot when a PO activates.
3. Write concurrent integration tests where two downstream updates race against the same upstream release.
4. Implement `SELECT ... FOR UPDATE` quantity updates, status events, current-value projection, and idempotency in one transaction.
5. Implement role ownership, locked/ready/partial/complete/closed transitions, special-process routing, correction requests, and short-quantity closure approval.
6. Add APIs for role tasks, complete progress view, field history, and audit history.
7. Run the concurrency test repeatedly; expect no downstream cumulative amount above the direct upstream release.
8. Commit with `feat: enforce transactional production progress`.

**Acceptance:** Concurrent API calls cannot violate quantity release rules, and every accepted or corrected value is traceable as an event.

## Task 8: Add File Storage, Upload Deduplication, and Jobs

**Depends on:** Tasks 3-6

**Files:**
- Create: `packages/file-storage/*`
- Create: `apps/api/src/modules/imports/*`
- Create: `apps/worker/src/index.ts`
- Create: `apps/worker/src/queue/*`
- Create: `packages/database/src/repositories/job-repository.ts`
- Test: `packages/file-storage/src/*.test.ts`
- Test: `apps/api/src/modules/imports/*.integration.test.ts`
- Test: `apps/worker/src/queue/*.integration.test.ts`

**Steps:**
1. Write tests for path traversal, MIME/extension mismatch, size limit, streaming hash, duplicate content, atomic move, and orphan cleanup.
2. Implement local storage with generated paths and an OSS-compatible interface boundary.
3. Stream multipart uploads to temporary storage while computing SHA-256.
4. Insert source-file metadata and parse job transactionally; reject exact duplicate hashes.
5. Implement job claim, lease, heartbeat, retry, dead-letter, and idempotent completion using `SKIP LOCKED`.
6. Add worker graceful shutdown so leased jobs can recover after process termination.
7. Run upload and queue integration tests.
8. Commit with `feat: add durable file import queue`.

**Acceptance:** Large files do not accumulate in API memory, exact duplicates are rejected, and interrupted jobs can be reclaimed safely.

## Task 9: Build Parser Plugin Infrastructure

**Depends on:** Task 8

**Files:**
- Create: `packages/po-parsers/package.json`
- Create: `packages/po-parsers/src/contracts.ts`
- Create: `packages/po-parsers/src/registry.ts`
- Create: `packages/po-parsers/src/manual-parser.ts`
- Create: `packages/po-parsers/src/parsers/*`
- Create: `packages/po-parsers/test/fixtures/README.md`
- Test: `packages/po-parsers/src/**/*.test.ts`

**Steps:**
1. Define detection, extraction, normalization, validation, confidence, and provenance contracts.
2. Implement a manual fallback parser so unknown files remain reviewable.
3. Add parser registry versioning and deterministic detection tie-breaking.
4. Create fixture placeholders and documented redaction requirements for real customer samples.
5. Implement customer parsers one at a time only when the referenced PDF/XLSX fixture is available; begin each with a failing golden test.
6. Store raw and normalized fields without overwriting either representation.
7. Commit infrastructure with `feat: add versioned PO parser registry`; commit each verified customer parser separately.

**Acceptance:** Unknown files reach manual review, and a new customer parser can be registered without changing import orchestration.

## Task 10: Build the Administrator Web Application

**Depends on:** Tasks 4-8

**Files:**
- Create: `apps/admin-web/package.json`
- Create: `apps/admin-web/vite.config.ts`
- Create: `apps/admin-web/src/main.tsx`
- Create: `apps/admin-web/src/app/*`
- Create: `apps/admin-web/src/features/auth/*`
- Create: `apps/admin-web/src/features/customers/*`
- Create: `apps/admin-web/src/features/purchase-orders/*`
- Create: `apps/admin-web/src/features/progress/*`
- Create: `apps/admin-web/src/features/imports/*`
- Create: `apps/admin-web/src/features/documents/*`
- Create: `apps/admin-web/src/styles/*`
- Test: `apps/admin-web/src/**/*.test.tsx`
- Test: `apps/admin-web/e2e/*.spec.ts`

**Steps:**
1. Port the approved visual language and navigation from `prototype/` without copying prototype data/state architecture.
2. Build typed API client, session bootstrap, error boundary, loading/empty/error states, and route-level code splitting.
3. Deliver login, Today, PO list/detail, import review, compact/complete progress, and document-generation routes as vertical slices.
4. Virtualize wide progress rows and lazy-load histories/images; preserve frozen customer/PO columns.
5. Add accessibility labels, keyboard navigation, focus management, reduced-motion support, and responsive layouts.
6. Add component tests and Playwright journeys against the real API.
7. Run `pnpm --filter @po-flow/admin-web build`; inspect bundle report and prevent accidental large dependencies.
8. Commit each route slice separately; final shell commit `feat: connect administrator web to production API`.

**Acceptance:** The primary administrator journey uses persisted API data and retains the approved simple interface behavior on desktop and mobile widths.

## Task 11: Implement Document Generation and Comments Round Trip

**Depends on:** Tasks 7-10

**Files:**
- Create: `packages/document-engine/*`
- Create: `apps/api/src/modules/documents/*`
- Create: `apps/api/src/modules/comments/*`
- Create: `apps/worker/src/handlers/generate-document.ts`
- Test: `packages/document-engine/src/**/*.test.ts`
- Test: `apps/api/src/modules/documents/*.integration.test.ts`
- Test: `apps/api/src/modules/comments/*.integration.test.ts`

**Steps:**
1. Write tests for template compatibility, mixed-customer rejection, missing fields, snapshot cutoff, and output naming.
2. Implement generation-batch creation and server-side revalidation inside a transaction.
3. Generate the internal workbook with `完整进度` and `更新明细`; reopen the file in tests and validate sheets, columns, values, and customer identity.
4. Generate customer progress with image placeholders, progress description, historical Comments columns, and one new blank Comments column.
5. Implement Comments import matching by batch/customer/PO IDs and reject history overwrite.
6. Keep invoice, packing-list, customs-invoice, and yarn templates reserved until real templates and required fields are supplied.
7. Commit with `feat: generate traceable progress workbooks`.

**Acceptance:** A selected PO set produces a verifiable workbook, and returned Comments append a new immutable round without crossing customers.

## Task 12: Build the Taro Mini Program

**Depends on:** Tasks 5 and 7

**Files:**
- Create: `apps/mini/package.json`
- Create: `apps/mini/config/*`
- Create: `apps/mini/src/app.*`
- Create: `apps/mini/src/pages/tasks/*`
- Create: `apps/mini/src/pages/purchase-order/*`
- Create: `apps/mini/src/pages/profile/*`
- Create: `apps/mini/src/services/*`
- Test: `apps/mini/src/**/*.test.tsx`

**Steps:**
1. Scaffold Taro with TypeScript and the shared contracts package.
2. Implement WeChat login adapter behind an interface and a development-only local session adapter.
3. Build role task list, complete dynamic field form, PO read-only search, history, correction request, and Jeven export entry.
4. Enforce UI ownership/locked states while treating server checks as authoritative.
5. Test quantity errors, offline/retry behavior, duplicate submission idempotency, and all supported field controls.
6. Build the WeChat target and verify package size budgets.
7. Commit with `feat: add role-based Taro mini program`.

**Acceptance:** A role user can update every assigned field and see the same persisted result in the administrator complete progress view.

## Task 13: Add Production Images, Nginx, Backups, and Deployment Scripts

**Depends on:** Tasks 4-12

**Files:**
- Create: `infra/docker/Dockerfile`
- Create: `infra/docker/compose.prod.yml`
- Create: `infra/nginx/po-flow.conf`
- Create: `infra/scripts/inventory-server.sh`
- Create: `infra/scripts/render-cleanup-manifest.sh`
- Create: `infra/scripts/deploy.sh`
- Create: `infra/scripts/rollback.sh`
- Create: `infra/scripts/backup.sh`
- Create: `infra/scripts/restore-test.sh`
- Create: `docs/operations/server-inventory.md`
- Create: `docs/operations/deployment.md`
- Create: `docs/operations/backup-and-restore.md`
- Create: `.github/workflows/image.yml`
- Create: `.github/workflows/deploy.yml`

**Steps:**
1. Build a multi-stage, non-root application image with health checks and a pinned base image digest.
2. Define production Compose services, memory limits, restart policy, internal networks, persistent volumes, and no public database/API ports.
3. Add Nginx static caching, `/api` proxying, security headers, upload limits, and HTTPS placeholders.
4. Make inventory scripts read-only and cleanup-manifest generation non-destructive.
5. Implement release-by-image-digest, migration check, health verification, and automatic rollback.
6. Implement encrypted/off-host-ready database and file backup manifests plus a restore drill.
7. Add GHCR image workflow and a manually approved production deployment workflow.
8. Run container security and configuration checks.
9. Commit with `ops: add reproducible production deployment`.

**Acceptance:** A tagged commit produces an immutable image and a failed health check restores the previous release without editing server code.

## Task 14: Inventory, Reset, and Prepare the Server

**Depends on:** Task 13

**Files:**
- Create: `docs/operations/server-inventory-47.120.61.170.md`
- Create: `docs/operations/server-cleanup-manifest-47.120.61.170.md`
- Modify: `docs/operations/deployment.md`

**Steps:**
1. Run only read-only SSH commands to inventory Ubuntu version, disks, memory, Swap, users, listening ports, systemd services, Java processes, Nginx sites, application directories, databases, cron jobs, firewall, and Docker state.
2. Record exact old service names, paths, Nginx files, databases, and expected retained system components.
3. Generate and review a cleanup manifest containing exact targets and backup locations; never use broad globs.
4. Back up configuration required for rollback of the cleanup operation.
5. Stop/disable the identified old Spring service, remove only manifest-listed old application resources, and remove the old Nginx site.
6. Verify SSH remains available, ports `22/80/443` remain allowed, and `8080`/PostgreSQL are not public.
7. Install Docker Engine/Compose if absent and create `/srv/po-flow/{releases,storage,backups}` plus `/etc/po-flow` with restricted permissions.
8. Commit the redacted inventory and manifest with `ops: document production server reset` and push before deploying.

**Acceptance:** The old application no longer runs or serves HTTP, retained OS/network components are intact, and only documented targets were removed.

## Task 15: Deploy and Verify the End-to-End Journey

**Depends on:** Tasks 10-14

**Files:**
- Modify: `prototype/verification.md`
- Create: `docs/operations/production-verification.md`
- Create: `tests/e2e/primary-journey.spec.ts`
- Create: `tests/performance/progress-update.js`

**Steps:**
1. Configure GitHub environment secrets without storing private keys or passwords in Git.
2. Deploy a fixed image digest to the server and apply migrations.
3. Create the first administrator through the secure CLI and immediately rotate the bootstrap secret.
4. Verify health, login, customer seed data, manual PO creation, workflow activation, partial upstream update, downstream limit rejection, accepted downstream update, complete progress view, and internal workbook generation.
5. Restart the server and confirm PostgreSQL, API, Worker and Nginx recover automatically.
6. Run backup and restore into an isolated database; compare row and file manifests.
7. Run performance smoke tests and record p50/p95, error rate, CPU and memory.
8. Confirm only `22/80/443` are externally reachable.
9. Update verification documents with exact commit SHA, image digest, migration version and known limitations.
10. Commit with `test: verify production primary journey` and merge through a GitHub Pull Request.

**Acceptance:** The production server completes the primary PO-to-progress-to-workbook journey, survives restart, restores from backup, and remains reproducibly tied to a GitHub commit.

## Missing Inputs and Deferred Work

- Real customer PO files are required before Tasks 9 customer parsers can be completed.
- `订单生产进度表V3.xlsx` is required to replace the example workflow definition.
- Real invoice, packing-list, customs-invoice, and yarn templates are required before those generators are enabled.
- WeChat AppID/secret and verified request domain are required for production mini-program login and publishing.
- A domain name is required before HTTPS and production-secure browser sessions can be enabled.

## Verification Matrix

| Requirement | Tasks | Evidence |
| --- | --- | --- |
| Low-resource, high-performance modular architecture | 1, 4, 13 | Build metrics, health checks, container/resource configuration |
| GitHub-managed reproducible development | 1, 13, 15 | CI checks, GHCR digest, PR and deployment record |
| Customer-isolated PO data | 3, 6 | Database uniqueness and API integration tests |
| Immutable PO versions and files | 3, 6, 8 | Version/hash conflict tests and audit events |
| Dynamic V3 sub-statuses on both clients | 7, 10, 12 | Shared workflow API and cross-client E2E test |
| Strict transactional quantity gate | 2, 7 | Unit and concurrent PostgreSQL tests |
| Extensible PO parsers | 8, 9 | Registry test and customer golden fixtures |
| Visible export filtering and customer rules | 2, 10, 11 | UI E2E and server compatibility tests |
| Internal workbook complete/detail sheets | 11 | Generated workbook round-trip test |
| Reserved future document templates | 10, 11 | Visible unavailable states and server rejection tests |
| Secure authentication and RBAC | 5 | Session, CSRF and permission tests |
| Auditable changes, cancellation, corrections | 5-7 | Immutable audit/status-event integration tests |
| Safe server reset | 13-14 | Inventory and exact cleanup manifest |
| Restart, backup and rollback recovery | 13-15 | Production verification report |

## Primary End-to-End Acceptance Journey

1. Administrator logs in.
2. Administrator selects a customer and creates or imports a PO.
3. System rejects an identical file or same-customer duplicate PO.
4. Administrator verifies fields and activates the frozen workflow.
5. Upstream role records a partial quantity.
6. Downstream role is blocked above the released quantity and succeeds within it.
7. Administrator sees every sub-status, operator, time and note in the complete progress view.
8. Administrator filters by customer/date/status and generates an internal workbook.
9. Workbook contains customer identity, every status, and immutable update events.
10. Deployment restart preserves data and queued work.
