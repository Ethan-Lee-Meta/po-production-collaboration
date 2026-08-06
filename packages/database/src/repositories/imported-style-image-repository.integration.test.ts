import type { ImportReviewDraft } from "@po-flow/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  auditEvents,
  customers,
  purchaseOrders,
  purchaseOrderStageTasks,
  sourceFiles,
  statusValues,
  styleImages,
  users,
} from "../schema/index.js";
import { seedWorkflowV3 } from "../seeds/workflow-v3.js";
import {
  ImportedStyleImageRepository,
  type ImportedStyleImageApplyResult,
  ImportStyleImageCandidateDuplicateError,
  ImportStyleImageCandidateRequiredError,
  ImportStyleImageDecisionMismatchError,
  ImportStyleImageDecisionRequiredError,
} from "./imported-style-image-repository.js";
import {
  importedStyleImageFromExtraData,
  trustedImportExtraData,
} from "./imported-style-image.js";
import { StyleImageRepository } from "./style-image-repository.js";
import { WorkflowRepository } from "./workflow-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const importedCandidate = {
  candidateKey: "xlsx:auto-image-1",
  draftKey: "PO-IMAGE-1",
  eligibleDraftKeys: ["PO-IMAGE-1"],
  mediaType: "image/png" as const,
  originalName: "original-style.png",
  provenance: { page: 1 },
  sha256: "1".repeat(64),
  sizeBytes: 1_024,
  storageKey: "style-images/imported/original-style.png",
};

const reviewedDraft: ImportReviewDraft = {
  draftKey: "PO-IMAGE-1",
  customerCode: "WALLIS",
  poNumber: "PO-IMAGE-1",
  customerStyle: "STYLE-IMAGE-1",
  descriptionOriginal: "Longline cardigan",
  descriptionZh: "长款开衫",
  colorOriginal: "navy",
  colorZh: "藏青色",
  destinationCountry: "GB",
  freightMethodOriginal: "Sea",
  freightMethodZh: "海运",
  currency: "USD",
  unitPrice: 10,
  orderedQuantity: 100,
  orderDate: "2026-08-01",
  exFactoryDate: "2026-09-01",
  styleImageCandidateKey: importedCandidate.candidateKey,
  styleImageDecision: "accept",
  extraData: {
    styleImageImport: {
      storageKey: "attacker/forged.png",
      sha256: "f".repeat(64),
    },
  },
};

function withoutCandidate(draft: ImportReviewDraft): ImportReviewDraft {
  const { styleImageCandidateKey: _candidateKey, ...rest } = draft;
  return rest;
}

function secondDraft(): ImportReviewDraft {
  return {
    ...withoutCandidate(reviewedDraft),
    draftKey: "PO-IMAGE-2",
    poNumber: "PO-IMAGE-2",
    customerStyle: "STYLE-IMAGE-2",
  };
}

