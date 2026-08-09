import {
  type CreateGenerationBatch,
  documentTemplateKeySchema,
  purchaseOrderDocumentDataSchema,
} from "@po-flow/contracts";
import type {
  DocumentCommentSnapshot,
  DocumentFieldSnapshot,
  DocumentPurchaseOrderSnapshot,
  DocumentSourceFileSnapshot,
  DocumentTaskSnapshot,
  DocumentTemplateKey,
  ImportedCustomerComment,
} from "@po-flow/document-engine";
import {
  applyCustomerProfileSelectionDefaults,
  type BusinessDocumentPreflightIssue,
  preflightBusinessDocument,
  preflightSourceArchiveFiles,
} from "@po-flow/domain";
import { and, desc, eq, inArray } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import {
  purchaseOrderDocumentData,
  tradeProfiles,
} from "../schema/business-documents.js";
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
import {
  purchaseOrders,
  purchaseOrderVersions,
  sourceFiles,
} from "../schema/purchase-orders.js";
import {
  assertJobExecution,
  type JobExecutionFence,
} from "./job-repository.js";
import { purchaseOrderStageTasks, statusValues } from "../schema/workflow.js";

export class DocumentTemplateNotFoundError extends Error {}
export class DocumentPurchaseOrderNotFoundError extends Error {}
export class DocumentMixedCustomerError extends Error {}
export class GenerationBatchNotFoundError extends Error {}
export class GeneratedFileNotFoundError extends Error {}
export class CommentImportValidationError extends Error {}
export class DocumentPreflightError extends Error {
  constructor(readonly issues: readonly BusinessDocumentPreflightIssue[]) {
    super(issues.map(({ message }) => message).join("；"));
  }
}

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
      const maxPurchaseOrders =
        typeof template.rules.maxPurchaseOrders === "number"
          ? template.rules.maxPurchaseOrders
          : 500;
      if (ids.length > maxPurchaseOrders) {
        throw new DocumentPurchaseOrderNotFoundError();
      }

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
          destinationAddress: purchaseOrders.destinationAddress,
          currency: purchaseOrders.currency,
          unitPrice: purchaseOrders.unitPrice,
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
      const singleCustomerTemplate = ![
        "internal-progress-v1",
        "source-archive-v1",
      ].includes(input.templateKey);
      if (singleCustomerTemplate && customerScope.length !== 1) {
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
      const documentDataRows = await transaction
        .select()
        .from(purchaseOrderDocumentData)
        .where(inArray(purchaseOrderDocumentData.purchaseOrderId, ids));
      const documentDataByPo = new Map(
        documentDataRows.map((row) => [row.purchaseOrderId, row]),
      );
      const defaultProfileRows = await transaction
        .select({
          customerId: tradeProfiles.customerId,
          id: tradeProfiles.id,
          kind: tradeProfiles.kind,
        })
        .from(tradeProfiles)
        .where(
          and(
            eq(tradeProfiles.active, true),
            eq(tradeProfiles.isDefault, true),
            inArray(tradeProfiles.customerId, customerScope),
          ),
        );
      const defaultsByCustomer = new Map<
        string,
        {
          consigneeProfileId?: string;
          customerProfileId?: string;
          notifyPartyProfileId?: string;
        }
      >();
      for (const profile of defaultProfileRows) {
        if (!profile.customerId) continue;
        const defaults = defaultsByCustomer.get(profile.customerId) ?? {};
        if (profile.kind === "customer") {
          defaults.customerProfileId = profile.id;
        }
        if (profile.kind === "consignee") {
          defaults.consigneeProfileId = profile.id;
        }
        if (profile.kind === "notify_party") {
          defaults.notifyPartyProfileId = profile.id;
        }
        defaultsByCustomer.set(profile.customerId, defaults);
      }
      const resolvedDocumentDataByPo = new Map(
        poRows.map((row) => {
          const stored = documentDataByPo.get(row.id)?.data;
          const base = purchaseOrderDocumentDataSchema.parse(
            stored ?? { currency: row.currency, unitPrice: row.unitPrice },
          );
          return [
            row.id,
            purchaseOrderDocumentDataSchema.parse(
              applyCustomerProfileSelectionDefaults(
                base,
                defaultsByCustomer.get(row.customerId) ?? {},
              ),
            ),
          ];
        }),
      );
      const profileIds = new Set<string>();
      for (const row of poRows) {
        const data = resolvedDocumentDataByPo.get(row.id);
        if (!data) throw new Error("Document data resolution failed");
        for (const id of [
          data.companyProfileId,
          data.customerProfileId,
          data.consigneeProfileId,
          data.notifyPartyProfileId,
        ]) {
          if (id) profileIds.add(id);
        }
      }
      const profileRows =
        profileIds.size > 0
          ? await transaction
              .select()
              .from(tradeProfiles)
              .where(inArray(tradeProfiles.id, [...profileIds]))
          : [];
      const profileById = new Map(profileRows.map((row) => [row.id, row]));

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
        .map((row) => {
          const storedData = documentDataByPo.get(row.id);
          const baseData = resolvedDocumentDataByPo.get(row.id);
          if (!baseData) throw new Error("Document data resolution failed");
          const validProfile = (
            id: string | null,
            kind: "company" | "customer" | "consignee" | "notify_party",
          ) => {
            if (!id) return null;
            const candidate = profileById.get(id);
            if (!candidate) return null;
            if (
              !candidate.active ||
              candidate.kind !== kind ||
              (kind === "company"
                ? candidate.customerId !== null
                : candidate.customerId !== row.customerId)
            ) {
              return null;
            }
            return candidate.id;
          };
          const documentData = purchaseOrderDocumentDataSchema.parse({
            ...baseData,
            companyProfileId: validProfile(
              baseData.companyProfileId,
              "company",
            ),
            consigneeProfileId: validProfile(
              baseData.consigneeProfileId,
              "consignee",
            ),
            customerProfileId: validProfile(
              baseData.customerProfileId,
              "customer",
            ),
            notifyPartyProfileId: validProfile(
              baseData.notifyPartyProfileId,
              "notify_party",
            ),
          });
          const referencedProfiles = [
            documentData.companyProfileId,
            documentData.customerProfileId,
            documentData.consigneeProfileId,
            documentData.notifyPartyProfileId,
          ].flatMap((id) => {
            const candidate = id ? profileById.get(id) : undefined;
            return candidate
              ? [
                  {
                    data: candidate.data,
                    id: candidate.id,
                    kind: candidate.kind as
                      | "company"
                      | "customer"
                      | "consignee"
                      | "notify_party",
                    version: candidate.version,
                  },
                ]
              : [];
          });
          return {
            batchNumber: row.batchNumber,
            colorOriginal: row.colorOriginal,
            colorZh: row.colorZh,
            currentVersion: row.currentVersion,
            customerCode: row.customerCode,
            customerId: row.customerId,
            customerName: row.customerName,
            customerStyle: row.customerStyle,
            descriptionOriginal: row.descriptionOriginal,
            descriptionZh: row.descriptionZh,
            destinationAddress: row.destinationAddress,
            destinationCountry: row.destinationCountry,
            documentData,
            documentDataVersion: storedData?.version ?? 0,
            exFactoryDate: row.exFactoryDate,
            extraData: row.extraData,
            freightMethodOriginal: row.freightMethodOriginal,
            freightMethodZh: row.freightMethodZh,
            id: row.id,
            orderDate: row.orderDate,
            orderedQuantity: row.orderedQuantity,
            poNumber: row.poNumber,
            state: row.state,
            comments: commentsByPo.get(row.id) ?? [],
            fields: fieldsByPo.get(row.id) ?? [],
            tasks: (tasksByPo.get(row.id) ?? []).sort(
              (left, right) => left.sequence - right.sequence,
            ),
            tradeProfiles: referencedProfiles,
            updatedAt: row.updatedAt.toISOString(),
          };
        });

      const sourceSnapshots: DocumentSourceFileSnapshot[] = [];
      if (input.templateKey === "source-archive-v1") {
        const sourceRows = await transaction
          .select({
            createdAt: sourceFiles.createdAt,
            id: sourceFiles.id,
            mediaType: sourceFiles.mediaType,
            originalName: sourceFiles.originalName,
            purchaseOrderId: purchaseOrderVersions.purchaseOrderId,
            sha256: sourceFiles.sha256,
            sizeBytes: sourceFiles.sizeBytes,
            storageKey: sourceFiles.storageKey,
            version: purchaseOrderVersions.version,
          })
          .from(purchaseOrderVersions)
          .innerJoin(
            sourceFiles,
            eq(purchaseOrderVersions.sourceFileId, sourceFiles.id),
          )
          .where(inArray(purchaseOrderVersions.purchaseOrderId, ids));
        const poById = new Map(poRows.map((row) => [row.id, row]));
        const sourceById = new Map<string, DocumentSourceFileSnapshot>();
        for (const row of sourceRows) {
          const purchaseOrder = poById.get(row.purchaseOrderId);
          if (!purchaseOrder) continue;
          const existing = sourceById.get(row.id);
          const mapping = {
            batchNumber: purchaseOrder.batchNumber,
            currentVersion: purchaseOrder.currentVersion,
            poNumber: purchaseOrder.poNumber,
            purchaseOrderId: purchaseOrder.id,
            purchaseOrderState: purchaseOrder.state,
            version: row.version,
          };
          if (existing) {
            sourceById.set(row.id, {
              ...existing,
              mappings: [...existing.mappings, mapping],
            });
          } else {
            sourceById.set(row.id, {
              createdAt: row.createdAt.toISOString(),
              customerCode: purchaseOrder.customerCode,
              customerId: purchaseOrder.customerId,
              customerName: purchaseOrder.customerName,
              id: row.id,
              mappings: [mapping],
              mediaType: row.mediaType,
              originalName: row.originalName,
              sha256: row.sha256,
              sizeBytes: row.sizeBytes,
              storageKey: row.storageKey,
            });
          }
        }
        sourceSnapshots.push(
          ...[...sourceById.values()]
            .map((source) => ({
              ...source,
              mappings: [...source.mappings].sort(
                (left, right) =>
                  left.batchNumber.localeCompare(right.batchNumber, undefined, {
                    numeric: true,
                  }) || left.version - right.version,
              ),
            }))
            .sort((left, right) => left.sha256.localeCompare(right.sha256)),
        );
      }

      const businessTemplate = ![
        "internal-progress-v1",
        "customer-progress-v1",
      ].includes(input.templateKey);
      const businessPreflight = businessTemplate
        ? preflightBusinessDocument(
            input.templateKey as Exclude<
              DocumentTemplateKey,
              "internal-progress-v1" | "customer-progress-v1"
            >,
            snapshots.map((purchaseOrder) => ({
              customerId: purchaseOrder.customerId,
              destinationCountry: purchaseOrder.destinationCountry,
              documentData: purchaseOrder.documentData ?? {},
              id: purchaseOrder.id,
              orderedQuantity: purchaseOrder.orderedQuantity,
              state: purchaseOrder.state,
            })),
          )
        : { issues: [], ready: true };
      const sourcePreflight =
        input.templateKey === "source-archive-v1"
          ? preflightSourceArchiveFiles(
              ids,
              new Set(
                sourceSnapshots.flatMap(({ mappings }) =>
                  mappings.map(({ purchaseOrderId }) => purchaseOrderId),
                ),
              ),
              sourceSnapshots.reduce(
                (total, { sizeBytes }) => total + sizeBytes,
                0,
              ),
              1024 * 1024 * 1024,
            )
          : { issues: [], ready: true };
      const preflight = {
        issues: [...businessPreflight.issues, ...sourcePreflight.issues],
        ready: businessPreflight.ready && sourcePreflight.ready,
      };
      if (!preflight.ready) throw new DocumentPreflightError(preflight.issues);

      const [batch] = await transaction
        .insert(generationBatches)
        .values({
          customerId: singleCustomerTemplate ? customerScope[0] : null,
          customerScope,
          dataCutoffAt: now,
          filterSnapshot: {
            filters: input.filters,
            purchaseOrders: snapshots,
            sourceFiles: sourceSnapshots,
          },
          requestedBy: actor.id,
          state: "queued",
          templateId: template.id,
          validationResult: {
            customerCount: customerScope.length,
            purchaseOrderCount: snapshots.length,
            issues: preflight.issues,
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
        customerId: singleCustomerTemplate ? customerScope[0] : null,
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
    sourceFiles: readonly DocumentSourceFileSnapshot[];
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
    const templateKey = documentTemplateKeySchema.safeParse(record.templateKey);
    if (!templateKey.success) throw new DocumentTemplateNotFoundError();
    return {
      dataCutoffAt: record.dataCutoffAt,
      purchaseOrders:
        purchaseOrders as unknown as readonly DocumentPurchaseOrderSnapshot[],
      sourceFiles: Array.isArray(record.filterSnapshot.sourceFiles)
        ? (record.filterSnapshot
            .sourceFiles as unknown as readonly DocumentSourceFileSnapshot[])
        : [],
      templateKey: templateKey.data,
    };
  }

  async markProcessing(id: string, fence?: JobExecutionFence): Promise<void> {
    await this.database.transaction(async (transaction) => {
      if (fence) await assertJobExecution(transaction, fence);
      const [record] = await transaction
        .update(generationBatches)
        .set({ state: "processing" })
        .where(eq(generationBatches.id, id))
        .returning({ id: generationBatches.id });
      if (!record) throw new GenerationBatchNotFoundError();
    });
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
    fence?: JobExecutionFence,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      if (fence) await assertJobExecution(transaction, fence);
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
    queuedBatchId?: string,
    fence?: JobExecutionFence,
  ) {
    if (input.comments.length === 0) {
      throw new CommentImportValidationError("没有填写 New Comments。");
    }
    const batchIds = [...new Set(input.comments.map(({ batchId }) => batchId))];
    if (batchIds.length !== 1) {
      throw new CommentImportValidationError("工作簿包含多个导出批次。");
    }
    return this.database.transaction(async (transaction) => {
      if (fence) await assertJobExecution(transaction, fence);
      const [duplicate] = await transaction
        .select({
          id: commentImportBatches.id,
          result: commentImportBatches.result,
        })
        .from(commentImportBatches)
        .where(eq(commentImportBatches.sha256, input.sha256))
        .limit(1);
      if (duplicate) {
        if (queuedBatchId && duplicate.id === queuedBatchId) {
          // The Worker is completing the batch created by the upload request.
        } else {
          return {
            duplicate: true,
            id: duplicate.id,
            importedCount:
              typeof duplicate.result.importedCount === "number"
                ? duplicate.result.importedCount
                : 0,
          };
        }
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
      const [importBatch] = queuedBatchId
        ? await transaction
            .update(commentImportBatches)
            .set({
              completedAt: new Date(),
              failureMessage: null,
              generationBatchId,
              result: { importedCount: input.comments.length },
              state: "completed",
            })
            .where(eq(commentImportBatches.id, queuedBatchId))
            .returning({ id: commentImportBatches.id })
        : await transaction
            .insert(commentImportBatches)
            .values({
              completedAt: new Date(),
              generationBatchId,
              importedBy: actor.id,
              originalName: input.originalName,
              result: { importedCount: input.comments.length },
              sha256: input.sha256,
              sizeBytes: input.sizeBytes,
              state: "completed",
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

  async queueCommentImport(
    input: {
      originalName: string;
      sha256: string;
      sizeBytes: number;
      storageKey: string;
    },
    actor: DocumentActor,
  ) {
    return this.database.transaction(async (transaction) => {
      const [existing] = await transaction
        .select({
          id: commentImportBatches.id,
          result: commentImportBatches.result,
          state: commentImportBatches.state,
        })
        .from(commentImportBatches)
        .where(eq(commentImportBatches.sha256, input.sha256))
        .limit(1);
      if (existing) {
        return { ...existing, duplicate: true };
      }
      const [created] = await transaction
        .insert(commentImportBatches)
        .values({
          importedBy: actor.id,
          originalName: input.originalName,
          sha256: input.sha256,
          sizeBytes: input.sizeBytes,
          state: "queued",
          storageKey: input.storageKey,
        })
        .onConflictDoNothing({ target: commentImportBatches.sha256 })
        .returning({ id: commentImportBatches.id });
      if (!created) {
        const [winner] = await transaction
          .select({
            id: commentImportBatches.id,
            result: commentImportBatches.result,
            state: commentImportBatches.state,
          })
          .from(commentImportBatches)
          .where(eq(commentImportBatches.sha256, input.sha256))
          .limit(1);
        if (!winner) throw new Error("Comment import race has no winner");
        return { ...winner, duplicate: true };
      }
      await transaction.insert(jobs).values({
        maxAttempts: 3,
        payload: { commentImportBatchId: created.id },
        type: "import_customer_comments",
      });
      await transaction.insert(auditEvents).values({
        action: "comments.import_queued",
        actorId: actor.id,
        entityId: created.id,
        entityType: "comment_import_batch",
        newValue: {
          originalName: input.originalName,
          sizeBytes: input.sizeBytes,
        },
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
      return { duplicate: false, id: created.id, result: {}, state: "queued" };
    });
  }

  async findCommentImport(id: string) {
    const [record] = await this.database
      .select()
      .from(commentImportBatches)
      .where(eq(commentImportBatches.id, id))
      .limit(1);
    return record ?? null;
  }

  async markCommentImportProcessing(
    id: string,
    fence?: JobExecutionFence,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      if (fence) await assertJobExecution(transaction, fence);
      const [record] = await transaction
        .update(commentImportBatches)
        .set({ failureMessage: null, state: "processing" })
        .where(
          and(
            eq(commentImportBatches.id, id),
            inArray(commentImportBatches.state, ["queued", "processing"]),
          ),
        )
        .returning({ id: commentImportBatches.id });
      if (!record) {
        throw new CommentImportValidationError("批注导入任务不可用。");
      }
    });
  }

  async markCommentImportFailed(id: string, message: string): Promise<void> {
    await this.database
      .update(commentImportBatches)
      .set({
        completedAt: new Date(),
        failureMessage: message.slice(0, 4_000),
        state: "failed",
      })
      .where(eq(commentImportBatches.id, id));
  }
}
