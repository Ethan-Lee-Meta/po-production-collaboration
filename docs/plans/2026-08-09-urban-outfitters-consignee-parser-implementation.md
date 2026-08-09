# Urban Outfitters Consignee Parser Hardening Implementation Plan

**Goal:** Parse the real Urban Outfitters ship-to block into a credible, review-only consignee candidate while rejecting flattened adjacent labels such as `Ship via : OCEAN`.

**Source design:** `docs/plans/2026-08-09-urban-outfitters-consignee-parser-design.md`

**Architecture:** Add a generic nested-label guard to explicit PDF master-data extraction, then add a narrow Urban Outfitters ship-to block extractor with cleaned provenance-bearing fields and a parser version bump.

**Technology:** TypeScript, Vitest, pdfjs-dist, the existing `@po-flow/po-parsers` package, and the local PostgreSQL-backed PO Flow environment.

**Assumptions:** Urban Outfitters fulfilment-centre names contain `FULFILMENT CENTER` or `FULFILLMENT CENTER`; the block is explicitly introduced by `Ship To`; existing accepted PO records remain immutable; the known bad pending candidate may be rejected through the audited administration workflow after verification.

## Task 1: Lock the false-positive and real ship-to behavior with tests

**Depends on:** None

**Files:**
- Modify: `packages/po-parsers/src/master-data-candidates.test.ts`
- Modify: `packages/po-parsers/src/parsers/customer-parsers.test.ts`

**Steps:**
1. Add a generic PDF regression fixture whose `Ship To` value begins with the adjacent `Ship via` label.
2. Assert that the generic extractor produces no consignee legal-name field for that line.
3. Add a realistic Urban Outfitters flattened ship-to block and assert one consignee candidate with a cleaned fulfilment-centre name, address, country code, provenance, and reduced confidence.
4. Preserve the existing partial/unlabelled block test.
5. Run `corepack pnpm --filter @po-flow/po-parsers test`; expect the new assertions to fail before implementation and pass afterward.

**Acceptance:** Tests distinguish a real ship-to block from an adjacent-column collision and never accept `Ship via : OCEAN` as master data.

## Task 2: Harden generic PDF labels and implement the Urban Outfitters block parser

**Depends on:** Task 1

**Files:**
- Modify: `packages/po-parsers/src/master-data-candidates.ts`
- Modify: `packages/po-parsers/src/parsers/urban-outfitters-parser.ts`

**Steps:**
1. Reject explicit PDF master-data values that begin with another label/value expression.
2. Locate the Urban Outfitters `Ship To` marker and following fulfilment-centre block on the same page.
3. Strip Season, Booking PO, Channel, VAT, Pre-Ticket, and similar adjacent metadata from candidate values.
4. Emit grouped consignee legal name, address, and country fields only when the block is complete enough for review.
5. Assign a confidence below clean explicit single-field labels and preserve exact source provenance.
6. Advance the Urban Outfitters parser patch version.

**Acceptance:** The parser produces a review-only candidate with the fulfilment centre and postal address, and produces no candidate for partial or ambiguous blocks.

## Task 3: Verify package behavior and the real source file

**Depends on:** Tasks 1 and 2

**Files:**
- Test: `packages/po-parsers/src/master-data-candidates.test.ts`
- Test: `packages/po-parsers/src/parsers/customer-parsers.test.ts`
- Source fixture: `/Users/lee/Documents/文档/UR PO.pdf`

**Steps:**
1. Run `corepack pnpm --filter @po-flow/po-parsers test`; expect all parser tests to pass.
2. Run `corepack pnpm --filter @po-flow/po-parsers typecheck`; expect no TypeScript errors.
3. Run the repository parser against the real PDF in memory and inspect only the candidate role, cleaned fields, confidence, and parser version.
4. Run `git diff --check`; expect no whitespace errors.

**Acceptance:** The real PDF yields one cleaned consignee candidate, keeps its PO draft valid, and never emits `Ship via : OCEAN` as a legal name.

## Task 4: Reconcile the local test candidate and preserve audit history

**Depends on:** Task 3

**Files:**
- No repository files

**Steps:**
1. Open the Urban Outfitters pending candidate in the local administration UI.
2. Reject only the known false candidate with an explicit parser-fix reason; do not delete the source file or its imported PO.
3. Confirm the customer directory shows zero pending Urban Outfitters candidates.
4. Confirm the local API remains ready and all 21 imported PO records remain present.
5. Commit implementation with `fix(parsers): harden Urban Outfitters consignee extraction`.

**Acceptance:** The false candidate is audibly rejected, the source and PO remain intact, and future imports use the corrected parser behavior.

## Verification matrix

| Requirement | Task | Evidence |
|---|---:|---|
| Reject adjacent flattened labels | 1–2 | Generic extractor regression test passes |
| Extract real consignee fields | 1–3 | Urban parser test and real-PDF in-memory result |
| Avoid false high confidence | 1–3 | Candidate confidence assertion below 0.98 |
| Preserve provenance and review gate | 1–3 | Candidate field-source assertions |
| Preserve imported PO and source | 4 | 21 PO records remain; source remains accepted |
| Remove unsafe local pending item | 4 | Audited rejection and zero pending UR candidates |

