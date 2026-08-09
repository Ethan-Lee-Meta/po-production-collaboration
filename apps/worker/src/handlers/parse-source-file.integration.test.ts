import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import {
  type ClaimedJob,
  CustomerMasterDataRepository,
  createDatabase,
  type DatabaseConnection,
  ImportRepository,
  JobRepository,
  migrateDatabase,
  schema,
  seedCustomers,
  TranslationRepository,
} from "@po-flow/database";
import { LocalFileStorage } from "@po-flow/file-storage";
import {
  ManualReviewParser,
  ParserRegistry,
  type PurchaseOrderParser,
} from "@po-flow/po-parsers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  DurableWorker,
  type JobExecutionContext,
  type WorkerLogger,
} from "../queue/worker.js";
import { ParseSourceFileHandler } from "./parse-source-file.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("parse-source-file worker journey", () => {
  let connection: DatabaseConnection;
  let storage: LocalFileStorage;
  let storageRoot: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-worker-"));
    storage = new LocalFileStorage(storageRoot);
    await storage.initialize();
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers", "audit_events", "source_files", "jobs", "translation_entries", "missing_translations" CASCADE',
    );
    await seedCustomers(connection.db);
  });

  afterAll(async () => {
    await connection.close();
    await rm(storageRoot, { recursive: true, force: true });
  });

  it("moves an unknown uploaded PO into manual review", async () => {
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "worker-test-admin",
        displayName: "Worker Test",
        passwordHash: "not-used-by-this-test",
      })
      .returning({ id: schema.users.id });
    if (!user) {
      throw new Error("Expected a user");
    }
    const stored = await storage.storeSourceFile({
      stream: Readable.from(Buffer.from("%PDF-1.7\nUnknown customer")),
      originalName: "unknown.pdf",
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
    });
    const imports = new ImportRepository(connection.db);
    const queued = await imports.queue(
      {
        sha256: stored.sha256,
        originalName: stored.originalName,
        storedName: stored.storedName,
        storageKey: stored.storageKey,
        mediaType: stored.mediaType,
        sizeBytes: stored.sizeBytes,
      },
      { id: user.id, requestId: "worker-test", sourceClient: "web" },
    );
    const logger: WorkerLogger = {
      info: () => undefined,
      error: () => undefined,
    };
    const worker = new DurableWorker({
      handlers: new Map([
        [
          "parse_source_file",
          new ParseSourceFileHandler(
            imports,
            storage,
            new ParserRegistry([], new ManualReviewParser()),
            new TranslationRepository(connection.db),
            new CustomerMasterDataRepository(connection.db),
          ),
        ],
      ]),
      leaseSeconds: 30,
      logger,
      pollMilliseconds: 100,
      queue: new JobRepository(connection.db),
      workerId: "worker-test",
    });

    await expect(worker.runOnce()).resolves.toBe(true);
    await expect(imports.findById(queued.sourceFile.id)).resolves.toMatchObject(
      {
        id: queued.sourceFile.id,
        parserKey: "manual_review",
        parserVersion: "1.0.0",
        state: "review",
        metadata: {
          issues: [{ code: "MANUAL_REVIEW_REQUIRED", severity: "review" }],
        },
      },
    );
    const completed = (await connection.db.select().from(schema.jobs)).find(
      ({ id }) => id === queued.jobId,
    );
    expect(completed).toMatchObject({
      state: "completed",
      result: { sourceFileId: queued.sourceFile.id, state: "review" },
    });
  });

  it("assigns the customer and translates the parser draft", async () => {
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "worker-customer-test-admin",
        displayName: "Worker Customer Test",
        passwordHash: "not-used-by-this-test",
      })
      .returning({ id: schema.users.id });
    if (!user) {
      throw new Error("Expected a user");
    }
    const stored = await storage.storeSourceFile({
      stream: Readable.from(Buffer.from("%PDF-1.7\nWallis customer")),
      originalName: "wallis.pdf",
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
    });
    const imports = new ImportRepository(connection.db);
    const translations = new TranslationRepository(connection.db);
    await translations.save({
      active: true,
      confidence: "confirmed",
      customerCode: null,
      kind: "color",
      notes: null,
      sourceText: "Black",
      targetText: "黑色",
    });
    await translations.save({
      active: true,
      confidence: "confirmed",
      customerCode: null,
      kind: "style",
      notes: null,
      sourceText: "Longline Seam Cardigan",
      targetText: "长款拼缝针织开衫",
    });
    await translations.save({
      active: true,
      confidence: "confirmed",
      customerCode: "WALLIS",
      kind: "style",
      notes: "客户专属",
      sourceText: "Longline Seam Cardigan",
      targetText: "Wallis 长款拼缝针织开衫",
    });
    const queued = await imports.queue(
      {
        sha256: stored.sha256,
        originalName: stored.originalName,
        storedName: stored.storedName,
        storageKey: stored.storageKey,
        mediaType: stored.mediaType,
        sizeBytes: stored.sizeBytes,
      },
      { id: user.id, requestId: "worker-customer-test", sourceClient: "web" },
    );
    const wallisParser: PurchaseOrderParser = {
      key: "wallis-test",
      version: "1.0.0",
      detect: async () => ({
        confidence: 1,
        customerCode: "WALLIS",
        reasons: ["test fixture"],
      }),
      extract: async () => [
        {
          confidence: 0.99,
          groupKey: "master:page-1",
          key: "customerCode",
          normalizedValue: "WALLIS",
          originalValue: "Wallis",
          provenance: { page: 1, sourceText: "Customer: Wallis" },
        },
        {
          confidence: 0.96,
          groupKey: "master:page-1",
          key: "billToLegalName",
          originalValue: "Wallis Retail Limited",
          provenance: {
            page: 1,
            sourceText: "Bill To: Wallis Retail Limited",
          },
        },
        {
          confidence: 0.96,
          groupKey: "master:page-1",
          key: "billToAddress",
          originalValue: "10 Example Street, London",
          provenance: {
            page: 1,
            sourceText: "Bill To Address: 10 Example Street, London",
          },
        },
        {
          confidence: 0.96,
          groupKey: "master:page-1",
          key: "billToCountryCode",
          normalizedValue: "GB",
          originalValue: "GB",
          provenance: { page: 1, sourceText: "Bill To Country: GB" },
        },
      ],
      normalize: async () => [
        {
          colorOriginal: "Black",
          customerCode: "WALLIS",
          descriptionOriginal: "Longline Seam Cardigan",
          extraData: {},
        },
      ],
      validate: () => [],
    };
    const parseHandler = new ParseSourceFileHandler(
      imports,
      storage,
      new ParserRegistry([wallisParser], new ManualReviewParser()),
      translations,
      new CustomerMasterDataRepository(connection.db),
    );
    const worker = new DurableWorker({
      handlers: new Map([["parse_source_file", parseHandler]]),
      leaseSeconds: 30,
      logger: { info: () => undefined, error: () => undefined },
      pollMilliseconds: 100,
      queue: new JobRepository(connection.db),
      workerId: "worker-customer-test",
    });

    await expect(worker.runOnce()).resolves.toBe(true);
    await expect(imports.findById(queued.sourceFile.id)).resolves.toMatchObject(
      {
        customerCode: "WALLIS",
        customerId: expect.any(String),
        customerName: "Wallis",
        parserKey: "wallis-test",
        state: "review",
        metadata: {
          drafts: [
            expect.objectContaining({
              colorZh: "黑色",
              descriptionZh: "Wallis 长款拼缝针织开衫",
            }),
          ],
        },
      },
    );
    const firstCandidates = await connection.db
      .select()
      .from(schema.customerProfileCandidates);
    expect(firstCandidates).toHaveLength(1);
    expect(firstCandidates[0]).toMatchObject({
      customerCode: "WALLIS",
      customerId: expect.any(String),
      proposedData: {
        address: "10 Example Street, London",
        countryCode: "GB",
        legalName: "Wallis Retail Limited",
      },
      role: "customer",
      sourceFileId: queued.sourceFile.id,
      status: "pending",
    });
    expect(await connection.db.select().from(schema.tradeProfiles)).toEqual([]);

    const executionToken = "80000000-0000-4000-8000-000000000099";
    await connection.db.update(schema.jobs).set({
      executionToken,
      heartbeatAt: new Date(),
      leaseExpiresAt: new Date(Date.now() + 60_000),
      lockedAt: new Date(),
      lockedBy: "test-worker",
      state: "processing",
    });
    const context: JobExecutionContext = {
      fence: {
        executionToken,
        jobId: queued.jobId,
        workerId: "test-worker",
      },
      signal: new AbortController().signal,
      throwIfCancelled() {
        this.signal.throwIfAborted();
      },
    };
    await parseHandler.execute(
      {
        executionToken,
        id: queued.jobId,
        lockedBy: "test-worker",
        payload: { sourceFileId: queued.sourceFile.id },
      } as unknown as ClaimedJob,
      context,
    );
    expect(
      await connection.db.select().from(schema.customerProfileCandidates),
    ).toHaveLength(1);
  });

  it("resolves exact code, name, or alias only when they identify one customer", async () => {
    const imports = new ImportRepository(connection.db);

    await expect(
      imports.resolveCustomerReferences(["  wallis  "]),
    ).resolves.toMatchObject({ code: "WALLIS" });
    await expect(
      imports.resolveCustomerReferences(["Wallis", "NEXT UK"]),
    ).resolves.toBeNull();
    await expect(
      imports.resolveCustomerReferences(["Unknown Retailer"]),
    ).resolves.toBeNull();
  });
});
