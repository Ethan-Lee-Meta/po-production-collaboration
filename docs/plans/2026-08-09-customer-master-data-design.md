# Customer master data workspace design

Date: 2026-08-09 (UTC+8)

## Objective

Turn the basic customer list into one coherent customer workspace that can
maintain the durable party data needed by commercial invoices, packing lists,
customs invoices, and future business documents.

Imported PO and business-file data must never overwrite approved master data.
Recognized differences become review candidates that an administrator accepts,
merges, or rejects. The design uses normalized business fields and does not
bind the application to the coordinates or formatting of the six reference
workbooks reviewed during discovery.

## Chosen approach

The application will keep the existing customer record as the commercial
account and matching identity, while presenting its linked trade profiles in a
single customer workspace.

Alternatives were rejected because keeping customer and trade-profile editing
on separate administration pages leaves the relationship unclear, while an
unstructured custom-field model cannot reliably validate or generate business
documents.

## Data boundaries

The customer record remains responsible for:

- immutable customer code;
- display name and matching aliases;
- default currency;
- active state and optimistic-lock version; and
- brand or account identity used by PO matching.

Each customer can own multiple durable party profiles with these roles:

- bill-to/customer;
- consignee/ship-to;
- notify party; and
- an extensible other role only when a real document requirement appears.

A party profile contains legal name, address, country, contact name, email,
phone, registration number, VAT or tax number, default currency, default
Incoterm, and default payment terms. Multiple profiles may exist for one role,
but only one active profile per role is the default. Used profiles are
deactivated rather than physically deleted.

Supplier bank details remain part of the application's own company profile.
They must not be inferred into a customer's profile merely because they appear
on the same invoice.

PO number, contract number, invoice number and date, style and SKU data,
description and composition, quantities and prices, carton and size lines,
weights, volume, ports, carriers, and shipment dates are transaction data. They
remain on the PO, shipment, or document input and are not promoted to customer
master data.

## Customer administration workspace

Selecting the customer name, row, or explicit Edit action opens one customer
workspace instead of placing a small form below the table. The workspace has
these sections:

1. **Basic data** — code, display name, aliases, default currency, and active
   state.
2. **Billing data** — bill-to legal entity, registered address, tax identity,
   contacts, and default payment terms.
3. **Shipping and notification parties** — multiple consignee and notify-party
   profiles with default and active markers.
4. **Trade settings** — default Incoterm, payment terms, destination country,
   and common transport mode where they are truly durable defaults.
5. **Pending data** — source-backed candidate differences with Accept, Merge,
   and Reject actions.
6. **Change history** — actor, time, reason, and before/after values.

The customer table shows profile count, completeness, and pending-candidate
count. Every mutation requires a change reason and the current version. Address
records can be copied, made default, or deactivated. Keyboard and pointer users
receive explicit interactive controls; a row click is a convenience rather
than the only way to edit.

Document generation selects the active default profiles but permits an
operator to choose another active profile for the current document. A
document-only choice does not mutate the customer master.

## Candidate review flow

After a PO or supported business file is parsed, the importer matches a
customer by normalized code, name, and aliases. Recognized durable fields are
normalized into semantic profile data independent of workbook coordinates.

For each recognized profile:

1. identical normalized data is ignored;
2. repeated unresolved data is deduplicated;
3. new or differing data creates a pending candidate with source document,
   source location when available, detection time, match evidence, normalized
   value, and status;
4. unmatched customers create unassigned candidates rather than new customer
   records; and
5. only an administrator can accept, merge, reject, or assign a candidate.

Acceptance runs in one transaction, checks the target record version, updates
or creates the selected profile, applies default-role invariants, records the
required reason and audit event, and marks the candidate accepted. Rejection
retains the candidate and reason for audit and deduplication.

Low-confidence or ambiguous recognition always remains pending. There is no
automatic overwrite path.

## Document data flow

Before generating an invoice, packing list, customs invoice, or later business
document, the API resolves the chosen company, bill-to, consignee, and notify
profiles together with the PO or shipment data. It reports missing required
fields by section.

Once validation succeeds, generation stores an immutable snapshot of the
resolved profile data and transaction input. The document engine renders from
that snapshot. Later customer edits therefore affect only future documents and
cannot silently change an issued or archived document.

Templates remain replaceable. They consume normalized fields rather than
owning the customer-data schema.

## Authorization, concurrency, and errors

- Administrators can mutate master data and decide candidates; permitted
  operational roles may read profiles and select them for document generation.
- Existing optimistic concurrency remains mandatory. A stale write returns a
  clear conflict and the current version instead of overwriting another edit.
- Profiles referenced by history cannot be deleted and are deactivated instead.
- Duplicate default profiles are rejected transactionally.
- Candidate source files that no longer exist do not invalidate audit metadata;
  the UI reports that the source is unavailable.
- Internal exceptions use the existing safe `INTERNAL_ERROR` contract while
  validation, authorization, conflict, and not-found cases retain specific
  problem codes.
- Sensitive values are never written to general request logs.

## Compatibility and migration

Existing customers and linked customer/consignee trade profiles remain valid.
The migration adds only the role/default metadata and candidate storage needed
by the workspace, plus indexes and constraints for customer, role, status, and
deduplication lookups. Existing records are backfilled conservatively; no
reference-data synchronization overwrites administrator edits.

The current standalone trade-profile administration can remain available
during rollout for company-profile maintenance, while customer-linked profile
editing moves into the customer workspace.

## Verification

Tests will cover:

- Drizzle migration metadata and snapshot-parent continuity;
- role/default constraints and conservative migration of existing profiles;
- customer/profile APIs, authorization, optimistic conflicts, and audit events;
- candidate matching, normalization, deduplication, assignment, acceptance,
  merging, rejection, and ambiguous input;
- protection against customer ingestion of supplier bank data;
- clickable and keyboard-accessible customer navigation, profile editing,
  multi-address defaults, and field-level candidate review;
- generation preflight, default and temporary profile selection, and immutable
  document snapshots; and
- anonymized fixtures representing the field combinations found in the
  reference commercial invoices, packing lists, customs invoice, and export
  plan without hard-coding their templates.

The completed change must pass the repository's format, lint, typecheck, unit,
integration, build, Drizzle metadata, and whitespace gates. Local browser smoke
testing will confirm the full administrator flow against the one-command local
environment.

## Out of scope

- Fixing the six reference workbook templates or importing them as mandatory
  templates.
- Automatically creating a customer from an unmatched file.
- Automatically accepting recognized master-data changes.
- Promoting shipment-specific values into durable customer defaults without an
  explicit administrator decision.
- Production deployment, real-domain TLS, or real external credentials.
