import assert from "node:assert/strict";
import test from "node:test";

import { validateE2eDatabaseUrl } from "./e2e-environment.mjs";

test("requires an explicit isolated E2E database", () => {
  assert.throws(() => validateE2eDatabaseUrl(), /required/);
  assert.throws(
    () => validateE2eDatabaseUrl("postgresql://user:pass@localhost/po_flow"),
    /isolated e2e segment/,
  );
  assert.equal(
    validateE2eDatabaseUrl(
      "postgresql://user:pass@localhost/po_flow_e2e_test",
    ),
    "postgresql://user:pass@localhost/po_flow_e2e_test",
  );
});
