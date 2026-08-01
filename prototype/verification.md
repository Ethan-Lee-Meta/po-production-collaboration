# Prototype Verification

**Date:** 2026-08-01

## Automated checks

- `node --check prototype/app.js`: passed.
- `node --check prototype/data.js`: passed.
- `node --test prototype/domain.test.js`: 5 tests passed.
- `git diff --check`: passed.
- Static server requests for `index.html`, `app.js`, `data.js`, `domain.js`, and `styles.css`: passed.

The domain tests cover partial quantity updates, exact completion, upstream-limit rejection, invalid quantities, and minimum release across multiple required numeric fields.

## Browser checks

- Administrator Today page inspected at 1280x720.
- All Progress compact mode inspected at 1280x720.
- Complete mode expanded to the expected 2180px table width while page-level width remained 1280px; horizontal overflow stays inside the table frame.
- Employee mode inspected in a 390px phone shell.
- Employee account `王敏 / 后整` shows only two unlocked back-finishing tasks.
- K1087 detail shows upstream release 700, completed 300, and remaining processable quantity 400.
- Entering an addition of 401 displays `超过上游可用数量，最多还可新增 400 件。`.
- Entering 200 and submitting changes K1087 from `300 / 700` to `500 / 700`.
- Browser console checks returned no warnings or errors on either inspected tab.

## Prototype boundaries

- PO parsing, OCR, translation, persistence, login, workbook generation, file download, notifications, and WeChat APIs are represented by interaction states only.
- Exact V3 role/status columns require the real `订单生产进度表V3.xlsx`.
- Customer parser verification requires the referenced PDF and Excel source files.
- The employee interface is a web-rendered WeChat-size prototype, not a compiled mini-program package.
