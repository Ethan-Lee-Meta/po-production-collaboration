import { and, desc, eq, lt, or, sql, type SQL } from "drizzle-orm";

import type { Database } from "../client.js";
import { customers } from "../schema/customers.js";
import {
  documentTemplates,
  generatedFiles,
  generationBatches,
} from "../schema/documents.js";
import { sourceFiles } from "../schema/purchase-orders.js";

export interface DescendingRecordCursor {
  createdAt: Date;
  id: string;
}

export interface ImportRecordPageOptions {
  customerId?: string | undefined;
  state?:
    | "uploaded"
    | "queued"
    | "processing"
    | "review"
    | "accepted"
    | "rejected"
    | undefined;
  cursor?: DescendingRecordCursor | undefined;
  limit: number;
}

export interface DocumentRecordPageOptions {
  cursor?: DescendingRecordCursor | undefined;
  limit: number;
}

const sourceFileSelection = {
  id: sourceFiles.id,
  customerId: sourceFiles.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  purchaseOrderId: sourceFiles.purchaseOrderId,
  sha256: sourceFiles.sha256,
  originalName: sourceFiles.originalName,
  storedName: sourceFiles.storedName,
  storageKey: sourceFiles.storageKey,
  mediaType: sourceFiles.mediaType,
  sizeBytes: sourceFiles.sizeBytes,
  state: sourceFiles.state,
  parserKey: sourceFiles.parserKey,
  parserVersion: sourceFiles.parserVersion,
  metadata: sourceFiles.metadata,
  uploadedBy: sourceFiles.uploadedBy,
  createdAt: sourceFiles.createdAt,
  updatedAt: sourceFiles.updatedAt,
};

const generationBatchSelection = {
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

function importCursorCondition(
  cursor: DescendingRecordCursor | undefined,
): SQL | undefined {
  if (!cursor) return undefined;
  return or(
    lt(sourceFiles.createdAt, cursor.createdAt),
    and(
      eq(sourceFiles.createdAt, cursor.createdAt),
      lt(sourceFiles.id, cursor.id),
    ),
  );
}

function documentCursorCondition(
  cursor: DescendingRecordCursor | undefined,
): SQL | undefined {
  if (!cursor) return undefined;
  return or(
    lt(generationBatches.createdAt, cursor.createdAt),
    and(
      eq(generationBatches.createdAt, cursor.createdAt),
      lt(generationBatches.id, cursor.id),
    ),
  );
}

export class RecordListPaginationRepository {
  constructor(private readonly database: Database) {}

  async listImports(options: ImportRecordPageOptions) {
    const baseConditions = [
      options.customerId
        ? eq(sourceFiles.customerId, options.customerId)
        : undefined,
      options.state ? eq(sourceFiles.state, options.state) : undefined,
    ].filter((condition): condition is SQL => condition !== undefined);
    const pageConditions = [...baseConditions];
    const cursorCondition = importCursorCondition(options.cursor);
    if (cursorCondition) pageConditions.push(cursorCondition);

    const [rows, totals] = await Promise.all([
      this.database
        .select(sourceFileSelection)
        .from(sourceFiles)
        .leftJoin(customers, eq(sourceFiles.customerId, customers.id))
        .where(pageConditions.length > 0 ? and(...pageConditions) : undefined)
        .orderBy(desc(sourceFiles.createdAt), desc(sourceFiles.id))
        .limit(options.limit + 1),
      this.database
        .select({ total: sql<number>`count(*)::int` })
        .from(sourceFiles)
        .where(baseConditions.length > 0 ? and(...baseConditions) : undefined),
    ]);

    return this.page(rows, totals[0]?.total ?? 0, options.limit);
  }

  async listDocuments(options: DocumentRecordPageOptions) {
    const cursorCondition = documentCursorCondition(options.cursor);
    const [rows, totals] = await Promise.all([
      this.database
        .select(generationBatchSelection)
        .from(generationBatches)
        .innerJoin(
          documentTemplates,
          eq(generationBatches.templateId, documentTemplates.id),
        )
        .leftJoin(
          generatedFiles,
          eq(generatedFiles.generationBatchId, generationBatches.id),
        )
        .where(cursorCondition)
        .orderBy(desc(generationBatches.createdAt), desc(generationBatches.id))
        .limit(options.limit + 1),
      this.database
        .select({ total: sql<number>`count(*)::int` })
        .from(generationBatches),
    ]);

    return this.page(rows, totals[0]?.total ?? 0, options.limit);
  }

  private page<
    T extends {
      createdAt: Date;
      id: string;
    },
  >(rows: T[], total: number, limit: number) {
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        hasMore && last
          ? {
              createdAt: last.createdAt,
              id: last.id,
            }
          : null,
      total,
    };
  }
}
