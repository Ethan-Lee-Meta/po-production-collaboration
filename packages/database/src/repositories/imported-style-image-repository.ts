import type { ImportReviewDraft } from "@po-flow/contracts";
import { and, eq } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { purchaseOrders, sourceFiles } from "../schema/purchase-orders.js";
import { styleImages } from "../schema/style-images.js";
import {
  purchaseOrderStageTasks,
  purchaseOrderWorkflowSnapshots,
  statusEvents,
  statusValues,
} from "../schema/workflow.js";
import {
  bindImportedStyleImageCandidate,
  importedStyleImageCandidate,
  importedStyleImageCandidatesForDraft,
  importedStyleImageForDraft,
  importedStyleImageFromExtraData,
  trustedImportExtraData,
} from "./imported-style-image.js";
import { SourceFileNotFoundError } from "./import-repository.js";
import type { WorkflowActor } from "./workflow-repository.js";

interface ImageReference {
  imageId: string;
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  source: "import" | "manual";
}

export class ImportStyleImageDecisionRequiredError extends Error {}
export class ImportStyleImageDecisionMismatchError extends Error {}
export class ImportStyleImageCandidateRequiredError extends Error {}
export class ImportStyleImageCandidateDuplicateError extends Error {}

export type ImportedStyleImageApplyResult =
  | { state: "no_image" }
  | { state: "pending_workflow" }
  | { state: "skipped_manual" }
  | { state: "unchanged"; imageId: string }
  | { state: "applied"; imageId: string; previousImageId: string | null };

function imageReference(value: unknown): ImageReference | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Partial<ImageReference>;
  return typeof candidate.imageId === "string" &&
    typeof candidate.mediaType === "string" &&
    typeof candidate.originalName === "string" &&
    typeof candidate.sha256 === "string" &&
    typeof candidate.sizeBytes === "number" &&
    (candidate.source === "import" || candidate.source === "manual")
    ? (candidate as ImageReference)
    : null;
}

function auditImage(value: {
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  sourceFileId: string;
}) {
  return {
    mediaType: value.mediaType,
    originalName: value.originalName,
    sha256: value.sha256,
    sizeBytes: value.sizeBytes,
    sourceFileId: value.sourceFileId,
  };
}

export class ImportedStyleImageRepository {
  constructor(private readonly database: Database) {}

  async prepareReviewDrafts(
    sourceFileId: string,
    drafts: readonly ImportReviewDraft[],
    acceptedBy: string,
  ): Promise<readonly ImportReviewDraft[]> {
    const [sourceFile] = await this.database
      .select({ metadata: sourceFiles.metadata })
      .from(sourceFiles)
      .where(eq(sourceFiles.id, sourceFileId))
      .limit(1);
    if (!sourceFile) throw new SourceFileNotFoundError();

    const selectedCandidateKeys = new Set<string>();
    return drafts.map((draft) => {
      const candidates = importedStyleImageCandidatesForDraft(
        sourceFile.metadata,
        draft.draftKey,
      );
      const automatic = importedStyleImageForDraft(
        sourceFile.metadata,
        draft.draftKey,
      );
      if (candidates.length > 0 && !draft.styleImageDecision) {
        throw new ImportStyleImageDecisionRequiredError();
      }
      if (
        candidates.length === 0 &&
        (draft.styleImageDecision || draft.styleImageCandidateKey)
      ) {
        throw new ImportStyleImageDecisionMismatchError();
      }

      let selectedImage = null;
      if (draft.styleImageDecision === "exclude") {
        if (draft.styleImageCandidateKey) {
          throw new ImportStyleImageDecisionMismatchError();
        }
      } else if (draft.styleImageDecision === "accept") {
        const selectedKey =
          draft.styleImageCandidateKey ?? automatic?.candidateKey;
        if (!selectedKey) {
          throw new ImportStyleImageCandidateRequiredError();
        }
        const candidate = importedStyleImageCandidate(
          sourceFile.metadata,
          selectedKey,
        );
        const bound = candidate
          ? bindImportedStyleImageCandidate(candidate, draft.draftKey)
          : null;
        if (!bound) {
          throw new ImportStyleImageDecisionMismatchError();
        }
        if (selectedCandidateKeys.has(selectedKey)) {
          throw new ImportStyleImageCandidateDuplicateError();
        }
        selectedCandidateKeys.add(selectedKey);
        selectedImage = bound;
      }

      return {
        ...draft,
        extraData: trustedImportExtraData(
          draft.extraData ?? {},
          selectedImage,
          { acceptedBy, sourceFileId },
        ),
      };
    });
  }

