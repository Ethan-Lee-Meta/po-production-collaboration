# PO Status and Document Generation Expansion Design

**Date:** 2026-08-01

**Status:** Approved

**Extends:** `docs/plans/2026-08-01-po-production-management-design.md`

## 1. Goals

Expand the approved PO operations prototype so that:

- every V3 sub-status can be updated in the employee client, viewed in the administrator client, and exported in the internal workbook;
- all document exports use visible, reusable PO filters;
- future invoice, packing-list, customs-invoice, yarn-calculation, and other generators have explicit reserved entry points and compatibility rules;
- customer identity is unambiguous across every record, screen, import, export, and generated file.

## 2. Complete Sub-status Model

Each workflow role contains an ordered list of status definitions rather than two hard-coded display fields.

A status definition stores:

- stable status ID;
- role ID;
- Chinese status name;
- input type: text, number, complete/incomplete, date, or image;
- required flag;
- quantity-release participation;
- display and export order;
- optional unit and help text.

Each PO status value stores:

- customer ID and PO ID;
- status-definition ID;
- current value;
- cumulative numeric value where applicable;
- current completion state;
- latest operator and update time;
- note and image references;
- immutable update-event history.

### Employee client

- Show every sub-status belonging to the employee's assigned role.
- Allow role-owned fields to be updated in any order.
- Render a control appropriate to each input type.
- Preserve the existing incremental-quantity and strict upstream-limit behavior for numeric fields.
- Show other roles as read-only context.

### Administrator client

- Compact progress mode continues to show one summary cell per role.
- Complete progress mode expands every role into all ordered sub-status columns.
- Selecting a cell shows its current value, operator, update time, note, images, and event history.
- The displayed values must come from the same status-value records used by the employee client.

### Internal progress workbook

The internal export contains at least two worksheets:

1. `完整进度`: one PO per row, with customer and PO identity columns followed by every V3 sub-status in role/status order.
2. `更新明细`: one update event per row, including customer, PO, batch, role, sub-status, old value, new value, incremental quantity, cumulative quantity, operator, timestamp, source, and note.

This preserves the wide V3 operating view without forcing event history into the same sheet.

## 3. Unified Document Generation Center

Rename `导出中心` to `文件生成` and use a full page instead of a narrow drawer for the main selection flow.

Document categories:

- progress: customer progress and internal complete progress;
- trade: commercial invoice and customs invoice;
- shipping: packing list and shipping documents;
- production: yarn calculation and future production workbooks;
- source: original PO archive.

Unavailable generators remain visible with a `已预留` label and a description of required data. They do not expose a false working generation action.

### Generation flow

`Choose document type -> Filter and select PO -> Complete missing data -> Preview and generate`

The PO-selection step always exposes:

- customer;
- date type: order date, ex-factory date, import date, or latest update date;
- date range;
- PO status;
- current production node;
- individual sub-status and completion state;
- responsible person;
- batch, PO number, and customer-style keyword;
- image, Comments, and missing-data flags.

The default date type is ex-factory date.

The result table supports row selection, select-all-current-results, saved filter presets, and a persistent selected-PO basket.

### Document-template rules

Every document template declares:

- single-PO or multi-PO scope;
- allowed PO states;
- required equal grouping keys, such as customer, currency, destination, or shipment date;
- required data fields;
- output format;
- template version;
- availability state.

Rules by type:

- Single-PO documents accept exactly one PO.
- Multi-PO documents accept one or more compatible PO records.
- Customer progress, invoices, packing lists, and customs invoices cannot mix customers.
- Shipment-level documents validate destination, currency, date, and other template-specific grouping keys.
- Internal progress may include multiple customers but keeps customer columns first and sorts by customer.
- Source-file ZIP exports may include multiple customers but create one top-level folder per customer.

The missing-data step displays only fields required by the chosen template that are not already available from PO data.

Generation is disabled until all required data and compatibility errors are resolved. The preview displays customer scope, selected PO records, data cutoff time, template version, and validation results.

## 4. Customer Master Data

Customer is a first-class required entity rather than a free-text PO label.

Customer data contains:

- stable customer ID and code;
- Chinese and English names;
- historical aliases;
- default language and currency;
- addresses;
- parser-template assignments;
- progress, invoice, packing-list, and other document-template assignments.

Every PO, status value, status event, Comment, image, source file, generation batch, and generated file is linked to customer ID.

The PO business uniqueness constraint is `(customer_id, po_number)`. Different customers may use the same PO number; the same customer may not create a duplicate PO.

### Interface rules

- Every PO list, progress row, mini-program task, detail view, and generated-file record shows customer identity.
- Customer remains a frozen left-side column in the complete progress workspace.
- The document-generation header continuously displays the active customer scope.
- Mixed-customer internal exports group and sort records by customer.
- Customer-facing and trade/shipping documents reject mixed-customer selections.
- Generated filenames include customer code.

Customer renaming changes master data without breaking historical references. Changing customer on a confirmed PO is a high-risk, administrator-confirmed version change.

## 5. Data Objects

Add or refine these objects:

- `Customer`
- `WorkflowStatusDefinition`
- `PurchaseOrderStatusValue`
- `StatusUpdateEvent`
- `DocumentTemplate`
- `GenerationBatch`
- `GenerationPurchaseOrder`
- `GeneratedFile`

`GenerationBatch` stores the customer scope, document type, filter snapshot, selected PO IDs, data cutoff timestamp, template version, operator, validation result, and output references.

## 6. Error Handling

- PO files with unknown customer remain in review and cannot activate production.
- Returned Comments must match export batch, customer ID, and PO ID.
- Incompatible multi-PO selections show the exact conflicting PO and field.
- Missing document data shows the exact PO and required field.
- Removing or reordering status definitions never rewrites active or historical PO workflow copies.
- Cross-customer customer-facing generation is rejected on both client and server.

## 7. Prototype Changes

1. Replace string-only workflow fields with typed status definitions and representative status values.
2. Render all role-owned sub-statuses in the employee task detail.
3. Render all sub-status columns in complete administrator progress mode.
4. Add an internal-workbook preview with `完整进度` and `更新明细` sheets.
5. Replace the existing export cards and drawer with a unified document-generation workspace.
6. Add working customer, date type/range, PO status, node, owner, and keyword filters.
7. Add a persistent selected-PO basket and compatibility messages.
8. Add reserved invoice, packing-list, customs-invoice, yarn-calculation, and future-document entries.
9. Strengthen customer identity labels and cross-customer validation throughout the prototype.

## 8. Verification

- Every employee sub-status has a matching administrator complete-view column.
- Every complete-view sub-status has a matching internal-export column.
- Filter combinations correctly reduce selectable PO records.
- Default date type is ex-factory date; all four date types are selectable.
- Customer-facing and trade/shipping document selections cannot mix customers.
- Internal progress can include multiple customers and keeps customer identity visible.
- Reserved generators remain visible but cannot be falsely generated.
- Status event preview includes operator, time, old/new values, quantity delta, and note.
