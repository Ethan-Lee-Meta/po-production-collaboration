import { desc, eq, inArray, or } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import {
  documentTemplates,
  generatedFiles,
  generationBatches,
  generationPurchaseOrders,
} from "../schema/documents.js";
import { users } from "../schema/identity.js";
import {
  purchaseOrders,
  purchaseOrderVersions,
  sourceFiles,
} from "../schema/purchase-orders.js";

export interface PurchaseOrderInsightsAccess {
  includeGeneratedFiles: boolean;
  includeSourceFiles: boolean;
}

export function changedSnapshotFields(
  previous: Record<string, unknown> | null | undefined,
  next: Record<string, unknown>,
): string[] {
  if (!previous) return [];
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  return [...keys]
    .filter(
      (key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key]),
    )
    .sort();
}

export class PurchaseOrderInsightsRepository {
  constructor(private readonly database: Database) {}

  async findByPurchaseOrderId(
    purchaseOrderId: string,
    access: PurchaseOrderInsightsAccess,
  ) {
    const [purchaseOrder] = await this.database
      .select({
        currentVersion: purchaseOrders.currentVersion,
        id: purchaseOrders.id,
      })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, purchaseOrderId))
      .limit(1);
    if (!purchaseOrder) return null;

    const versionRowsDescending = await this.database
      .select({
        changeReason: purchaseOrderVersions.changeReason,
        createdAt: purchaseOrderVersions.createdAt,
        createdBy: purchaseOrderVersions.createdBy,
        createdByName: users.displayName,
        snapshot: purchaseOrderVersions.snapshot,
        sourceFileId: purchaseOrderVersions.sourceFileId,
        sourceFileName: sourceFiles.originalName,
        version: purchaseOrderVersions.version,
      })
      .from(purchaseOrderVersions)
      .leftJoin(users, eq(purchaseOrderVersions.createdBy, users.id))
      .leftJoin(
        sourceFiles,
        eq(purchaseOrderVersions.sourceFileId, sourceFiles.id),
      )
      .where(eq(purchaseOrderVersions.purchaseOrderId, purchaseOrderId))
      .orderBy(desc(purchaseOrderVersions.version))
      .limit(100);

    const chronologicalVersions = [...versionRowsDescending].reverse();
    const versionsChronological = chronologicalVersions.map((row, index) => ({
      changeReason: row.changeReason,
      changedFields: changedSnapshotFields(
        chronologicalVersions[index - 1]?.snapshot,
        row.snapshot,
      ),
      createdAt: row.createdAt,
      createdBy: row.createdBy,
      createdByName: row.createdByName,
      sourceFileId: access.includeSourceFiles ? row.sourceFileId : null,
      sourceFileName: access.includeSourceFiles ? row.sourceFileName : null,
      version: row.version,
    }));
    const versions = versionsChronological.reverse();

    const history = await this.database
      .select({
        action: auditEvents.action,
        actorId: auditEvents.actorId,
        actorName: users.displayName,
        createdAt: auditEvents.createdAt,
        entityType: auditEvents.entityType,
        id: auditEvents.id,
        reason: auditEvents.reason,
        sourceClient: auditEvents.sourceClient,
      })
      .from(auditEvents)
      .leftJoin(users, eq(auditEvents.actorId, users.id))
      .where(eq(auditEvents.purchaseOrderId, purchaseOrderId))
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(100);

    const versionSourceFileRows = access.includeSourceFiles
      ? await this.database
          .select({ sourceFileId: purchaseOrderVersions.sourceFileId })
          .from(purchaseOrderVersions)
          .where(eq(purchaseOrderVersions.purchaseOrderId, purchaseOrderId))
          .orderBy(desc(purchaseOrderVersions.version))
          .limit(500)
      : [];
    const versionSourceFileIds = [
      ...new Set(
        versionSourceFileRows
          .map(({ sourceFileId }) => sourceFileId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const relatedSourceFiles = access.includeSourceFiles
      ? await this.database
          .select({
            createdAt: sourceFiles.createdAt,
            id: sourceFiles.id,
            mediaType: sourceFiles.mediaType,
            originalName: sourceFiles.originalName,
            sizeBytes: sourceFiles.sizeBytes,
            state: sourceFiles.state,
            updatedAt: sourceFiles.updatedAt,
            uploadedBy: sourceFiles.uploadedBy,
            uploadedByName: users.displayName,
          })
          .from(sourceFiles)
          .leftJoin(users, eq(sourceFiles.uploadedBy, users.id))
          .where(
            versionSourceFileIds.length > 0
              ? or(
                  eq(sourceFiles.purchaseOrderId, purchaseOrderId),
                  inArray(sourceFiles.id, versionSourceFileIds),
                )
              : eq(sourceFiles.purchaseOrderId, purchaseOrderId),
          )
          .orderBy(desc(sourceFiles.createdAt), desc(sourceFiles.id))
          .limit(50)
      : [];

    const relatedGeneratedFiles = access.includeGeneratedFiles
      ? await this.database
          .select({
            batchId: generationBatches.id,
            batchState: generationBatches.state,
            createdAt: generatedFiles.createdAt,
            fileId: generatedFiles.id,
            filename: generatedFiles.filename,
            mediaType: generatedFiles.mediaType,
            purchaseOrderVersion: generationPurchaseOrders.purchaseOrderVersion,
            sizeBytes: generatedFiles.sizeBytes,
            templateKey: documentTemplates.key,
            templateTitle: documentTemplates.title,
            templateVersion: documentTemplates.version,
          })
          .from(generationPurchaseOrders)
          .innerJoin(
            generationBatches,
            eq(
              generationPurchaseOrders.generationBatchId,
              generationBatches.id,
            ),
          )
          .innerJoin(
            documentTemplates,
            eq(generationBatches.templateId, documentTemplates.id),
          )
          .innerJoin(
            generatedFiles,
            eq(generatedFiles.generationBatchId, generationBatches.id),
          )
          .where(eq(generationPurchaseOrders.purchaseOrderId, purchaseOrderId))
          .orderBy(desc(generatedFiles.createdAt), desc(generatedFiles.id))
          .limit(50)
      : [];

    return {
      currentVersion: purchaseOrder.currentVersion,
      history,
      purchaseOrderId,
      relatedFiles: {
        generatedFiles: relatedGeneratedFiles,
        generatedFilesVisible: access.includeGeneratedFiles,
        sourceFiles: relatedSourceFiles,
        sourceFilesVisible: access.includeSourceFiles,
      },
      versions,
    };
  }
}
