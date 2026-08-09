import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { writeBackupCatalog } from "@po-flow/operations";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import type { AuthGuards } from "../auth/guards.js";
import {
  ApplicationError,
  registerErrorHandlers,
} from "../plugins/error-handler.js";
import {
  backupStatusRoutes,
  readSanitizedBackupStatus,
} from "./backup-status.js";

const instanceId = "10000000-0000-4000-8000-000000000001";
const backupId = "20260809T120100Z-deadbeef";

async function controlRoot() {
  return mkdtemp(path.join(tmpdir(), "po-flow-backup-status-"));
}

function catalog() {
  return {
    environment: "production",
    lastGate: {
      completedAt: "2026-08-09T12:10:00.000Z",
      operation: "restore-rehearsal" as const,
      operationId: "20000000-0000-4000-8000-000000000001",
      status: "succeeded" as const,
    },
    latestBackup: {
      archivedFileCount: 12,
      backupId,
      consistent: true,
      createdAt: "2026-08-09T12:01:00.000Z",
      durableAuditCount: 53,
      instanceId,
      publicTableCount: 24,
      referencedFileCount: 11,
      release: "8011fc9772e23bd03b5df533735de61efed80d29",
      schemaHead: "0020_production_operations",
      userCount: 8,
      verifiedAt: "2026-08-09T12:04:00.000Z",
    },
    latestRehearsal: {
      backupId,
      completedAt: "2026-08-09T12:09:00.000Z",
      expiresAt: "2026-08-16T12:09:00.000Z",
      reportHash: "a".repeat(64),
      status: "passed" as const,
    },
    maintenance: { active: false, operationId: null, startedAt: null },
    updatedAt: "2026-08-09T12:10:00.000Z",
    version: 1 as const,
  };
}

describe("sanitized backup status", () => {
  it("requires authenticated administrator access", async () => {
    const root = await controlRoot();
    const app = Fastify({ logger: false });
    registerErrorHandlers(app);
    const guards = {
      authenticate: async () => {
        throw new ApplicationError({
          code: "UNAUTHORIZED",
          message: "Authentication is required.",
          statusCode: 401,
        });
      },
      requireCsrf: async () => undefined,
      requirePermission: () => async () => undefined,
    } as AuthGuards;
    await app.register(backupStatusRoutes, {
      prefix: "/api/v1/admin/backup-status",
      backupMaxAgeHours: 36,
      controlRoot: root,
      environment: "production",
      guards,
      instanceId,
    });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/admin/backup-status",
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: "UNAUTHORIZED" });
    await app.close();
  });

  it("reports a fresh matching backup and rehearsal as ready", async () => {
    const root = await controlRoot();
    await writeBackupCatalog(root, catalog());

    const result = await readSanitizedBackupStatus(
      {
        backupMaxAgeHours: 36,
        controlRoot: root,
        environment: "production",
        instanceId,
      },
      new Date("2026-08-09T13:00:00.000Z"),
    );

    expect(result.status).toBe("ready");
    expect(result.issues).toEqual([]);
    expect(result.latestRehearsal?.current).toBe(true);
    expect(JSON.stringify(result)).not.toContain(root);
    expect(result).not.toHaveProperty("archivePath");
  });

  it("blocks stale receipts, incomplete files, and malformed catalogs", async () => {
    const staleRoot = await controlRoot();
    await writeBackupCatalog(staleRoot, {
      ...catalog(),
      latestBackup: {
        ...catalog().latestBackup,
        archivedFileCount: 2,
      },
    });
    const stale = await readSanitizedBackupStatus(
      {
        backupMaxAgeHours: 36,
        controlRoot: staleRoot,
        environment: "production",
        instanceId,
      },
      new Date("2026-08-20T13:00:00.000Z"),
    );
    expect(stale.status).toBe("blocked");
    expect(stale.issues.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "backup_files_incomplete",
        "backup_stale",
        "rehearsal_stale",
      ]),
    );

    const invalidRoot = await controlRoot();
    await writeFile(path.join(invalidRoot, "backup-catalog.json"), "{}", {
      mode: 0o640,
    });
    const invalid = await readSanitizedBackupStatus({
      backupMaxAgeHours: 36,
      controlRoot: invalidRoot,
      environment: "production",
      instanceId,
    });
    expect(invalid.status).toBe("blocked");
    expect(invalid.issues).toEqual([
      expect.objectContaining({ code: "catalog_invalid" }),
    ]);
  });

  it("returns unavailable instead of exposing filesystem errors", async () => {
    const root = await controlRoot();
    const result = await readSanitizedBackupStatus({
      backupMaxAgeHours: 36,
      controlRoot: root,
      environment: "production",
      instanceId,
    });
    expect(result.status).toBe("unavailable");
    expect(JSON.stringify(result)).not.toContain(root);
  });
});