describeWithDatabase("ImportedStyleImageRepository", () => {
  let connection: DatabaseConnection;
  let repository: ImportedStyleImageRepository;
  let workflowRepository: WorkflowRepository;
  let styleImageRepository: StyleImageRepository;
  let customerId: string;
  let userId: string;
  let sourceSequence = 0;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new ImportedStyleImageRepository(connection.db);
    workflowRepository = new WorkflowRepository(connection.db);
    styleImageRepository = new StyleImageRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers", "workflow_templates" CASCADE',
    );
    await seedWorkflowV3(connection.db);
    const [user] = await connection.db
      .insert(users)
      .values({
        username: "admin",
        displayName: "管理员",
        passwordHash: "test-only",
      })
      .returning({ id: users.id });
    const [customer] = await connection.db
      .insert(customers)
      .values({ code: "WALLIS", name: "Wallis" })
      .returning({ id: customers.id });
    if (!user || !customer) throw new Error("Expected image import fixtures");
    userId = user.id;
    customerId = customer.id;
    sourceSequence = 0;
  });

  afterAll(async () => {
    await connection.close();
  });

  function actor() {
    return {
      id: userId,
      isAdmin: true,
      requestId: "imported-image-test",
      sourceClient: "test",
    };
  }

  async function createReviewSourceFile(
    draftKeys: readonly string[] = [reviewedDraft.draftKey],
    candidates: readonly Record<string, unknown>[] = [importedCandidate],
  ) {
    sourceSequence += 1;
    const [sourceFile] = await connection.db
      .insert(sourceFiles)
      .values({
        customerId,
        sha256: `${"a".repeat(63)}${sourceSequence}`,
        originalName: `source-${sourceSequence}.xlsx`,
        storedName: `source-${sourceSequence}.xlsx`,
        storageKey: `source-files/source-${sourceSequence}.xlsx`,
        mediaType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        sizeBytes: 2_048,
        state: "review",
        parserKey: "next-contract-xlsx",
        parserVersion: "1.0.0",
        metadata: {
          drafts: draftKeys.map((draftKey) => ({ draftKey, extraData: {} })),
          fields: [],
          issues: [],
          styleImages: candidates,
        },
        uploadedBy: userId,
      })
      .returning({ id: sourceFiles.id });
    if (!sourceFile) throw new Error("Expected source file");
    return sourceFile.id;
  }

  async function prepareTrustedDraft() {
    const sourceFileId = await createReviewSourceFile();
    const [prepared] = await repository.prepareReviewDrafts(
      sourceFileId,
      [reviewedDraft],
      userId,
    );
    if (!prepared) throw new Error("Expected prepared review draft");
    return prepared;
  }

  async function createActivatedPurchaseOrder(
    extraData: Record<string, unknown>,
  ) {
    const [purchaseOrder] = await connection.db
      .insert(purchaseOrders)
      .values({
        customerId,
        poNumber: reviewedDraft.poNumber,
        batchNumber: "K901",
        customerStyle: reviewedDraft.customerStyle,
        descriptionOriginal: reviewedDraft.descriptionOriginal,
        descriptionZh: reviewedDraft.descriptionZh ?? "",
        colorOriginal: reviewedDraft.colorOriginal,
        colorZh: reviewedDraft.colorZh ?? "",
        destinationCountry: reviewedDraft.destinationCountry,
        freightMethodOriginal: reviewedDraft.freightMethodOriginal,
        freightMethodZh: reviewedDraft.freightMethodZh,
        currency: reviewedDraft.currency,
        unitPrice: String(reviewedDraft.unitPrice),
        orderedQuantity: reviewedDraft.orderedQuantity,
        orderDate: reviewedDraft.orderDate,
        exFactoryDate: reviewedDraft.exFactoryDate,
        extraData,
        state: "active",
        createdBy: userId,
      })
      .returning();
    if (!purchaseOrder) throw new Error("Expected purchase order");
    await workflowRepository.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      actor(),
    );
    return purchaseOrder;
  }

  it("requires a current decision, rejects stale decisions, and honors exclusion", async () => {
    const sourceFileId = await createReviewSourceFile();
    const {
      styleImageCandidateKey: _candidateKey,
      styleImageDecision: _decision,
      ...withoutDecision
    } = reviewedDraft;
    await expect(
      repository.prepareReviewDrafts(sourceFileId, [withoutDecision], userId),
    ).rejects.toBeInstanceOf(ImportStyleImageDecisionRequiredError);

    await expect(
      repository.prepareReviewDrafts(
        sourceFileId,
        [
          {
            ...reviewedDraft,
            draftKey: "NO-CURRENT-CANDIDATE",
          },
        ],
        userId,
      ),
    ).rejects.toBeInstanceOf(ImportStyleImageDecisionMismatchError);

    const [excluded] = await repository.prepareReviewDrafts(
      sourceFileId,
      [
        {
          ...withoutCandidate(reviewedDraft),
          styleImageDecision: "exclude",
        },
      ],
      userId,
    );
    expect(excluded).toBeDefined();
    expect(importedStyleImageFromExtraData(excluded?.extraData)).toBeNull();
    expect(excluded?.extraData).not.toHaveProperty("styleImageImport");
  });

  it("requires an ambiguous candidate and rejects assigning it twice", async () => {
    const { draftKey: _draftKey, ...candidateBase } = importedCandidate;
    const firstCandidate = {
      ...candidateBase,
      candidateKey: "pdf:candidate-1",
      eligibleDraftKeys: ["PO-IMAGE-1", "PO-IMAGE-2"],
    };
    const secondCandidate = {
      ...firstCandidate,
      candidateKey: "pdf:candidate-2",
      originalName: "candidate-2.png",
      sha256: "4".repeat(64),
      storageKey: "style-images/imported/candidate-2.png",
    };
    const sourceFileId = await createReviewSourceFile(
      ["PO-IMAGE-1", "PO-IMAGE-2"],
      [firstCandidate, secondCandidate],
    );

    await expect(
      repository.prepareReviewDrafts(
        sourceFileId,
        [
          {
            ...withoutCandidate(reviewedDraft),
            styleImageDecision: "accept",
          },
        ],
        userId,
      ),
    ).rejects.toBeInstanceOf(ImportStyleImageCandidateRequiredError);

    await expect(
      repository.prepareReviewDrafts(
        sourceFileId,
        [
          {
            ...reviewedDraft,
            styleImageCandidateKey: firstCandidate.candidateKey,
          },
          {
            ...secondDraft(),
            styleImageCandidateKey: firstCandidate.candidateKey,
          },
        ],
        userId,
      ),
    ).rejects.toBeInstanceOf(ImportStyleImageCandidateDuplicateError);

    const prepared = await repository.prepareReviewDrafts(
      sourceFileId,
      [
        {
          ...reviewedDraft,
          styleImageCandidateKey: firstCandidate.candidateKey,
        },
        {
          ...secondDraft(),
          styleImageCandidateKey: secondCandidate.candidateKey,
        },
      ],
      userId,
    );
    expect(
      prepared.map((draft) => importedStyleImageFromExtraData(draft.extraData)),
    ).toEqual([
      expect.objectContaining({
        candidateKey: firstCandidate.candidateKey,
        draftKey: "PO-IMAGE-1",
      }),
      expect.objectContaining({
        candidateKey: secondCandidate.candidateKey,
        draftKey: "PO-IMAGE-2",
      }),
    ]);
  });

  it("trusts server metadata, applies imports, and never overwrites a manual image", async () => {
    const prepared = await prepareTrustedDraft();
    const trusted = importedStyleImageFromExtraData(prepared.extraData);
    expect(trusted).toMatchObject({
      acceptedBy: userId,
      candidateKey: importedCandidate.candidateKey,
      sourceFileId: expect.any(String),
      storageKey: importedCandidate.storageKey,
      sha256: importedCandidate.sha256,
    });
    expect(trusted?.storageKey).not.toContain("attacker");

    const purchaseOrder = await createActivatedPurchaseOrder(
      prepared.extraData ?? {},
    );
    const firstResult = await repository.applyToPurchaseOrder(
      purchaseOrder.id,
      actor(),
    );
    expect(firstResult).toMatchObject({
      state: "applied",
      previousImageId: null,
    } satisfies Partial<ImportedStyleImageApplyResult>);

    const [setupTask] = await connection.db
      .select({ id: purchaseOrderStageTasks.id })
      .from(purchaseOrderStageTasks)
      .where(
        and(
          eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrder.id),
          eq(purchaseOrderStageTasks.stageKey, "po_setup"),
        ),
      )
      .limit(1);
    const [imageStatus] = await connection.db
      .select({ version: statusValues.version, value: statusValues.value })
      .from(statusValues)
      .where(
        and(
          eq(statusValues.purchaseOrderId, purchaseOrder.id),
          eq(statusValues.fieldKey, "image"),
        ),
      )
      .limit(1);
    if (!setupTask || !imageStatus) throw new Error("Expected image workflow");
    expect(imageStatus.value).toMatchObject({ source: "import" });

    await styleImageRepository.replace(
      setupTask.id,
      imageStatus.version,
      {
        created: true,
        mediaType: "image/webp",
        originalName: "manual-style.webp",
        sha256: "2".repeat(64),
        sizeBytes: 2_048,
        storageKey: "style-images/manual/manual-style.webp",
      },
      actor(),
    );

    const revisedExtraData = trustedImportExtraData(
      prepared.extraData ?? {},
      {
        ...importedCandidate,
        originalName: "revised-style.png",
        sha256: "3".repeat(64),
        storageKey: "style-images/imported/revised-style.png",
      },
      { acceptedBy: userId, sourceFileId: trusted?.sourceFileId ?? "missing" },
    );
    await connection.db
      .update(purchaseOrders)
      .set({ extraData: revisedExtraData })
      .where(eq(purchaseOrders.id, purchaseOrder.id));

    const secondResult = await repository.applyToPurchaseOrder(
      purchaseOrder.id,
      actor(),
    );
    expect(secondResult).toEqual({ state: "skipped_manual" });

    const images = await connection.db
      .select({ source: styleImages.source })
      .from(styleImages)
      .where(eq(styleImages.purchaseOrderId, purchaseOrder.id));
    expect(images.map(({ source }) => source).sort()).toEqual([
      "import",
      "manual",
    ]);
    const [current] = await connection.db
      .select({ value: statusValues.value })
      .from(statusValues)
      .where(
        and(
          eq(statusValues.purchaseOrderId, purchaseOrder.id),
          eq(statusValues.fieldKey, "image"),
        ),
      )
      .limit(1);
    expect(current?.value).toMatchObject({
      originalName: "manual-style.webp",
      source: "manual",
    });
    const [skipAudit] = await connection.db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(
        eq(
          auditEvents.action,
          "purchase_order.style_image.import_skipped_manual",
        ),
      )
      .limit(1);
    expect(skipAudit?.action).toBe(
      "purchase_order.style_image.import_skipped_manual",
    );
  });
});
