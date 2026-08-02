import type { CreateGenerationBatch } from "@po-flow/contracts";
import type {
  DocumentCommentSnapshot,
  DocumentFieldSnapshot,
  DocumentPurchaseOrderSnapshot,
  DocumentTaskSnapshot,
  DocumentTemplateKey,
  ImportedCustomerComment,
} from "@po-flow/document-engine";
import { and, desc, eq, inArray } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { customers } from "../schema/customers.js";
import {
  commentImportBatches,
  comments,
  documentTemplates,
  generatedFiles,
  generationBatches,
  generationPurchaseOrders,
} from "../schema/documents.js";
import { users } from "../schema/identity.js";
import { jobs } from "../schema/jobs.js";
import { purchaseOrders } from "../schema/purchase-orders.js";
import { purchaseOrderStageTasks, statusValues } from "../schema/workflow.js";

export class DocumentTemplateNotFoundError extends Error {}
export class DocumentPurchaseOrderNotFoundError extends Error {}
export class DocumentMixedCustomerError extends Error {}
export class GenerationBatchNotFoundError extends Error {}
export class GeneratedFileNotFoundError extends Error {}
export class CommentImportValidationError extends Error {}

export interface DocumentActor {
  id: string;
  requestId: string;
  sourceClient: string;
}

const batchSelection = {
  id: generationBatches.id,
  templateKey: documentTemplates.key,
  templateTitle: documentTemplates.title,
  templateVersion: documentTemplates.version,
  customerId: generationBatches.customerId,
  customerScope: generationBatches.customerScope,
  filterSnapshot: generationBatches.filterSnapshot,
  validationResult: generationBatches.validationResult,
  dataCutoffAt: generationBatches.dataCutoffAt,
  state: generationBatches.state,
  requestedBy: generationBatches.requestedBy,
  failureMessage: generationBatches.failureMessage,
  createdAt: generationBatches.createdAt,
  completedAt: generationBatches.completedAt,
  fileId: generatedFiles.id,
  filename: generatedFiles.filename,
  mediaType: generatedFiles.mediaType,
  sizeBytes: generatedFiles.sizeBytes,
};

export class DocumentRepository {
  constructor(private readonly database: Database) {}

