# Prototype Verification

**Date:** 2026-08-01

## Automated checks

- `node --check prototype/app.js`: passed.
- `node --check prototype/data.js`: passed.
- `node --check prototype/domain.js`: passed.
- `node --test prototype/domain.test.js`: 11 tests passed.
- `git diff --check`: passed.
- Static server requests for `index.html`, `app.js`, `data.js`, `domain.js`, and `styles.css`: passed.

The domain tests cover quantity release rules, combined customer/date/state filters, inclusive date boundaries, incomplete sub-status filtering, single-customer document rules, mixed-customer internal workbooks, complete progress rows, and status event rows.

## Browser checks

- Administrator Today page inspected at 1280x720.
- All Progress compact and complete modes inspected at 1280x720.
- Complete mode exposes all 20 configured sub-statuses under grouped role headers. Customer code/name and PO identity remain in frozen columns while horizontal overflow stays inside the table frame.
- A sub-status cell opens its current value, operator, timestamp, note, and history without reducing the data to a stage summary.
- File Generation displays customer, date type/range, PO state, current stage, sub-status completion, owner, and keyword filters directly on the page.
- Selecting `Wallis` reduced the current internal-progress result from 5 POs to 1 PO while preserving the existing selection basket.
- Selecting a customer progress template with Wallis and NEXT UK together displayed the blocking message `该文件只能包含同一客户的 PO，请按客户分别生成。` and disabled preview.
- Internal progress preview exposes `完整进度` and `更新明细` sheets. The first includes all 20 sub-status columns; the second includes customer, PO, role, field, old/new values, operator, time, and note.
- Invoice, packing list, customs invoice, yarn calculation, and source PO templates have visible entries and explicit available/reserved states.
- Employee mode inspected in a 390px phone shell.
- Employee account `王敏 / 后整` shows only two unlocked back-finishing tasks.
- K1087 detail shows all four back-finishing sub-statuses using quantity, completion, date, and image controls.
- Entering an addition of 401 displays `超过上游可用数量，最多还可新增 400 件。`.
- Entering 100 with a note changes K1087 from `300 / 700` to `400 / 700`; returning to the web complete view shows `400 件 · 王敏 · 刚刚`.

## Prototype boundaries

- PO parsing, OCR, translation, persistence, login, workbook generation, file download, notifications, and WeChat APIs are represented by interaction states only.
- Exact V3 role/status columns require the real `订单生产进度表V3.xlsx`.
- The 20 configured sub-statuses prove the dynamic model and complete export path; they are example definitions until the real V3 workbook is mapped.
- Customer parser verification requires the referenced PDF and Excel source files.
- The employee interface is a web-rendered WeChat-size prototype, not a compiled mini-program package.
