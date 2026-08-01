# PO Production Management Prototype Implementation Plan

**Goal:** Deliver a responsive, clickable prototype that demonstrates the approved administrator web and employee mini-program workflows with representative PO data.

**Source design:** `docs/plans/2026-08-01-po-production-management-design.md`

**Architecture:** A dependency-free static web prototype with hash-based screen navigation, shared mock domain data, deterministic interaction state, and desktop/mobile presentation modes.

**Technology:** Semantic HTML, CSS, browser JavaScript, SVG icons, Python static server, and shell-based smoke checks.

**Assumptions:** This iteration validates information architecture and interactions. PDF/Excel parsing, authentication, persistent storage, real workbook generation, and WeChat APIs are represented by realistic UI states until source files and production infrastructure are supplied.

## Task 1: Scaffold the static prototype

**Depends on:** None

**Files:**
- Create: `prototype/index.html`
- Create: `prototype/styles.css`
- Create: `prototype/data.js`
- Create: `prototype/app.js`

**Steps:**
1. Create semantic application shells for administrator and mini-program views.
2. Add representative PO, workflow, comment, import, and activity fixtures.
3. Add hash navigation and state initialization.
4. Run `python3 -m http.server 4173 --directory prototype`; expect the prototype to load at `http://127.0.0.1:4173`.
5. Run `curl -I http://127.0.0.1:4173`; expect HTTP 200.
6. Commit with `feat: scaffold PO operations prototype`.

**Acceptance:** The prototype loads without package installation or console-blocking errors and can switch between administrator and mini-program shells.

## Task 2: Build the shared visual system and responsive shell

**Depends on:** Task 1

**Files:**
- Modify: `prototype/index.html`
- Modify: `prototype/styles.css`
- Modify: `prototype/app.js`

**Steps:**
1. Define the production-ledger color, typography, spacing, border, status, and elevation tokens.
2. Implement desktop navigation, top search, global import action, and compact content header.
3. Implement a mobile device frame and bottom navigation for the mini-program mode.
4. Add visible focus styles, reduced-motion behavior, and labels that do not rely on color alone.
5. Check desktop at 1440x900 and mobile at 390x844.
6. Commit with `feat: add responsive PO operations shell`.

**Acceptance:** Navigation remains readable without horizontal page overflow, and all interactive controls are keyboard reachable.

## Task 3: Implement the exception-driven Today page

**Depends on:** Task 2

**Files:**
- Modify: `prototype/index.html`
- Modify: `prototype/styles.css`
- Modify: `prototype/app.js`

**Steps:**
1. Render action counts for verification, blocked flow, delivery risk, and changes.
2. Render a priority queue with direct actions and concise reasons.
3. Render recent activity as an audit-ledger feed.
4. Make action filters update the visible priority queue.
5. Verify that every emphasized item opens a relevant detail or action state.
6. Commit with `feat: add action-first administrator home`.

**Acceptance:** A first-time user can identify the highest-priority PO and open its next action from the first screen.

## Task 4: Implement PO management, import review, and PO detail

**Depends on:** Task 2

**Files:**
- Modify: `prototype/index.html`
- Modify: `prototype/styles.css`
- Modify: `prototype/app.js`

**Steps:**
1. Build the PO list with global search, customer/status filters, and clear state labels.
2. Add an import dialog that demonstrates recognized, review-needed, duplicate, changed-version, and failed-file states.
3. Add a side-by-side field verification state with highlighted exceptions.
4. Build PO detail with production flow, PO data, file versions, and activity tabs.
5. Add shipping-date change and cancellation confirmation states with mandatory reasons.
6. Commit with `feat: add PO import and lifecycle prototype`.

**Acceptance:** The user can follow a mock file from import result to verification and then inspect the resulting PO and its version history.

## Task 5: Implement the All Progress workspace

**Depends on:** Tasks 2 and 4

**Files:**
- Modify: `prototype/index.html`
- Modify: `prototype/styles.css`
- Modify: `prototype/app.js`

