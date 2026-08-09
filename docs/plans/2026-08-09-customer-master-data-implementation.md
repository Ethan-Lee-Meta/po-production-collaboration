# Customer Master Data Workspace Implementation Plan

**Goal:** Let an administrator maintain complete customer billing, consignee, and notify-party profiles in one workspace, review source-backed import candidates before they change master data, and use frozen profile snapshots in generated business documents.

**Source design:** `docs/plans/2026-08-09-customer-master-data-design.md`

**Architecture:** Extend the existing customer and trade-profile model with role defaults and candidate storage, expose one customer-workspace API over repository transactions and audit events, derive candidates only from parser fields with explicit provenance, and keep document generation template-independent by consuming normalized profile snapshots.

**Technology:** TypeScript, Zod, Fastify, PostgreSQL 17, Drizzle ORM/Kit, Vitest, ExcelJS, pnpm 11.18, and the repository's framework-free Web client.

**Assumptions:** Existing `customer` trade profiles represent bill-to parties; `consignee` remains ship-to; `notify_party` is the only new role in this phase. Existing customer-linked profiles are preserved. A profile can be active without being the default, but at most one active default exists per customer and role. Import candidates may contain partial profile data, while creating a new approved profile still requires legal name, address, and country. Only explicitly labeled, source-backed fields are proposed; no heuristic may copy supplier bank details into customer data. Integration tests use an isolated PostgreSQL database and never the local application's database on port 5432.

## Task 1: Define normalized master-data contracts and pure rules

**Depends on:** None

**Files:**
- Modify: `packages/contracts/src/business-documents.ts`
- Modify: `packages/contracts/src/customers.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/contracts/src/customer-master-data.test.ts`
- Create: `packages/domain/src/customers/master-data.ts`
- Create: `packages/domain/src/customers/master-data.test.ts`
- Modify: `packages/domain/src/index.ts`

**Steps:**
1. Add failing contract tests for `notify_party`, active/default profile mutations, partial candidate data, decisions, workspace summaries, completeness, provenance, and optimistic versions.
2. Define the new schemas and types while keeping existing customer and trade-profile responses backward compatible.
3. Add pure normalization, bank-field exclusion, completeness, diff, and deterministic deduplication-key helpers.
4. Add rule tests for whitespace/case normalization, address differences, identical candidate suppression, partial data, and supplier-bank exclusion.
5. Run `pnpm --filter @po-flow/contracts test && pnpm --filter @po-flow/domain test`; expect both suites to pass.
6. Commit with `feat: define customer master data contracts`.

**Acceptance:** Contracts can represent all approved roles and candidate decisions, and pure rules produce stable diffs and deduplication keys without admitting bank data into customer candidates.

## Task 2: Add conservative profile-default and candidate storage

**Depends on:** Task 1

**Files:**
- Modify: `packages/database/src/schema/business-documents.ts`
- Create: `packages/database/src/schema/customer-profile-candidates.ts`
- Modify: `packages/database/src/schema/index.ts`
- Create: `packages/database/drizzle/0016_customer_master_data.sql`
- Create: `packages/database/drizzle/meta/0016_snapshot.json`
- Modify: `packages/database/drizzle/meta/_journal.json`
- Modify: `packages/database/src/schema/schema.integration.test.ts`

**Steps:**
1. Add `is_default` to trade profiles and allow `notify_party`, with a partial unique index that permits at most one active default per customer and non-company role.
2. Add candidate rows for nullable customer assignment, proposed role/data, normalized deduplication key, source-file reference and provenance, match evidence, status, target profile, decision actor/reason, timestamps, and version.
3. Generate the Drizzle migration with `pnpm --filter @po-flow/database exec drizzle-kit generate --name customer_master_data`; inspect and normalize the generated filename to the documented `0016_customer_master_data.sql` only if Drizzle produced a different slug without changing its contents.
4. Backfill `is_default` only when an existing customer has exactly one active profile for a role; leave ambiguous multi-profile groups without a default.
5. Extend schema integration assertions for tables, constraints, indexes, foreign-key delete behavior, and the snapshot parent chain.
6. Against isolated PostgreSQL, run `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:55439/po_flow pnpm --filter @po-flow/database test:integration`; expect migration and schema tests to pass.
7. Commit with `feat: store customer profile candidates`.

**Acceptance:** Existing records migrate without deletion or guessed defaults, duplicate active defaults are rejected by PostgreSQL, and pending candidates retain auditable source metadata.

