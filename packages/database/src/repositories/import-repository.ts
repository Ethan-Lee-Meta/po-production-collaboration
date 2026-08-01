import { and, desc, eq, lt, or } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { customers } from "../schema/customers.js";
import { jobs } from "../schema/jobs.js";
import { sourceFiles } from "../schema/purchase-orders.js";

export class DuplicateSourceFileError extends Error {
  constructor(readonly sourceFileId: string | null) {
    super("An identical source file has already been imported.");
    this.name = "DuplicateSourceFileError";
  }
}

export class ImportCustomerNotFoundError extends Error {}
export class SourceFileNotFoundError extends Error {}

export interface QueueSourceFileInput {
  customerId?: string | undefined;
  sha256: string;
  originalName: string;
  storedName: string;
  storageKey: string;
  mediaType: string;
  sizeBytes: number;
}

export interface ImportActor {
  id: string;
  requestId: string;
  sourceClient: string;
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

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }
  return "cause" in error ? postgresErrorCode(error.cause) : undefined;
}

export class ImportRepository {
  constructor(private readonly database: Database) {}

  async findById(id: string) {
    const [record] = await this.database
      .select(sourceFileSelection)
      .from(sourceFiles)
      .leftJoin(customers, eq(sourceFiles.customerId, customers.id))
      .where(eq(sourceFiles.id, id))
      .limit(1);
    return record ?? null;
  }

  async findByHash(sha256: string) {
    const [record] = await this.database
      .select({ id: sourceFiles.id })
      .from(sourceFiles)
      .where(eq(sourceFiles.sha256, sha256))
      .limit(1);
    return record ?? null;
  }

  async listStorageKeys(): Promise<ReadonlySet<string>> {
    const records = await this.database
      .select({ storageKey: sourceFiles.storageKey })
      .from(sourceFiles);
    return new Set(records.map(({ storageKey }) => storageKey));
  }

  async list(options: {
    customerId?: string | undefined;
    state?:
      | "uploaded"
      | "queued"
      | "processing"
      | "review"
      | "accepted"
      | "rejected"
      | undefined;
    cursor?: { createdAt: Date; id: string } | undefined;
    limit: number;
  }) {
    const cursorCondition = options.cursor
      ? or(
          lt(sourceFiles.createdAt, options.cursor.createdAt),
          and(
            eq(sourceFiles.createdAt, options.cursor.createdAt),
            lt(sourceFiles.id, options.cursor.id),
          ),
        )
      : undefined;
    const customerCondition = options.customerId
      ? eq(sourceFiles.customerId, options.customerId)
      : undefined;
    const stateCondition = options.state
      ? eq(sourceFiles.state, options.state)
      : undefined;
    const conditions = [
      customerCondition,
      stateCondition,
      cursorCondition,
    ].filter((condition) => condition !== undefined);
    return this.database
      .select(sourceFileSelection)
      .from(sourceFiles)
      .leftJoin(customers, eq(sourceFiles.customerId, customers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(sourceFiles.createdAt), desc(sourceFiles.id))
      .limit(options.limit + 1);
  }

  async queue(input: QueueSourceFileInput, actor: ImportActor) {
    let queued: { jobId: string; sourceFileId: string };
    try {
      queued = await this.database.transaction(async (transaction) => {
        if (input.customerId) {
          const [customer] = await transaction
            .select({ id: customers.id })
            .from(customers)
            .where(eq(customers.id, input.customerId))
            .limit(1);
          if (!customer) {
            throw new ImportCustomerNotFoundError();
          }
        }

        const [sourceFile] = await transaction
          .insert(sourceFiles)
          .values({
            ...input,
            customerId: input.customerId,
            state: "queued",
            uploadedBy: actor.id,
          })
          .returning({ id: sourceFiles.id });
        if (!sourceFile) {
          throw new Error("Source-file insert did not return a record");
        }
        const [job] = await transaction
          .insert(jobs)
          .values({
            type: "parse_source_file",
            payload: { sourceFileId: sourceFile.id },
          })
          .returning({ id: jobs.id });
        if (!job) {
          throw new Error("Import-job insert did not return a record");
        }
        await transaction.insert(auditEvents).values({
          customerId: input.customerId,
          actorId: actor.id,
          action: "source_file.queued",
          entityType: "source_file",
          entityId: sourceFile.id,
          newValue: {
            originalName: input.originalName,
            mediaType: input.mediaType,
            sha256: input.sha256,
            sizeBytes: input.sizeBytes,
          },
          requestId: actor.requestId,
          sourceClient: actor.sourceClient,
        });
        return { jobId: job.id, sourceFileId: sourceFile.id };
      });
    } catch (error) {
      if (postgresErrorCode(error) === "23505") {
        const existing = await this.findByHash(input.sha256);
        throw new DuplicateSourceFileError(existing?.id ?? null);
      }
      throw error;
    }

    const sourceFile = await this.findById(queued.sourceFileId);
    if (!sourceFile) {
      throw new SourceFileNotFoundError();
    }
    return { jobId: queued.jobId, sourceFile };
  }

  async markProcessing(id: string): Promise<void> {
    const [record] = await this.database
      .update(sourceFiles)
      .set({ state: "processing", updatedAt: new Date() })
      .where(eq(sourceFiles.id, id))
      .returning({ id: sourceFiles.id });
    if (!record) {
      throw new SourceFileNotFoundError();
    }
  }

  async markReview(
    id: string,
    result: {
      parserKey: string;
      parserVersion: string;
      metadata: Record<string, unknown>;
    },
  ): Promise<void> {
    const [record] = await this.database
      .update(sourceFiles)
      .set({
        state: "review",
        parserKey: result.parserKey,
        parserVersion: result.parserVersion,
        metadata: result.metadata,
        updatedAt: new Date(),
      })
      .where(eq(sourceFiles.id, id))
      .returning({ id: sourceFiles.id });
    if (!record) {
      throw new SourceFileNotFoundError();
    }
  }

  async markRejected(id: string, message: string): Promise<void> {
    const current = await this.findById(id);
    if (!current) {
      throw new SourceFileNotFoundError();
    }
    await this.database
      .update(sourceFiles)
      .set({
        state: "rejected",
        metadata: { ...current.metadata, failureMessage: message },
        updatedAt: new Date(),
      })
      .where(eq(sourceFiles.id, id));
  }
}