  async createGenerationBatch(
    input: CreateGenerationBatch,
    actor: DocumentActor,
  ) {
    const ids = [...new Set(input.purchaseOrderIds)];
    if (ids.length !== input.purchaseOrderIds.length) {
      throw new DocumentPurchaseOrderNotFoundError();
    }
    const now = new Date();
    const batchId = await this.database.transaction(async (transaction) => {
      const [template] = await transaction
        .select()
        .from(documentTemplates)
        .where(
          and(
            eq(documentTemplates.key, input.templateKey),
            eq(documentTemplates.active, true),
            eq(documentTemplates.availability, "available"),
          ),
        )
        .orderBy(desc(documentTemplates.version))
        .limit(1);
      if (!template) throw new DocumentTemplateNotFoundError();

      const poRows = await transaction
        .select({
          id: purchaseOrders.id,
          customerId: purchaseOrders.customerId,
          customerCode: customers.code,
          customerName: customers.name,
          poNumber: purchaseOrders.poNumber,
          batchNumber: purchaseOrders.batchNumber,
          customerStyle: purchaseOrders.customerStyle,
          descriptionOriginal: purchaseOrders.descriptionOriginal,
          descriptionZh: purchaseOrders.descriptionZh,
          colorOriginal: purchaseOrders.colorOriginal,
          colorZh: purchaseOrders.colorZh,
          destinationCountry: purchaseOrders.destinationCountry,
          freightMethodOriginal: purchaseOrders.freightMethodOriginal,
          freightMethodZh: purchaseOrders.freightMethodZh,
          orderedQuantity: purchaseOrders.orderedQuantity,
          orderDate: purchaseOrders.orderDate,
          exFactoryDate: purchaseOrders.exFactoryDate,
          state: purchaseOrders.state,
          currentVersion: purchaseOrders.currentVersion,
          extraData: purchaseOrders.extraData,
          updatedAt: purchaseOrders.updatedAt,
        })
        .from(purchaseOrders)
        .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
        .where(inArray(purchaseOrders.id, ids));
      if (poRows.length !== ids.length) {
        throw new DocumentPurchaseOrderNotFoundError();
      }
      const customerScope = [
        ...new Set(poRows.map(({ customerId }) => customerId)),
      ];
      if (
        input.templateKey === "customer-progress-v1" &&
        customerScope.length !== 1
      ) {
        throw new DocumentMixedCustomerError();
      }

      const taskRows = await transaction
        .select({
          purchaseOrderId: purchaseOrderStageTasks.purchaseOrderId,
          completedAt: purchaseOrderStageTasks.completedAt,
          releasedQuantity: purchaseOrderStageTasks.releasedQuantity,
          roleKey: purchaseOrderStageTasks.roleKey,
          sequence: purchaseOrderStageTasks.sequence,
          stageKey: purchaseOrderStageTasks.stageKey,
          stageLabel: purchaseOrderStageTasks.stageLabel,
          state: purchaseOrderStageTasks.state,
          updatedAt: purchaseOrderStageTasks.updatedAt,
        })
        .from(purchaseOrderStageTasks)
        .where(inArray(purchaseOrderStageTasks.purchaseOrderId, ids));
      const fieldRows = await transaction
        .select({
          purchaseOrderId: statusValues.purchaseOrderId,
          fieldKey: statusValues.fieldKey,
          manuallyCompleted: statusValues.manuallyCompleted,
          numericValue: statusValues.numericValue,
          stageKey: statusValues.stageKey,
          state: statusValues.state,
          updatedAt: statusValues.updatedAt,
          updatedByName: users.displayName,
          value: statusValues.value,
        })
        .from(statusValues)
        .leftJoin(users, eq(statusValues.updatedBy, users.id))
        .where(inArray(statusValues.purchaseOrderId, ids));
      const commentRows = await transaction
        .select({
          purchaseOrderId: comments.purchaseOrderId,
          content: comments.content,
          createdAt: comments.createdAt,
          round: comments.round,
        })
        .from(comments)
        .where(inArray(comments.purchaseOrderId, ids))
        .orderBy(comments.createdAt);

      const tasksByPo = new Map<string, DocumentTaskSnapshot[]>();
      for (const row of taskRows) {
        const target = tasksByPo.get(row.purchaseOrderId) ?? [];
        target.push({
          completedAt: row.completedAt?.toISOString() ?? null,
          releasedQuantity: row.releasedQuantity,
          roleKey: row.roleKey,
          sequence: row.sequence,
          stageKey: row.stageKey,
          stageLabel: row.stageLabel,
          state: row.state,
          updatedAt: row.updatedAt.toISOString(),
        });
        tasksByPo.set(row.purchaseOrderId, target);
      }
      const fieldsByPo = new Map<string, DocumentFieldSnapshot[]>();
      for (const row of fieldRows) {
        const target = fieldsByPo.get(row.purchaseOrderId) ?? [];
        target.push({
          fieldKey: row.fieldKey,
          manuallyCompleted: row.manuallyCompleted,
          numericValue: row.numericValue,
          stageKey: row.stageKey,
          state: row.state,
          updatedAt: row.updatedAt?.toISOString() ?? null,
          updatedByName: row.updatedByName,
          value: row.value,
        });
        fieldsByPo.set(row.purchaseOrderId, target);
      }
      const commentsByPo = new Map<string, DocumentCommentSnapshot[]>();
      for (const row of commentRows) {
        const target = commentsByPo.get(row.purchaseOrderId) ?? [];
        target.push({
          content: row.content,
          createdAt: row.createdAt.toISOString(),
          round: row.round,
        });
        commentsByPo.set(row.purchaseOrderId, target);
      }
      const snapshots: DocumentPurchaseOrderSnapshot[] = poRows
        .sort((left, right) =>
          left.batchNumber.localeCompare(right.batchNumber, undefined, {
            numeric: true,
          }),
        )
        .map((row) => ({
          ...row,
          comments: commentsByPo.get(row.id) ?? [],
          fields: fieldsByPo.get(row.id) ?? [],
          tasks: (tasksByPo.get(row.id) ?? []).sort(
            (left, right) => left.sequence - right.sequence,
          ),
          updatedAt: row.updatedAt.toISOString(),
        }));

      const [batch] = await transaction
        .insert(generationBatches)
        .values({
          customerId:
            input.templateKey === "customer-progress-v1"
              ? customerScope[0]
              : null,
          customerScope,
          dataCutoffAt: now,
          filterSnapshot: {
            filters: input.filters,
            purchaseOrders: snapshots,
          },
          requestedBy: actor.id,
          state: "queued",
          templateId: template.id,
          validationResult: {
            customerCount: customerScope.length,
            purchaseOrderCount: snapshots.length,
            valid: true,
          },
        })
        .returning({ id: generationBatches.id });
      if (!batch) throw new Error("Generation batch insert returned no row");
      await transaction.insert(generationPurchaseOrders).values(
        snapshots.map((purchaseOrder) => ({
          generationBatchId: batch.id,
          purchaseOrderId: purchaseOrder.id,
          purchaseOrderVersion: purchaseOrder.currentVersion,
        })),
      );
      await transaction.insert(jobs).values({
        payload: { generationBatchId: batch.id },
        type: "generate_document",
      });
      await transaction.insert(auditEvents).values({
        action: "document.generation_requested",
        actorId: actor.id,
        customerId:
          input.templateKey === "customer-progress-v1"
            ? customerScope[0]
            : null,
        entityId: batch.id,
        entityType: "generation_batch",
        newValue: {
          customerScope,
          purchaseOrderIds: ids,
          templateKey: input.templateKey,
        },
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
      return batch.id;
    });
    return this.findById(batchId);
  }

  async list(limit: number) {
    return this.database
      .select(batchSelection)
      .from(generationBatches)
      .innerJoin(
        documentTemplates,
        eq(generationBatches.templateId, documentTemplates.id),
      )
      .leftJoin(
        generatedFiles,
        eq(generatedFiles.generationBatchId, generationBatches.id),
      )
      .orderBy(desc(generationBatches.createdAt))
      .limit(limit);
  }

  async findById(id: string) {
    const [record] = await this.database
      .select(batchSelection)
      .from(generationBatches)
      .innerJoin(
        documentTemplates,
        eq(generationBatches.templateId, documentTemplates.id),
      )
      .leftJoin(
        generatedFiles,
        eq(generatedFiles.generationBatchId, generationBatches.id),
      )
      .where(eq(generationBatches.id, id))
      .limit(1);
    return record ?? null;
  }

  async loadGeneration(id: string): Promise<{
    dataCutoffAt: Date;
    purchaseOrders: readonly DocumentPurchaseOrderSnapshot[];
    templateKey: DocumentTemplateKey;
  }> {
    const [record] = await this.database
      .select({
        dataCutoffAt: generationBatches.dataCutoffAt,
        filterSnapshot: generationBatches.filterSnapshot,
        templateKey: documentTemplates.key,
      })
      .from(generationBatches)
      .innerJoin(
        documentTemplates,
        eq(generationBatches.templateId, documentTemplates.id),
      )
      .where(eq(generationBatches.id, id))
      .limit(1);
    if (!record) throw new GenerationBatchNotFoundError();
    const purchaseOrders = record.filterSnapshot.purchaseOrders;
    if (!Array.isArray(purchaseOrders)) {
      throw new Error("Generation batch has no frozen PO snapshot");
    }
    if (
      record.templateKey !== "internal-progress-v1" &&
      record.templateKey !== "customer-progress-v1"
    ) {
      throw new DocumentTemplateNotFoundError();
    }
    return {
      dataCutoffAt: record.dataCutoffAt,
      purchaseOrders:
        purchaseOrders as unknown as readonly DocumentPurchaseOrderSnapshot[],
      templateKey: record.templateKey,
    };
  }

  async markProcessing(id: string): Promise<void> {
    const [record] = await this.database
      .update(generationBatches)
      .set({ state: "processing" })
      .where(eq(generationBatches.id, id))
      .returning({ id: generationBatches.id });
    if (!record) throw new GenerationBatchNotFoundError();
  }

  async markCompleted(
    id: string,
    file: {
      customerId: string | null;
      filename: string;
      mediaType: string;
      sha256: string;
      sizeBytes: number;
      storageKey: string;
    },
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      const [batch] = await transaction
        .select({ id: generationBatches.id })
        .from(generationBatches)
        .where(eq(generationBatches.id, id))
        .for("update")
        .limit(1);
      if (!batch) throw new GenerationBatchNotFoundError();
      await transaction.insert(generatedFiles).values({
        ...file,
        generationBatchId: id,
      });
      await transaction
        .update(generationBatches)
        .set({
          completedAt: new Date(),
          failureMessage: null,
          state: "completed",
        })
        .where(eq(generationBatches.id, id));
    });
  }

