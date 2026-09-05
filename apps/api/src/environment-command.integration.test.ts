import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
} from "@po-flow/database";
import { writeEnvironmentIdentity } from "@po-flow/operations";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  adoptEnvironment,
  initializeEnvironment,
  verifyEnvironment,
} from "./cli/environment-command.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("environment commands", () => {
  let sharedConnection: DatabaseConnection;
  const temporaryRoots: string[] = [];

  beforeAll(async () => {
    sharedConnection = createDatabase(testDatabaseUrl as string, 2);
    await migrateDatabase(sharedConnection.db);
  });

  afterAll(async () => {
    await sharedConnection.close();
    await Promise.all(
      temporaryRoots.map((root) => rm(root, { force: true, recursive: true })),
    );
  });

  it("initializes only an empty database/storage pair and then verifies it", async () => {
    const databaseName = `po_flow_environment_${randomUUID().replaceAll("-", "")}`;
    const adminUrl = new URL(testDatabaseUrl as string);
    adminUrl.pathname = "/postgres";
    const targetUrl = new URL(testDatabaseUrl as string);
    targetUrl.pathname = `/${databaseName}`;
    const adminConnection = createDatabase(adminUrl.toString(), 1);
    await adminConnection.client.unsafe(`create database "${databaseName}"`);
    const targetConnection = createDatabase(targetUrl.toString(), 1);
    const storageRoot = await mkdtemp(
      path.join(tmpdir(), "po-flow-environment-init-"),
    );
    temporaryRoots.push(storageRoot);
    try {
      const initialized = await initializeEnvironment({
        database: targetConnection.db,
        environment: "local-test",
        operator: "integration-test",
        reason: "Create a disposable isolated environment for verification.",
        storageRoot,
      });
      expect(initialized).toMatchObject({
        environment: "local-test",
        schema: "0022_admin_wechat_usability",
        status: "initialized",
      });
      await expect(
        verifyEnvironment({
          database: targetConnection.db,
          environment: "local-test",
          storageRoot,
        }),
      ).resolves.toMatchObject({
        instanceId: initialized.instanceId,
        status: "verified",
      });
      await expect(
        initializeEnvironment({
          database: targetConnection.db,
          environment: "local-test",
          operator: "integration-test",
          reason: "A repeated initialization must be rejected without writes.",
          storageRoot,
        }),
      ).rejects.toThrow("completely empty database");

      await writeEnvironmentIdentity(storageRoot, {
        createdAt: "2026-08-09T08:00:00.000Z",
        environment: "local-test",
        instanceId: randomUUID(),
        version: 1,
      });
      await expect(
        verifyEnvironment({
          database: targetConnection.db,
          environment: "local-test",
          storageRoot,
        }),
      ).rejects.toThrow("does not match");
    } finally {
      await targetConnection.close();
      await adminConnection.client`
        select pg_terminate_backend(pid)
        from pg_stat_activity
        where datname = ${databaseName}
      `;
      await adminConnection.client.unsafe(`drop database "${databaseName}"`);
      await adminConnection.close();
    }
  }, 15_000);

  it("adopts an existing installation only after every storage reference exists", async () => {
    await sharedConnection.client.unsafe(
      'TRUNCATE TABLE "environment_instances", "source_files", "generated_files", "comment_import_batches", "style_images", "audit_events" CASCADE',
    );
    const storageRoot = await mkdtemp(
      path.join(tmpdir(), "po-flow-environment-adopt-"),
    );
    temporaryRoots.push(storageRoot);
    await sharedConnection.db.insert(schema.sourceFiles).values({
      mediaType: "application/pdf",
      originalName: "adopt.pdf",
      sha256: "a".repeat(64),
      sizeBytes: 5,
      storageKey: "source-files/adopt.pdf",
      storedName: "adopt.pdf",
    });
    const input = {
      database: sharedConnection.db,
      environment: "local-test",
      operator: "integration-test",
      reason: "Adopt a verified existing installation with durable storage.",
      storageRoot,
    };
    await expect(adoptEnvironment(input)).rejects.toThrow(
      "database-referenced storage file is missing",
    );
    await mkdir(path.join(storageRoot, "source-files"), {
      mode: 0o750,
      recursive: true,
    });
    await writeFile(path.join(storageRoot, "source-files/adopt.pdf"), "test");

    const adopted = await adoptEnvironment(input);
    expect(adopted).toMatchObject({ status: "adopted" });
    await expect(verifyEnvironment(input)).resolves.toMatchObject({
      instanceId: adopted.instanceId,
      status: "verified",
    });
    const audit = await sharedConnection.db.select().from(schema.auditEvents);
    expect(audit).toEqual([
      expect.objectContaining({
        action: "system.environment_adopted",
        entityId: adopted.instanceId,
        sourceClient: "ops",
      }),
    ]);
    await expect(adoptEnvironment(input)).rejects.toThrow(
      "Database environment identity already exists",
    );
  });
});
