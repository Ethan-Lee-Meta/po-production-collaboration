# PO Production Management System Design

**Date:** 2026-08-01

**Status:** Approved

## 1. Goal

Build a simple PO production management system with two clients:

- an administrator web app for PO import, verification, global progress, exceptions, changes, cancellation, and export;
- a WeChat mini program for role-based production updates and lightweight administrator access.

The primary outcome is that Jeven can immediately see which PO needs attention, where each PO is blocked, who owns the next action, and what can be exported to a customer.

## 2. Product Principles

- Show actions and exceptions before complete data.
- Keep one primary action on each employee screen.
- Use progressive disclosure instead of displaying every field at once.
- Preserve original files and immutable history.
- Apply all workflow, quantity, and permission rules on the server.
- Keep customer-facing exports stable even when the internal data model evolves.

## 3. Core Assumptions

- One PO normally represents one style, color, destination, and ex-factory date.
- A PO may contain multiple sizes. Size data is retained but does not create separate progress tasks in phase one.
- Production progress is tracked at PO level.
- Completed production quantities may exceed ordered quantity.
- A downstream node may never report more cumulative quantity than its direct upstream node has released.
- The role and status sequence comes from `订单生产进度表V3.xlsx` and is fixed in phase one.
- Administrators may change responsible people and assignment rules without changing the workflow sequence.

## 4. Users and Permissions

### Jeven / administrator

- View all PO data, progress, files, comments, and logs.
- Import and verify PO files.
- Modify, version, cancel, assign, correct, approve, and export.
- Upload optional PO images from web or mini program.
- Configure people, role assignments, parity rules, and customer templates.

### Sales / Liu Liang

- View all PO basic information and relevant progress.
- Update assigned status fields.
- Decide whether a PO needs a special process.

### Production employees

- Search PO data in read-only mode.
- Update only unlocked nodes assigned to them.
- View their own history and relevant PO context.

### Read-only users

- View authorized PO data.
- Cannot update or export unless separately granted permission.

## 5. Information Architecture

### Administrator web app

The web app has five primary destinations:

1. **Today:** action-first home for pending verification, blocked flow, delivery risk, PO changes, approvals, and recent activity.
2. **PO management:** all PO records, import, search, filtering, modification, cancellation, and source-file download.
3. **All progress:** a dedicated complete progress surface that replaces the current progress import/export screen.
4. **Export center:** customer progress, internal progress, source-file ZIP exports, and export history.
5. **Settings:** users, permissions, assignments, special-process rules, and parser templates.

The top bar always exposes global search and one prominent `Import PO` action.

### WeChat mini program

The mini program has three primary destinations:

1. **My tasks:** unlocked work assigned to the current user.
2. **PO search:** read-only PO search for employees; full search for Jeven.
3. **Me:** personal history, notifications, and account state.

Jeven additionally sees all PO, exception handling, and progress export actions.

## 6. PO Import and Verification

The import flow is:

`Batch upload -> Parse -> Duplicate/version check -> Administrator verification -> Batch number generation -> Production activation`

### Customer parsers

Each customer format uses an independently versioned parser.

#### Wallis, Burton, and Debenhams

- Customer: brand/customer position in the document.
- PO number: `Purchase Order No`.
- Freight method: `Freight Method`.
- Order date: `Date Order Placed`.
- Ex-factory date: `Ex Factory Date`.
- Style description: `Description`.
- Quantity: `Total Units`.

#### Jaded London

- Customer: `Jaded London` position.
- PO number: `Ref`.
- Order date: `Created Date`.
- Ex-factory date: `Ex Factory Date`.
- Customer style: SKU content before the size suffix separator.
- Style description: product description content before the size suffix.
- Quantity: `Total Unit Qty`.

#### Urban Outfitters

- PO number: `Purchase Order #`.
- Order date: `Order Date`.
- Ex-factory date: `Ship Date`.
- Freight method: `Ship via`.
- Destination/country: `Ship To`.
- Color: `Vendor Color`.
- Quantity: final `Total Units` value.
- Style description: the standalone merged-cell description, such as `LOOM ZIP THRU LOOSE KNIT`.

#### NEXT UK

- Customer style: `Item Number`.
- Style description: `Item Description`.
- Customer/destination: `Destination`.
- Freight method: `Transport Mode`.
- PO number: `Contract No`.
- Ex-factory date: `Ex-Factory Date`.
- Quantity: `Total`.

### Data preservation

- Preserve the original source file and every extracted field.
- Store both original text and normalized Chinese values.
- Use dictionaries for fixed terms and editable translation for free text.
- Never overwrite original content with a translation.
- Store currently unused fields as structured extension data for invoices, packing lists, customs invoices, yarn calculations, and future ERP integration.