  async markFailed(id: string, message: string): Promise<void> {
    await this.database
      .update(generationBatches)
      .set({ failureMessage: message.slice(0, 4_000), state: "failed" })
      .where(eq(generationBatches.id, id));
  }

  async findFile(batchId: string, fileId: string) {
    const [file] = await this.database
      .select()
      .from(generatedFiles)
      .where(
        and(
          eq(generatedFiles.id, fileId),
          eq(generatedFiles.generationBatchId, batchId),
        ),
      )
      .limit(1);
    return file ?? null;
  }

  async importComments(
    input: {
      comments: readonly ImportedCustomerComment[];
      originalName: string;
      sha256: string;
      sizeBytes: number;
      storageKey: string;
    },
    actor: DocumentActor,
  ) {
    if (input.comments.length === 0) {
      throw new CommentImportValidationError("没有填写 New Comments。");
    }
    const batchIds = [...new Set(input.comments.map(({ batchId }) => batchId))];
    if (batchIds.length !== 1) {
      throw new CommentImportValidationError("工作簿包含多个导出批次。");
    }
    return this.database.transaction(async (transaction) => {
      const [duplicate] = await transaction
        .select({
          id: commentImportBatches.id,
          result: commentImportBatches.result,
        })
        .from(commentImportBatches)
        .where(eq(commentImportBatches.sha256, input.sha256))
        .limit(1);
      if (duplicate) {
        return {
          duplicate: true,
          id: duplicate.id,
          importedCount:
            typeof duplicate.result.importedCount === "number"
              ? duplicate.result.importedCount
              : 0,
        };
      }

      const generationBatchId = batchIds[0];
      if (!generationBatchId) {
        throw new CommentImportValidationError("缺少导出批次 ID。");
      }
      const [batch] = await transaction
        .select({
          customerId: generationBatches.customerId,
          templateKey: documentTemplates.key,
        })
        .from(generationBatches)
        .innerJoin(
          documentTemplates,
          eq(generationBatches.templateId, documentTemplates.id),
        )
        .where(eq(generationBatches.id, generationBatchId))
        .limit(1);
      if (batch?.templateKey !== "customer-progress-v1" || !batch.customerId) {
        throw new CommentImportValidationError(
          "文件不是系统生成的客户进度表。",
        );
      }
      const selected = await transaction
        .select({
          customerId: purchaseOrders.customerId,
          purchaseOrderId: generationPurchaseOrders.purchaseOrderId,
          purchaseOrderVersion: generationPurchaseOrders.purchaseOrderVersion,
        })
        .from(generationPurchaseOrders)
        .innerJoin(
          purchaseOrders,
          eq(generationPurchaseOrders.purchaseOrderId, purchaseOrders.id),
        )
        .where(
          eq(generationPurchaseOrders.generationBatchId, generationBatchId),
        );
      const selectedByPo = new Map(
        selected.map((record) => [record.purchaseOrderId, record]),
      );
      const submittedPoIds = input.comments.map(
        ({ purchaseOrderId }) => purchaseOrderId,
      );
      if (new Set(submittedPoIds).size !== submittedPoIds.length) {
        throw new CommentImportValidationError("同一 PO 出现了多行 Comments。");
      }
      for (const comment of input.comments) {
        const expected = selectedByPo.get(comment.purchaseOrderId);
        if (
          !expected ||
          comment.customerId !== batch.customerId ||
          comment.customerId !== expected.customerId ||
          comment.purchaseOrderVersion !== expected.purchaseOrderVersion
        ) {
          throw new CommentImportValidationError(
            "隐藏的客户、PO 或版本 ID 与原导出批次不一致。",
          );
        }
      }

      const existingComments = await transaction
        .select({
          purchaseOrderId: comments.purchaseOrderId,
          round: comments.round,
        })
        .from(comments)
        .where(inArray(comments.purchaseOrderId, submittedPoIds));
      const latestRound = new Map<string, number>();
      for (const comment of existingComments) {
        latestRound.set(
          comment.purchaseOrderId,
          Math.max(
            latestRound.get(comment.purchaseOrderId) ?? 0,
            comment.round,
          ),
        );
      }
      const [importBatch] = await transaction
        .insert(commentImportBatches)
        .values({
          generationBatchId,
          importedBy: actor.id,
          originalName: input.originalName,
          result: { importedCount: input.comments.length },
          sha256: input.sha256,
          sizeBytes: input.sizeBytes,
          storageKey: input.storageKey,
        })
        .returning({ id: commentImportBatches.id });
      if (!importBatch) {
        throw new Error("Comment import insert returned no row");
      }
      await transaction.insert(comments).values(
        input.comments.map((comment) => ({
          commentImportBatchId: importBatch.id,
          content: comment.content,
          customerId: comment.customerId,
          generationBatchId,
          importedBy: actor.id,
          purchaseOrderId: comment.purchaseOrderId,
          round: (latestRound.get(comment.purchaseOrderId) ?? 0) + 1,
        })),
      );
      await transaction.insert(auditEvents).values({
        action: "comments.imported",
        actorId: actor.id,
        customerId: batch.customerId,
        entityId: importBatch.id,
        entityType: "comment_import_batch",
        newValue: {
          generationBatchId,
          importedCount: input.comments.length,
          purchaseOrderIds: submittedPoIds,
        },
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
      return {
        duplicate: false,
        id: importBatch.id,
        importedCount: input.comments.length,
      };
    });
  }
}