**Steps:**
1. Build a sticky, horizontally scrollable progress table with frozen PO identity columns.
2. Add compact and complete role-column modes.
3. Add customer, status, role, owner, date, and exception filters.
4. Add role-grouped status cells showing cumulative, upper limit, state, and latest update.
5. Open a progress-history drawer when a cell is selected.
6. Add selection-triggered bulk controls.
7. Commit with `feat: add complete progress workspace`.

**Acceptance:** The table can display every PO and role, while compact mode remains readable at a glance and complete mode exposes all mock V3 fields.

## Task 6: Implement export and Comments round-trip states

**Depends on:** Task 5

**Files:**
- Modify: `prototype/index.html`
- Modify: `prototype/styles.css`
- Modify: `prototype/app.js`

**Steps:**
1. Build an export drawer for customer progress, internal progress, and source-file ZIP types.
2. Show data scope, image inclusion, and comment-history controls.
3. Render an export preview with deterministic current-progress descriptions.
4. Demonstrate previous dated Comments columns plus a new blank dated column.
5. Demonstrate returned-comment import results for matched, new, unchanged, changed-history, and unmatched rows.
6. Commit with `feat: prototype progress export and comments loop`.

**Acceptance:** A user can understand how a first export, customer return, and second export preserve comment history without explanation outside the interface.

## Task 7: Implement the employee mini-program workflow

**Depends on:** Tasks 2 and 5

**Files:**
- Modify: `prototype/index.html`
- Modify: `prototype/styles.css`
- Modify: `prototype/app.js`

**Steps:**
1. Render only unlocked assigned tasks on the default screen.
2. Build task detail with PO context, stage fields, available quantity, and update history.
3. Add `completed this time` input and live cumulative preview.
4. Enforce the mock upstream upper limit and show an inline resolution message.
5. Demonstrate partial completion, normal completion, overproduction confirmation, correction request, and note/image controls.
6. Add Jeven-only all-PO, exception, and export entry points.
7. Commit with `feat: add employee progress update prototype`.

**Acceptance:** The employee can update a partial quantity in one primary flow and cannot submit a downstream cumulative quantity beyond its upstream release.

## Task 8: Verify interaction quality and responsive behavior

**Depends on:** Tasks 3 through 7

**Files:**
- Modify: `prototype/index.html`
- Modify: `prototype/styles.css`
- Modify: `prototype/app.js`
- Create: `prototype/verification.md`

**Steps:**
1. Run the static server and check all administrator routes.
2. Check mini-program routes at 390x844 and 430x932.
3. Verify keyboard navigation, focus containment in dialogs/drawers, Escape close, and visible labels.
4. Verify no missing assets, JavaScript errors, or broken hash routes.
5. Record checks and known prototype-only limitations in `prototype/verification.md`.
6. Commit with `test: verify PO operations prototype`.

**Acceptance:** Primary flows work at desktop and mobile sizes, all overlays can be closed, and limitations are explicitly documented.

## Verification Matrix

| Requirement | Task | Check | Evidence |
|---|---:|---|---|
| Exception-driven administrator home | 3 | Manual first-screen action check | Priority queue and action filters |
| PO import and verification | 4 | Mock import journey | Duplicate, version, and exception states |
| PO modification and cancellation | 4 | Form validation check | Mandatory reasons and history entries |
| Complete progress display | 5 | Compact/complete toggle | Role-grouped table and detail drawer |
| Strict quantity gate | 7 | Enter quantity above upstream limit | Submission blocked with current limit |
| Partial and overproduction states | 7 | Quantity preview scenarios | Cumulative and confirmation states |
| Customer export and Comments history | 6 | Two-round export walkthrough | Dated historical and blank columns |
| Role-specific mini-program | 7 | Employee/Jeven mode switch | Different navigation and actions |
| Responsive and accessible interaction | 8 | Desktop/mobile/keyboard checks | `prototype/verification.md` |
| End-to-end primary journey | 8 | Import -> verify -> progress -> export | Recorded manual walkthrough |

## Production Follow-up

After prototype approval, create a separate production implementation plan covering the API, PostgreSQL schema, object storage, background jobs, customer parser fixtures, authentication, WeChat integration, workbook generation, migrations, automated tests, deployment, backup, and observability.