## Task 3: Implement transactional customer workspace persistence

**Depends on:** Task 2

**Files:**
- Create: `packages/database/src/repositories/customer-master-data-repository.ts`
- Create: `packages/database/src/repositories/customer-master-data-repository.integration.test.ts`
- Modify: `packages/database/src/repositories/customer-repository.ts`
- Modify: `packages/database/src/repositories/customer-repository.integration.test.ts`
- Modify: `packages/database/src/repositories/document-data-repository.ts`
- Modify: `packages/database/src/repositories/document-data-repository.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Steps:**
1. Add failing repository tests for workspace summaries, profile counts, completeness, pending counts, multiple addresses, default switching, deactivation, stale versions, and audit history.
2. Implement customer workspace reads that return the basic record, all active and inactive customer-linked profiles, pending candidates, and redacted audit history.
3. Implement profile create/update/default/deactivate transactions with required reasons, role/customer scope validation, one-default invariants, and optimistic concurrency.
4. Implement candidate recording, unassigned listing, assignment, accept-as-new, merge-into-existing, and rejection transactions. Lock the candidate and target profile, recheck versions, retain rejected rows, and write customer-scoped audit events.
5. Ensure candidate acceptance strips every bank field and cannot mutate the customer code.
6. Keep company-profile reads and document-data behavior compatible; extend existing trade-profile reads to include role, active, and default metadata.
7. Run the isolated database integration suite; expect all repository and redaction tests to pass.
8. Commit with `feat: add customer workspace repository`.

**Acceptance:** Every master-data mutation is atomic, audited, version checked, and unable to create two active defaults or leak bank values into customer history.

## Task 4: Expose administrator-safe workspace and candidate APIs

**Depends on:** Task 3

**Files:**
- Create: `apps/api/src/routes/customer-master-data.ts`
- Create: `apps/api/src/customer-master-data.integration.test.ts`
- Modify: `apps/api/src/routes/customers.ts`
- Modify: `apps/api/src/routes/document-data.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/src/permissions.integration.test.ts`
- Modify: `packages/contracts/src/errors.ts`

**Steps:**
1. Add failing API tests for customer workspace retrieval, profile lifecycle, field-level candidate decisions, unassigned candidate assignment, audit history, validation, not-found, conflict, and CSRF behavior.
2. Add `GET /api/v1/customers/:id/workspace` for authorized reads and administrator-only profile/candidate mutation routes under `/api/v1/customer-master-data`.
3. Split existing `/trade-profiles` guards so reads remain available to document generators while every profile mutation requires `system.admin` and CSRF.
4. Map repository validation, role/default conflict, stale-version, and unavailable-source cases to explicit safe problem responses; preserve `INTERNAL_ERROR` for unexpected failures.
5. Return the current version with conflict details where the public error contract permits it, without disclosing sensitive values.
6. Run `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:55439/po_flow pnpm --filter @po-flow/api test`; expect the new and existing authorization suites to pass.
7. Commit with `feat: expose customer master data api`.

**Acceptance:** Non-admin users can read only what their existing permissions allow, only administrators can change master data or decide candidates, and all expected failures have actionable safe responses.

## Task 5: Capture source-backed candidates during PO import

**Depends on:** Tasks 1, 3

**Files:**
- Modify: `packages/po-parsers/src/contracts.ts`
- Create: `packages/po-parsers/src/master-data-candidates.ts`
- Create: `packages/po-parsers/src/master-data-candidates.test.ts`
- Modify: `packages/po-parsers/src/index.ts`
- Modify: `packages/po-parsers/src/parsers/boohoo-parser.ts`
- Modify: `packages/po-parsers/src/parsers/next-parser.ts`
- Modify: `packages/po-parsers/src/parsers/urban-outfitters-parser.ts`
- Modify: `packages/po-parsers/src/parsers/customer-parsers.test.ts`
- Modify: `apps/worker/src/handlers/parse-source-file.ts`
- Modify: `apps/worker/src/handlers/parse-source-file.test.ts`
- Modify: `apps/worker/src/handlers/parse-source-file.integration.test.ts`
- Modify: `packages/database/src/repositories/import-repository.ts`
- Modify: `packages/database/src/repositories/import-repository.integration.test.ts`

**Steps:**
1. Add anonymized extracted-field fixtures representing explicit bill-to, consignee, notify-party, tax/contact, and address labels from the reviewed workbook patterns; do not copy their real bank values or hard-code their cell coordinates.
2. Add failing pure tests proving only allow-listed semantic fields with provenance and sufficient confidence become candidates, transaction fields are ignored, ambiguous fields remain pending, and bank fields are always dropped.
3. Extend parser results with normalized partial master-data candidates. Add parser-specific extraction only where an explicit label is present; preserve the existing PO draft output.
4. During parse completion, resolve customer code/name/alias conservatively and record deduplicated candidates with source provenance. Unmatched results remain unassigned and no customer is created.
5. Make repeated parsing idempotent and keep source review functional even if candidate persistence fails safely; record an import review issue rather than overwriting master data.
6. Add integration tests for matched, unmatched, duplicate, low-confidence, and mixed-customer files.
7. Run `pnpm --filter @po-flow/po-parsers test && pnpm --filter @po-flow/worker test` plus the isolated import repository suite; expect all tests to pass.
8. Commit with `feat: propose customer data from imports`.

**Acceptance:** A supported import can create auditable pending or unassigned suggestions, but no parser or worker path can modify approved customer profiles automatically.

## Task 6: Build the integrated customer administration workspace

**Depends on:** Task 4

**Files:**
- Create: `apps/web/src/admin-customer-workspace.ts`
- Create: `apps/web/src/admin-customer-workspace.test.ts`
- Create: `apps/web/src/admin-customer-workspace.css`
- Modify: `apps/web/src/admin-page.ts`
- Modify: `apps/web/src/admin-page.test.ts`
- Modify: `apps/web/src/admin-page.css`
- Modify: `apps/web/src/api.ts`
- Modify: `apps/web/src/types.ts`
- Modify: `apps/web/src/main.ts`
- Modify: `apps/web/src/styles.css`

**Steps:**
1. Add failing UI-domain tests for customer selection, section navigation, completeness labels, profile grouping, candidate diffs, default switching, conflict recovery, and standard keyboard activation.
2. Replace the small inline customer form with a focused workspace containing Basic, Billing, Shipping/Notify, Trade Settings, Pending Data, and Change History sections.
3. Keep the customer row and explicit Edit button actionable; add profile, completeness, and pending counts to the table.
4. Implement create, copy, edit, make-default, and deactivate flows with required reason and current version. Hide supplier bank inputs for every customer-linked role.
5. Implement field-level Accept, Merge, Reject, and Assign actions with source/provenance display and before/after comparison.
6. On `409 CONFLICT`, preserve unsaved form values, show the current record version, and offer an explicit reload instead of silently retrying.
7. Verify responsive table/workspace behavior, visible focus, labels, button semantics, empty states, and error messages at desktop and narrow widths.
8. Run `pnpm --filter @po-flow/web test && pnpm --filter @po-flow/web typecheck && pnpm --filter @po-flow/web build`; expect all checks to pass.
9. Commit with `feat: add customer master workspace`.

**Acceptance:** An administrator can complete the full customer/profile/candidate workflow with mouse or keyboard from the Customer Data tab, while company-profile maintenance remains available separately.

## Task 7: Use default and temporary parties in frozen business documents

**Depends on:** Tasks 3, 4, 6

**Files:**
- Modify: `packages/contracts/src/business-documents.ts`
- Modify: `packages/domain/src/documents/business-rules.ts`
- Modify: `packages/domain/src/documents/business-rules.test.ts`
- Modify: `packages/database/src/repositories/document-repository.ts`
- Modify: `packages/database/src/repositories/document-data-repository.ts`
- Modify: `packages/database/src/repositories/document-data-repository.integration.test.ts`
- Modify: `apps/api/src/documents.integration.test.ts`
- Modify: `packages/document-engine/src/contracts.ts`
- Modify: `packages/document-engine/src/business-workbooks.ts`
- Modify: `packages/document-engine/src/business-workbooks.test.ts`
- Modify: `apps/web/src/document-selection.ts`
- Modify: `apps/web/src/document-selection.test.ts`
- Modify: `apps/web/src/main.ts`
- Modify: `apps/web/src/types.ts`

**Steps:**
1. Add `notifyPartyProfileId` to per-PO document data while preserving existing saved JSON defaults; keep consignee and notify party optional unless a template explicitly requires them.
2. Add failing tests for automatic default resolution, current-document profile override, customer/role scope validation, missing required profile details, and immutable snapshots.
3. Populate blank document selections from active customer role defaults without writing those defaults back to the customer or overwriting an explicit per-document selection.
4. Extend document selection so operators can choose bill-to, consignee, and notify party for the current document; non-admin users cannot create profiles from this screen.
5. Snapshot all referenced profiles and their versions at generation request time. Reject inactive, wrong-customer, or wrong-role selections before queueing.
6. Enrich the standard invoice, packing-list, and customs-invoice headings with normalized legal name, address, tax/contact, consignee, and notify-party data where the document type uses them; do not bind generation to the reference workbook layouts.
7. Prove that editing or deactivating a profile after queueing cannot change the generated workbook snapshot.
8. Run the domain, database, API, document-engine, and Web document-selection suites; expect all to pass.
9. Commit with `feat: generate documents from customer profiles`.

**Acceptance:** New documents use the selected or default normalized parties, temporary selections do not mutate master data, and generated output remains reproducible after later profile edits.

## Task 8: Verify the primary journey and repository gates

**Depends on:** Tasks 1–7

**Files:**
- Modify: `README.md`
- Modify: `HANDOFF.md`
- Modify: `docs/operations/production-readiness.md`
- Modify only if a gate exposes an in-scope defect in files listed by Tasks 1–7.

**Steps:**
1. Start a dedicated PostgreSQL 17 test container bound to `127.0.0.1:55439`, migrate it, and run all integration tests against that URL; do not point any test at port 5432.
2. Run `pnpm check`; expect formatting, lint, typecheck, unit tests, integration tests configured by the environment, and builds to pass.
3. Run the CI Drizzle generate-and-compare command from `.github/workflows/ci.yml`; expect no schema or metadata difference.
4. Run `git diff --check`; expect no output.
5. Restart or reuse `pnpm local:up`, log in as the local administrator, open Customer Data, edit the basic record, create bill-to/consignee/notify profiles, switch a default, review a seeded pending candidate, and verify the history.
6. Select a PO, generate representative commercial invoice, packing list, and customs invoice files, and inspect that chosen party details appear while the pre-existing generated snapshot remains unchanged after a later profile edit.
7. Check the customer workspace at desktop and narrow browser widths and verify keyboard-only navigation.
8. Document migration, permissions, candidate review, rollback-by-deactivation, and the fact that production deployment and real credentials remain external follow-up work.
9. Remove only the dedicated test container after verification, preserve its logs when a failure needs diagnosis, and leave the local development database and volumes untouched.
10. Commit with `docs: document customer master data operations` and commit any in-scope gate fix separately.

**Acceptance:** The complete path from imported source evidence through administrator approval to a frozen generated document works locally, all repository gates pass, and no local development or production data is deleted.

## Verification matrix

| Requirement | Task | Evidence | Expected result |
| --- | --- | --- | --- |
| Complete customer roles and durable fields | 1–4 | Contract, schema, repository, and API tests | Bill-to, consignee, and notify-party profiles are versioned and scoped correctly |
| One active default per role | 2–3 | PostgreSQL constraint and transaction tests | Competing defaults cannot coexist |
| No automatic overwrite from imports | 3–5 | Parser, worker, and repository integration tests | Imports create only pending or unassigned candidates |
| Source-backed review and audit | 3–6 | Candidate decision tests and UI smoke | Admin sees provenance and every decision has actor, time, and reason |
| Bank-data separation | 1, 3, 5, 6 | Normalization, persistence, audit, and UI tests | Supplier bank fields never enter customer candidates or forms |
| Usable customer workspace | 4, 6 | Web tests and desktop/narrow keyboard smoke | Customer rows open a complete editable workspace |
| Safe concurrency and history | 3–4, 6 | Stale-version and audit tests | Stale writes return conflict and do not overwrite current data |
| Default and temporary document parties | 7 | Document-selection and generation tests | Defaults prefill, overrides remain document-only, roles are validated |
| Immutable generated data | 7–8 | Generation repository/engine test and manual comparison | Later master-data edits cannot change a queued or archived document |
| Template independence | 5, 7 | Anonymized semantic fixtures and workbook tests | No feature depends on the six reference workbook coordinates |
| End-to-end readiness | 8 | `pnpm check`, Drizzle diff, whitespace check, local browser and workbook smoke | All available gates and the primary administrator journey succeed |
