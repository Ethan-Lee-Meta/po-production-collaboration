import {
  type ImportReviewDraft,
  importReviewDraftSchema,
} from "@po-flow/contracts";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";

import type { Database } from "../client.js";
import { ProgressRepository } from "./progress-repository.js";
import { auditEvents } from "../schema/audit.js";
import { customers } from "../schema/customers.js";
import { jobs } from "../schema/jobs.js";
import {
  purchaseOrders,
  purchaseOrderVersions,
  sourceFiles,
} from "../schema/purchase-orders.js";
import {
  purchaseOrderFingerprint,
  purchaseOrderSnapshot,
} from "./purchase-order-versioning.js";
import { isTestPurchaseOrderExtraData } from "./test-purchase-order-deletion-repository.js";
import { TranslationRepository } from "./translation-repository.js";
import {
  assertJobExecution,
  type JobExecutionFence,
} from "./job-repository.js";

export class DuplicateSourceFileError extends Error {
  constructor(readonly sourceFileId: string | null) {
    super("An identical source file has already been imported.");
    this.name = "DuplicateSourceFileError";
  }
}

export class ImportCustomerNotFoundError extends Error {}
export class SourceFileNotFoundError extends Error {}
export class ImportReviewStateError extends Error {}
export class ImportReviewMismatchError extends Error {}
export class ImportMixedCustomerError extends Error {}
export class ImportCustomerMismatchError extends Error {}
export class ImportCancelledPurchaseOrderError extends Error {}
export class ImportPurchaseOrderConflictError extends Error {}
export class ImportBatchNumberConflictError extends Error {}
export class ImportTestFlagForbiddenError extends Error {}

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
  isAdmin?: boolean;
}

export interface AcceptImportReviewInput {
  drafts: readonly ImportReviewDraft[];
  reason: string;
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

function parsedDraftKeys(metadata: Record<string, unknown>): readonly string[] {
  if (!Array.isArray(metadata.drafts)) {
    return [];
  }
  return metadata.drafts.flatMap((draft) => {
    if (
      typeof draft === "object" &&
      draft !== null &&
      "draftKey" in draft &&
      typeof draft.draftKey === "string"
    ) {
      return [draft.draftKey];
    }
    return [];
  });
}

function fieldSources(
  sourceFile: typeof sourceFiles.$inferSelect,
  draftKey: string,
): Record<string, unknown> {
  const fields = Array.isArray(sourceFile.metadata.fields)
    ? sourceFile.metadata.fields.filter((field) => {
        if (typeof field !== "object" || field === null) return false;
        if (!("groupKey" in field)) return true;
        return field.groupKey === draftKey;
      })
    : [];
  return {
    fields,
    parserKey: sourceFile.parserKey,
    parserVersion: sourceFile.parserVersion,
    sourceFileId: sourceFile.id,
  };
}

export class ImportRepository {
  private readonly translations: TranslationRepository;

  constructor(private readonly database: Database) {
    this.translations = new TranslationRepository(database);
  }

  async batchNumberContext(
    drafts: readonly {
      customerCode?: string | undefined;
      poNumber?: string | undefined;
    }[],
  ) {
    const next = await this.database.execute<{ next: string }>(
      sql`select (coalesce(max(substring(${purchaseOrders.batchNumber} from 2)::bigint), 0) + 1)::text as next from ${purchaseOrders}`,
    );
    const codes = [
      ...new Set(
        drafts.flatMap((d) => (d.customerCode ? [d.customerCode] : [])),
      ),
    ];
    const numbers = [
      ...new Set(drafts.flatMap((d) => (d.poNumber ? [d.poNumber] : []))),
    ];
    const rows =
      codes.length && numbers.length
        ? await this.database
            .select({
              customerCode: customers.code,
              poNumber: purchaseOrders.poNumber,
              batchNumber: purchaseOrders.batchNumber,
            })
            .from(purchaseOrders)
            .innerJoin(customers, eq(customers.id, purchaseOrders.customerId))
            .where(
              and(
                inArray(customers.code, codes),
                inArray(purchaseOrders.poNumber, numbers),
              ),
            )
        : [];
    return {
      nextBatchNumber: `K${next[0]?.next ?? "1"}`,
      existingOrders: rows.filter((row) =>
        drafts.some(
          (d) =>
            d.customerCode === row.customerCode && d.poNumber === row.poNumber,
        ),
      ),
    };
  }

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

