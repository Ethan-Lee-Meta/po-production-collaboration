import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  customers,
  documentTemplates,
  generationBatches,
  sourceFiles,
  users,
} from "../schema/index.js";
import { RecordListPaginationRepository } from "./record-list-pagination-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const ids = {
  import1: "00000000-0000-4000-8000-000000000101",
  import2: "00000000-0000-4000-8000-000000000102",
  import3: "00000000-0000-4000-8000-000000000103",
  import4: "00000000-0000-4000-8000-000000000104",
  document1: "00000000-0000-4000-8000-000000000201",
  document2: "00000000-0000-4000-8000-000000000202",
  document3: "00000000-0000-4000-8000-000000000203",
} as const;

describeWithDatabase("RecordListPaginationRepository", () => {
  let connection: DatabaseConnection;
  let repository: RecordListPaginationRepository;
  let customerAId: string;
  let customerBId: string;
  let templateId: string;
  let userId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new RecordListPaginationRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers", "document_templates" CASCADE',
    );

    const [user] = await connection.db
      .insert(users)
      .values({
        username: "pagination-admin",
        displayName: "分页测试管理员",
        passwordHash: "test-only",
      })
      .returning({ id: users.id });
    if (!user) throw new Error("Expected pagination test user");
    userId = user.id;

    const insertedCustomers = await connection.db
      .insert(customers)
      .values([
        { code: "WALLIS", name: "Wallis" },
        { code: "NEXT", name: "Next" },
      ])
      .returning({ code: customers.code, id: customers.id });
    const customerA = insertedCustomers.find(({ code }) => code === "WALLIS");
    const customerB = insertedCustomers.find(({ code }) => code === "NEXT");
    if (!customerA || !customerB) {
      throw new Error("Expected pagination test customers");
    }
    customerAId = customerA.id;
    customerBId = customerB.id;

    const [template] = await connection.db
      .insert(documentTemplates)
      .values({
        key: "internal-progress-v1",
        version: 1,
        title: "内部进度表",
        category: "progress",
        availability: "available",
        rules: {},
        active: true,
      })
      .returning({ id: documentTemplates.id });
    if (!template) throw new Error("Expected pagination test template");
    templateId = template.id;
  });

  afterAll(async () => {
    await connection.close();
  });

  it("paginates filtered import records without duplicates and reports the exact total", async () => {
    const recent = new Date("2026-08-05T12:00:00.000Z");
    const older = new Date("2026-08-04T12:00:00.000Z");
    await connection.db.insert(sourceFiles).values([
      {
        id: ids.import1,
        customerId: customerBId,
        sha256: "a".repeat(64),
        originalName: "next.pdf",
        storedName: "next.pdf",
        storageKey: "source/next.pdf",
        mediaType: "application/pdf",
        sizeBytes: 100,
        state: "accepted",
        uploadedBy: userId,
        createdAt: recent,
        updatedAt: recent,
      },
      {
        id: ids.import2,
        customerId: customerAId,
        sha256: "b".repeat(64),
        originalName: "wallis-old.pdf",
        storedName: "wallis-old.pdf",
        storageKey: "source/wallis-old.pdf",
        mediaType: "application/pdf",
        sizeBytes: 101,
        state: "accepted",
        uploadedBy: userId,
        createdAt: older,
        updatedAt: older,
      },
      {
        id: ids.import3,
        customerId: customerAId,
        sha256: "c".repeat(64),
        originalName: "wallis-2.pdf",
        storedName: "wallis-2.pdf",
        storageKey: "source/wallis-2.pdf",
        mediaType: "application/pdf",
        sizeBytes: 102,
        state: "accepted",
        uploadedBy: userId,
        createdAt: recent,
        updatedAt: recent,
      },
      {
        id: ids.import4,
        customerId: customerAId,
        sha256: "d".repeat(64),
        originalName: "wallis-1.pdf",
        storedName: "wallis-1.pdf",
        storageKey: "source/wallis-1.pdf",
        mediaType: "application/pdf",
        sizeBytes: 103,
        state: "accepted",
        uploadedBy: userId,
        createdAt: recent,
        updatedAt: recent,
      },
    ]);

    const first = await repository.listImports({
      customerId: customerAId,
      state: "accepted",
      limit: 2,
    });
    expect(first.total).toBe(3);
    expect(first.items.map(({ id }) => id)).toEqual([
      ids.import4,
      ids.import3,
    ]);
    expect(first.nextCursor).not.toBeNull();

    const second = await repository.listImports({
      customerId: customerAId,
      state: "accepted",
      cursor: first.nextCursor ?? undefined,
      limit: 2,
    });
    expect(second.total).toBe(3);
    expect(second.items.map(({ id }) => id)).toEqual([ids.import2]);
    expect(second.nextCursor).toBeNull();
    expect(
      new Set([...first.items, ...second.items].map(({ id }) => id)).size,
    ).toBe(3);
  });

  it("paginates generated document records by created time and id", async () => {
    const recent = new Date("2026-08-05T13:00:00.000Z");
    const older = new Date("2026-08-03T13:00:00.000Z");
    await connection.db.insert(generationBatches).values([
      {
        id: ids.document1,
        templateId,
        customerId: customerAId,
        customerScope: [customerAId],
        filterSnapshot: { filters: {} },
        validationResult: { valid: true },
        dataCutoffAt: older,
        state: "completed",
        requestedBy: userId,
        createdAt: older,
        completedAt: older,
      },
      {
        id: ids.document2,
        templateId,
        customerId: customerAId,
        customerScope: [customerAId],
        filterSnapshot: { filters: {} },
        validationResult: { valid: true },
        dataCutoffAt: recent,
        state: "completed",
        requestedBy: userId,
        createdAt: recent,
        completedAt: recent,
      },
      {
        id: ids.document3,
        templateId,
        customerId: customerBId,
        customerScope: [customerBId],
        filterSnapshot: { filters: {} },
        validationResult: { valid: true },
        dataCutoffAt: recent,
        state: "completed",
        requestedBy: userId,
        createdAt: recent,
        completedAt: recent,
      },
    ]);

    const first = await repository.listDocuments({ limit: 2 });
    expect(first.total).toBe(3);
    expect(first.items.map(({ id }) => id)).toEqual([
      ids.document3,
      ids.document2,
    ]);
    expect(first.nextCursor).not.toBeNull();

    const second = await repository.listDocuments({
      cursor: first.nextCursor ?? undefined,
      limit: 2,
    });
    expect(second.total).toBe(3);
    expect(second.items.map(({ id }) => id)).toEqual([ids.document1]);
    expect(second.nextCursor).toBeNull();
  });
});