### Verification UI

- Show the source document on the left and extracted fields on the right.
- Default to required fields and fields with low confidence, missing values, or conflicts.
- Collapse fields that passed validation.
- Keep `Confirm and create PO` fixed at the bottom.
- Preserve failed files and route them to manual completion.

## 7. Duplicate Detection, Versions, and Files

### Duplicate detection

- Compute a content hash for every uploaded file.
- Reject an identical file even if its filename has changed.
- Compute a semantic fingerprint from customer, PO number, and normalized key values.
- Reject the same PO with identical business content.
- Treat the same PO with changed content as a proposed new version.

### Versioning

- Show field-level differences before applying a new version.
- Keep every source file and previous PO version.
- Recalculate remaining quantities after an approved quantity change without deleting progress events.
- Require administrator confirmation when the new PO quantity is below a recorded completed quantity.
- Allow a lightweight shipping-date change flow with mandatory reason.

### Cancellation

- Cancellation immediately prevents further production updates.
- Require a cancellation reason.
- Preserve all files, progress, quantities, comments, and logs.
- Never delete a canceled PO or reuse its batch number.
- Administrator-only cancellation reversal is logged as a separate event.

### File naming and export

- System filename: `{customer}_{po-number}_V{version}_{import-date}.{extension}`.
- Preserve and display the original filename.
- Allow download of any historical version.
- Export filtered source PO files as a ZIP archive.

## 8. Batch Number and Assignment Rules

- Generate a batch number only after administrator verification.
- Format: `K` followed by a unique integer.
- Default: current historical maximum plus one.
- Administrators may edit the number.
- Future numbers continue from the highest number ever assigned.
- Canceled numbers are not reused.
- Front-finishing staff are assigned according to odd/even K batch number.
- Liu Liang confirms whether special processing is needed.
- Special process `埋夹 02` is assigned to front finishing.
- Other special processes are assigned to back finishing.
- Unconfirmed special processing keeps dependent nodes locked.

## 9. Production Workflow and Quantity Gate

Each PO receives a copy of the active workflow-template version. A node has one of these states:

`Locked -> Ready -> Partial -> Complete -> Closed`

### Field behavior

- Status fields follow the input type declared in V3: text, number, or complete/incomplete selection.
- A user may update their own fields in any order.
- Required text and complete/incomplete fields must be satisfied before quantity is released.
- Numeric fields may release a partial quantity.
- If several required numeric fields control a stage, the released quantity is the minimum cumulative amount among them.

### Strict quantity gate

- A downstream cumulative quantity cannot exceed direct upstream released quantity.
- Example: upstream `300/1000` means downstream may report at most `300`.
- When upstream rises to `700`, the downstream limit rises to `700`.
- If downstream has released `250`, the following node may report at most `250`.
- The first production node may exceed ordered quantity after explicit confirmation.
- Later nodes may process overproduction but still cannot exceed their direct upstream release.
- Quantity checks execute transactionally on the server to prevent concurrent over-reporting.

### Closing below ordered quantity

- A user may request closure at the current quantity.
- A reason is required.
- Jeven approves or rejects the request.
- Approved closure is visibly labeled `short quantity closure` and remains in history.

### Corrections

- Submitted events are not overwritten.
- Employees request a correction with a reason.
- Jeven approves or directly applies corrections with a reason.
- Original value, corrected value, actor, approver, and time remain visible.

## 10. Interface Design

### Visual language

Use a restrained production-ledger style:

- warm off-white background and ink-blue text;
- green for complete, amber for partial or due soon, and red only for errors or overdue work;
- clear typography and tabular numerals;
- thin ruled separators instead of excessive cards;
- color plus text/icon labels for accessibility;
- generous spacing in action screens and controlled density in the complete progress table.

### Today page

The first screen shows:

- pending verification;
- blocked production;
- imminent shipping risk;
- PO changes and approvals;
- a priority action list;
- recent updates.

Avoid decorative charts. Every highlighted item must lead to an action or explanation.

### All progress page

Provide two modes:

- **Compact:** one column per role with summary status and quantity.
- **Complete:** expand each role into all V3 status columns.

Keep batch number, customer, PO number, quantity, and ex-factory date frozen on the left. Group status columns by role and production order. A progress cell shows state, cumulative quantity, current upper limit, and last update time.

Clicking a cell opens a right-side drawer with history, notes, images, and actions without leaving the table. Bulk controls appear only after rows are selected.

### PO detail

Show a compact identity bar followed by a production flow line. Use four tabs:

- Production progress
- PO data
- File versions
- Activity log

### Employee update