  async resolveCustomerReferences(
    references: readonly string[],
  ): Promise<{ code: string; id: string } | null> {
    const normalizedReferences = new Set(
      references
        .map((value) => value.trim().replace(/\s+/g, " ").toLowerCase())
        .filter(Boolean),
    );
    if (normalizedReferences.size === 0) return null;
    const activeCustomers = await this.database
      .select({
        aliases: customers.aliases,
        code: customers.code,
        id: customers.id,
        name: customers.name,
      })
      .from(customers)
      .where(eq(customers.active, true));
    const matches = activeCustomers.filter((customer) =>
      [customer.code, customer.name, ...customer.aliases].some((value) =>
        normalizedReferences.has(
          value.trim().replace(/\s+/g, " ").toLowerCase(),
        ),
      ),
    );
    const match = matches.length === 1 ? matches[0] : undefined;
    return match ? { code: match.code, id: match.id } : null;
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

  async markProcessing(id: string, fence?: JobExecutionFence): Promise<void> {
    await this.database.transaction(async (transaction) => {
      if (fence) await assertJobExecution(transaction, fence);
      const [record] = await transaction
        .update(sourceFiles)
        .set({ state: "processing", updatedAt: new Date() })
        .where(eq(sourceFiles.id, id))
        .returning({ id: sourceFiles.id });
      if (!record) throw new SourceFileNotFoundError();
    });
  }

  async markReview(
    id: string,
    result: {
      parserKey: string;
      parserVersion: string;
      metadata: Record<string, unknown>;
      customerCode?: string | undefined;
      customerReferences?: readonly string[] | undefined;
    },
    fence?: JobExecutionFence,
  ): Promise<void> {
    const parsedDrafts = importReviewDraftSchema
      .array()
      .safeParse(result.metadata.drafts);
    const metadata = parsedDrafts.success
      ? {
          ...result.metadata,
          drafts: await this.translations.translateDrafts(parsedDrafts.data),
        }
      : result.metadata;
    const customerMatch = await this.resolveCustomerReferences([
      ...(result.customerCode ? [result.customerCode] : []),
      ...(result.customerReferences ?? []),
    ]);

    await this.database.transaction(async (transaction) => {
      if (fence) await assertJobExecution(transaction, fence);
      const [sourceFile] = await transaction
        .select({ customerId: sourceFiles.customerId })
        .from(sourceFiles)
        .where(eq(sourceFiles.id, id))
        .limit(1);
      if (!sourceFile) {
        throw new SourceFileNotFoundError();
      }

      let customerId = sourceFile.customerId;
      customerId ??= customerMatch?.id ?? null;

      const [record] = await transaction
        .update(sourceFiles)
        .set({
          customerId,
          state: "review",
          parserKey: result.parserKey,
          parserVersion: result.parserVersion,
          metadata,
          updatedAt: new Date(),
        })
        .where(eq(sourceFiles.id, id))
        .returning({ id: sourceFiles.id });
      if (!record) {
        throw new SourceFileNotFoundError();
      }
    });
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

  async acceptReview(
    id: string,
    input: AcceptImportReviewInput,
    actor: ImportActor,
  ) {
    if (
      !actor.isAdmin &&
      input.drafts.some((draft) =>
        isTestPurchaseOrderExtraData(draft.extraData),
      )
    ) {
      throw new ImportTestFlagForbiddenError();
    }
    const translatedInput: AcceptImportReviewInput = {
      ...input,
      drafts: await this.translations.translateDrafts(input.drafts),
    };
    let purchaseOrderIds: string[];
    try {
      purchaseOrderIds = await this.database.transaction(
        async (transaction) => {
          const [sourceFile] = await transaction
            .select()
            .from(sourceFiles)
            .where(eq(sourceFiles.id, id))
            .for("update")
            .limit(1);
          if (!sourceFile) {
            throw new SourceFileNotFoundError();
          }
          if (sourceFile.state !== "review") {
            throw new ImportReviewStateError();
          }

          const expectedKeys = [...parsedDraftKeys(sourceFile.metadata)].sort();
          const submittedKeys = translatedInput.drafts.map(
            ({ draftKey }) => draftKey,
          );
          if (
            expectedKeys.length !== submittedKeys.length ||
            new Set(submittedKeys).size !== submittedKeys.length ||
            [...submittedKeys]
              .sort()
              .some((key, index) => key !== expectedKeys[index])
          ) {
            throw new ImportReviewMismatchError();
          }

          const customerCodes = [
            ...new Set(
              translatedInput.drafts.map(({ customerCode }) => customerCode),
            ),
          ];
          if (customerCodes.length !== 1) {
            throw new ImportMixedCustomerError();
          }
          const customerRows = await transaction
            .select({ code: customers.code, id: customers.id })
            .from(customers)
            .where(inArray(customers.code, customerCodes));
          const customer = customerRows[0];
          if (!customer) {
            throw new ImportCustomerNotFoundError();
          }
          if (sourceFile.customerId && sourceFile.customerId !== customer.id) {
            throw new ImportCustomerMismatchError();
          }

          const identities = translatedInput.drafts.map(
            ({ poNumber }) => `${customer.id}:${poNumber}`,
          );
          if (new Set(identities).size !== identities.length) {
            throw new ImportReviewMismatchError();
          }

          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtext('po-flow-batch-number'))`,
          );
          const nextBatchResult = await transaction.execute<{ next: string }>(
            sql`select (coalesce(max(substring(${purchaseOrders.batchNumber} from 2)::bigint), 0) + 1)::text as next from ${purchaseOrders}`,
          );
          let nextBatch = BigInt(nextBatchResult[0]?.next ?? "1");
          const requestedBatches = translatedInput.drafts.flatMap((d) =>
            d.batchNumber ? [d.batchNumber] : [],
          );
          if (new Set(requestedBatches).size !== requestedBatches.length) {
            throw new ImportBatchNumberConflictError(
              "核对表中的 K 批号重复，请修改后重新导入。",
            );
          }
          const reservedBatches = new Set(requestedBatches);
          const acceptedIds: string[] = [];

          for (const draft of translatedInput.drafts) {
            const [current] = await transaction
              .select()
              .from(purchaseOrders)
              .where(
                and(
                  eq(purchaseOrders.customerId, customer.id),
                  eq(purchaseOrders.poNumber, draft.poNumber),
                ),
              )
              .for("update")
              .limit(1);
            if (current?.state === "cancelled") {
              throw new ImportCancelledPurchaseOrderError();
            }
            if (
              current &&
              draft.batchNumber &&
              draft.batchNumber !== current.batchNumber
            ) {
              throw new ImportBatchNumberConflictError(
                `合同 ${current.poNumber} 已存在，须保留原批号 ${current.batchNumber}。请重新核对。`,
              );
            }
            const values = {
              colorOriginal: draft.colorOriginal ?? null,
              colorZh: draft.colorZh?.trim() || "",
              currency: draft.currency ?? null,
              customerStyle: draft.customerStyle,
              descriptionOriginal: draft.descriptionOriginal ?? null,
              descriptionZh: draft.descriptionZh?.trim() || "",
              destinationAddress: draft.destinationAddress ?? null,
              destinationCountry: draft.destinationCountry,
              exFactoryDate: draft.exFactoryDate ?? null,
              extraData: draft.extraData ?? {},
              freightMethodOriginal: draft.freightMethodOriginal ?? null,
              freightMethodZh: draft.freightMethodZh ?? null,
              orderDate: draft.orderDate ?? null,
              orderedQuantity: draft.orderedQuantity,
              unitPrice:
                draft.unitPrice === null || draft.unitPrice === undefined
                  ? null
                  : String(draft.unitPrice),
            };

            if (current) {
              const [updated] = await transaction
                .update(purchaseOrders)
                .set({
                  ...values,
                  currentVersion: current.currentVersion + 1,
                  rowVersion: current.rowVersion + 1,
                  updatedAt: new Date(),
                })
                .where(eq(purchaseOrders.id, current.id))
                .returning();
              if (!updated) {
                throw new Error("Imported PO update did not return a record");
              }
              const oldSnapshot = purchaseOrderSnapshot(current);
              const synchronized = await new ProgressRepository(
                this.database,
              ).synchronizeOrderedQuantity(
                transaction,
                current,
                updated,
                actor,
                translatedInput.reason,
              );
              const nextSnapshot = purchaseOrderSnapshot(synchronized);
              await transaction.insert(purchaseOrderVersions).values({
                changeReason: translatedInput.reason,
                createdBy: actor.id,
                fieldSources: fieldSources(sourceFile, draft.draftKey),
                purchaseOrderId: current.id,
                semanticFingerprint: purchaseOrderFingerprint(nextSnapshot),
                snapshot: nextSnapshot,
                sourceFileId: sourceFile.id,
                version: updated.currentVersion,
              });
              await transaction.insert(auditEvents).values({
                action: "purchase_order.import_revision",
                actorId: actor.id,
                customerId: customer.id,
                entityId: current.id,
                entityType: "purchase_order",
                newValue: nextSnapshot,
                oldValue: oldSnapshot,
                purchaseOrderId: current.id,
                reason: translatedInput.reason,
                requestId: actor.requestId,
                sourceClient: actor.sourceClient,
              });
              acceptedIds.push(current.id);
              continue;
            }

            while (reservedBatches.has(`K${nextBatch}`)) nextBatch += 1n;
            const batchNumber = draft.batchNumber ?? `K${nextBatch++}`;
            const [occupied] = await transaction
              .select({ id: purchaseOrders.id })
              .from(purchaseOrders)
              .where(eq(purchaseOrders.batchNumber, batchNumber))
              .limit(1);
            if (occupied) {
              throw new ImportBatchNumberConflictError(
                `批号 ${batchNumber} 已被占用，请修改批号或刷新自动编号后重试。`,
              );
            }
            const [created] = await transaction
              .insert(purchaseOrders)
              .values({
                ...values,
                batchNumber,
                createdBy: actor.id,
                customerId: customer.id,
                poNumber: draft.poNumber,
                state: "review",
              })
              .returning();
            if (!created) {
              throw new Error("Imported PO insert did not return a record");
            }
            const createdSnapshot = purchaseOrderSnapshot(created);
            await transaction.insert(purchaseOrderVersions).values({
              changeReason: translatedInput.reason,
              createdBy: actor.id,
              fieldSources: fieldSources(sourceFile, draft.draftKey),
              purchaseOrderId: created.id,
              semanticFingerprint: purchaseOrderFingerprint(createdSnapshot),
              snapshot: createdSnapshot,
              sourceFileId: sourceFile.id,
              version: 1,
            });
            await transaction.insert(auditEvents).values({
              action: "purchase_order.import_created",
              actorId: actor.id,
              customerId: customer.id,
              entityId: created.id,
              entityType: "purchase_order",
              newValue: createdSnapshot,
              purchaseOrderId: created.id,
              reason: translatedInput.reason,
              requestId: actor.requestId,
              sourceClient: actor.sourceClient,
            });
            acceptedIds.push(created.id);
          }

          const acceptedAt = new Date();
          await transaction
            .update(sourceFiles)
            .set({
              customerId: customer.id,
              metadata: {
                ...sourceFile.metadata,
                acceptedAt: acceptedAt.toISOString(),
                acceptedDrafts: translatedInput.drafts,
                purchaseOrderIds: acceptedIds,
              },
              purchaseOrderId: acceptedIds.length === 1 ? acceptedIds[0] : null,
              state: "accepted",
              updatedAt: acceptedAt,
            })
            .where(eq(sourceFiles.id, sourceFile.id));
          await transaction.insert(auditEvents).values({
            action: "source_file.accepted",
            actorId: actor.id,
            customerId: customer.id,
            entityId: sourceFile.id,
            entityType: "source_file",
            newValue: { purchaseOrderIds: acceptedIds },
            reason: translatedInput.reason,
            requestId: actor.requestId,
            sourceClient: actor.sourceClient,
          });
          return acceptedIds;
        },
      );
    } catch (error) {
      if (postgresErrorCode(error) === "23505") {
        throw new ImportPurchaseOrderConflictError();
      }
      throw error;
    }

    const sourceFile = await this.findById(id);
    if (!sourceFile) {
      throw new SourceFileNotFoundError();
    }
    return { purchaseOrderIds, sourceFile };
  }
}
