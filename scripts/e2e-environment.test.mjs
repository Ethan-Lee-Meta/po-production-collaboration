import assert from "node:assert/strict";
import test from "node:test";

import {
  createE2eBackupCatalog,
  validateE2eDatabaseUrl,
} from "./e2e-environment.mjs";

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

test("creates a current matching sanitized backup catalog for browser tests", () => {
  const now = new Date("2026-08-10T04:05:06.000Z");
  const catalog = createE2eBackupCatalog(
    "10000000-0000-4000-8000-000000000001",
    now,
  );
  assert.equal(catalog.environment, "e2e");
  assert.equal(catalog.latestBackup.backupId, "20260810T040506Z-e2e00001");
  assert.equal(
    catalog.latestRehearsal.backupId,
    catalog.latestBackup.backupId,
  );
  assert.ok(Date.parse(catalog.latestRehearsal.expiresAt) > now.getTime());
  assert.equal("archivePath" in catalog.latestBackup, false);
});