  async applyToPurchaseOrder(
    purchaseOrderId: string,
    actor: WorkflowActor,
  ): Promise<ImportedStyleImageApplyResult> {
    return this.database.transaction(async (transaction) => {
      const [purchaseOrder] = await transaction
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, purchaseOrderId))
        .for("update")
        .limit(1);
      if (!purchaseOrder) return { state: "no_image" };
      const imported = importedStyleImageFromExtraData(purchaseOrder.extraData);
      if (!imported) return { state: "no_image" };

      const [snapshot] = await transaction
        .select({ id: purchaseOrderWorkflowSnapshots.id })
        .from(purchaseOrderWorkflowSnapshots)
        .where(
          eq(purchaseOrderWorkflowSnapshots.purchaseOrderId, purchaseOrderId),
        )
        .limit(1);
      if (!snapshot) return { state: "pending_workflow" };

      const [currentStatus] = await transaction
        .select()
        .from(statusValues)
        .where(
          and(
            eq(statusValues.workflowSnapshotId, snapshot.id),
            eq(statusValues.fieldKey, "image"),
          ),
        )
        .for("update")
        .limit(1);
      const [setupTask] = await transaction
        .select()
        .from(purchaseOrderStageTasks)
        .where(
          and(
            eq(purchaseOrderStageTasks.workflowSnapshotId, snapshot.id),
            eq(purchaseOrderStageTasks.stageKey, "po_setup"),
          ),
        )
        .for("update")
        .limit(1);
      if (!currentStatus || !setupTask) {
        return { state: "pending_workflow" };
      }
      const previous = imageReference(currentStatus.value);
      if (previous?.source === "manual") {
        await transaction.insert(auditEvents).values({
          customerId: purchaseOrder.customerId,
          purchaseOrderId,
          actorId: actor.id,
          action: "purchase_order.style_image.import_skipped_manual",
          entityType: "purchase_order",
          entityId: purchaseOrderId,
          oldValue: previous,
          newValue: auditImage(imported),
          reason: "人工上传图片优先，自动提取图片未覆盖当前版本。",
          requestId: actor.requestId,
          sourceClient: actor.sourceClient,
        });
        return { state: "skipped_manual" };
      }
      if (previous?.sha256 === imported.sha256) {
        return { state: "unchanged", imageId: previous.imageId };
      }

      const now = new Date();
      const [image] = await transaction
        .insert(styleImages)
        .values({
          purchaseOrderId,
          customerId: purchaseOrder.customerId,
          workflowSnapshotId: snapshot.id,
          statusValueId: currentStatus.id,
          source: "import",
          originalName: imported.originalName,
          storageKey: imported.storageKey,
          mediaType: imported.mediaType,
          sha256: imported.sha256,
          sizeBytes: imported.sizeBytes,
          createdBy: imported.acceptedBy,
          createdAt: now,
        })
        .returning();
      if (!image) throw new Error("Imported style image insert failed");
      const reference: ImageReference = {
        imageId: image.id,
        mediaType: image.mediaType,
        originalName: image.originalName,
        sha256: image.sha256,
        sizeBytes: image.sizeBytes,
        source: "import",
      };
      await transaction
        .update(statusValues)
        .set({
          value: reference,
          state: "complete",
          manuallyCompleted: false,
          version: currentStatus.version + 1,
          completedAt: now,
          updatedBy: actor.id,
          updatedAt: now,
        })
        .where(eq(statusValues.id, currentStatus.id));
      await transaction
        .update(purchaseOrderStageTasks)
        .set({ version: setupTask.version + 1, updatedAt: now })
        .where(eq(purchaseOrderStageTasks.id, setupTask.id));
      await transaction.insert(statusEvents).values({
        customerId: purchaseOrder.customerId,
        purchaseOrderId,
        statusValueId: currentStatus.id,
        stageKey: "po_setup",
        fieldKey: "image",
        eventType: previous ? "image_import_replaced" : "image_imported",
        oldValue: previous,
        newValue: reference,
        actorId: actor.id,
        sourceClient: actor.sourceClient,
        note: `从原始 PO 文件自动提取：${imported.sourceFileId}`,
      });
      await transaction.insert(auditEvents).values({
        customerId: purchaseOrder.customerId,
        purchaseOrderId,
        actorId: actor.id,
        action: previous
          ? "purchase_order.style_image.import_replaced"
          : "purchase_order.style_image.imported",
        entityType: "style_image",
        entityId: image.id,
        oldValue: previous,
        newValue: { ...reference, sourceFileId: imported.sourceFileId },
        reason: "从已核对的原始 PO 文件自动提取款式图片。",
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
      return {
        state: "applied",
        imageId: image.id,
        previousImageId: previous?.imageId ?? null,
      };
    });
  }
}