- Display only currently actionable tasks by default.
- Show batch, customer, PO, shipping date, ordered quantity, and current processable quantity.
- Use `quantity completed this time` as the default input.
- Calculate and preview the new cumulative value before submission.
- Allow note and image attachment.
- Use one primary `Update progress` action.

## 11. Progress Import and Export

### Export types

- Customer progress workbook based on V3 sheet two.
- Internal complete progress workbook.
- Filtered source PO ZIP archive.

### Current-progress description

Generate deterministic text from current stage states and quantities. Example:

`Front finishing 700/1000; special process not required; back finishing 300/700; waiting for back finishing to continue.`

Use Chinese internally and customer-template language externally. Do not generate this description from an unconstrained language model.

### Comments round trip

- First export adds a blank dated column such as `Comments 2026-08-01`.
- Embed an immutable PO identifier and export-batch identifier in hidden workbook metadata.
- Import returned comments by identifier, not row position.
- Preview matched, new, unchanged, changed-history, and unmatched comments before applying.
- Store each accepted comment as an immutable record linked to its source file and export batch.
- The next export includes previous comments plus a new blank dated column.
- Add `#2` when multiple rounds occur on the same day.
- Default to the latest three rounds while allowing all history to be exported.

### Internal progress import

- Give internal and customer workbooks distinct template metadata.
- Preview every change before applying.
- Apply normal role, type, sequence, and quantity validation.
- Point errors to exact rows and columns.
- Save the imported source file and resulting audit events.

### Images

- Jeven may upload an image from web or mini program; image is optional.
- Later ERP import first matches immutable PO ID, then customer + PO number + customer style.
- Ambiguous matches require manual confirmation.

## 12. Notifications and Audit

Send notifications only for:

- newly unlocked work;
- shipping risk or overdue work;
- long-running upstream blockage;
- PO quantity/date/cancellation changes;
- pending correction, short-close, or overproduction approval.

Every material action creates an append-only audit event containing PO, batch, actor, role at the time, timestamp, source client, old value, new value, quantity delta, note, image, approval reason, and related file/version.

## 13. Technical Architecture

Use one backend for both clients:

- responsive administrator web application;
- native WeChat mini program;
- modular monolith API for phase one;
- PostgreSQL for transactional business data;
- object storage for source PO files, images, imports, and exports;
- background job queue for parsing, OCR, translation, Excel generation, and ZIP creation.

Backend modules:

- Authentication and RBAC
- PO and version management
- Workflow and quantity gate
- Import/export and comments
- Files and images
- Audit and notifications

The system extracts digital PDF text first and uses OCR only when direct extraction fails or a page is scanned.

## 14. Core Data Objects

- `PurchaseOrder`
- `PurchaseOrderVersion`
- `SourceFile`
- `PurchaseOrderDetail`
- `WorkflowTemplateVersion`
- `PurchaseOrderStage`
- `StageFieldDefinition`
- `ProgressEvent`
- `Assignment`
- `CustomerComment`
- `ImageAsset`
- `ImportBatch`
- `ExportBatch`
- `AuditEvent`
- `Notification`

Store immutable progress events for audit and maintain current-state snapshots for fast list queries.

## 15. Error Handling

- Preserve files that fail parsing and route them to manual completion.
- Keep partial batch-import success explicit; never silently drop a row.
- Reject stale concurrent quantity updates and return the latest processable quantity.
- Keep generated files linked to the exact data snapshot and template version.
- Show human-readable resolution guidance for duplicate, unmatched, and gate-validation errors.

## 16. Verification

- Parser fixtures for every supplied customer sample.
- Duplicate tests for same-content/different-name files.
- Version-diff tests for quantity, date, and text changes.
- Workflow invariant tests for partial release, multiple numeric fields, overproduction, short closure, and concurrency.
- Role and record-level permission tests.
- Internal progress and customer Comments workbook round-trip tests.
- Responsive and accessibility checks for web and mini-program layouts.
- End-to-end test from PO upload through customer progress re-export.

## 17. Delivery Phases

### Phase one

- Four customer parser families
- Verification, duplicate detection, versions, modification, and cancellation
- K batch generation and assignment rules
- V3 workflow and strict quantity gate
- Administrator web app and employee mini program
- Complete progress table
- Internal/customer progress import and export
- Comments round trip
- File, image, permission, audit, and notification foundations

### Phase two

- ERP image and data matching
- Size-level details
- Yarn calculation workbook
- Packing list
- Commercial invoice
- Customs invoice
- Additional customer templates and ERP APIs

## 18. Required Source Artifacts

Exact parser and V3-field implementation requires the referenced PDF and Excel examples. Until they are available, the UI prototype uses representative mock records and the parser implementation remains fixture-driven scaffolding.
