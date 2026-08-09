import {
  type PurchaseOrderDocumentData,
  purchaseOrderDocumentDataSchema,
  type TradeProfileData,
  tradeProfileDataSchema,
  tradeProfileKindSchema,
} from "@po-flow/contracts";
import { applyCustomerProfileSelectionDefaults } from "@po-flow/domain";
import { and, eq, inArray, isNotNull } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import {
  purchaseOrderDocumentData,
  tradeProfiles,
} from "../schema/business-documents.js";
import { customers } from "../schema/customers.js";
import {
  purchaseOrders,
  purchaseOrderVersions,
  sourceFiles,
} from "../schema/purchase-orders.js";
import { CustomerMasterDataRepository } from "./customer-master-data-repository.js";

export class DocumentDataPurchaseOrderNotFoundError extends Error {}
export class DocumentDataConflictError extends Error {}
export class TradeProfileNotFoundError extends Error {}
export class TradeProfileConflictError extends Error {}
export class TradeProfileCustomerScopeError extends Error {}

export interface DocumentDataActor {
  id: string;
  requestId: string;
  sourceClient: string;
}

export interface PurchaseOrderDocumentDataRecord {
  customerId: string;
  data: PurchaseOrderDocumentData;
  purchaseOrderId: string;
  updatedAt: Date | null;
  version: number;
}

type DocumentDataDefaults = {
  [Key in keyof PurchaseOrderDocumentData]?:
    | PurchaseOrderDocumentData[Key]
    | undefined;
};

const EMPTY_DOCUMENT_DATA = purchaseOrderDocumentDataSchema.parse({});

function redactProfileData(data: TradeProfileData): Record<string, unknown> {
  return {
    ...data,
    bankAccountName: data.bankAccountName ? "[REDACTED]" : null,
    bankAccountNumber: data.bankAccountNumber ? "[REDACTED]" : null,
    bankName: data.bankName ? "[REDACTED]" : null,
    swiftCode: data.swiftCode ? "[REDACTED]" : null,
  };
}

function defaultsFromPurchaseOrder(record: {
  currency: string | null;
  unitPrice: string | null;
}): PurchaseOrderDocumentData {
  return purchaseOrderDocumentDataSchema.parse({
    ...EMPTY_DOCUMENT_DATA,
    currency: record.currency,
    unitPrice: record.unitPrice,
  });
}

export class DocumentDataRepository {
  constructor(private readonly database: Database) {}

  private async withCustomerProfileDefaults(
    records: readonly PurchaseOrderDocumentDataRecord[],
  ): Promise<PurchaseOrderDocumentDataRecord[]> {
    if (records.length === 0) return [];
    const customerIds = [
      ...new Set(records.map(({ customerId }) => customerId)),
    ];
    const defaultProfiles = await this.database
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
          inArray(tradeProfiles.customerId, customerIds),
        ),
      );
    const byCustomer = new Map<
      string,
      {
        consigneeProfileId?: string;
        customerProfileId?: string;
        notifyPartyProfileId?: string;
      }
    >();
    for (const profile of defaultProfiles) {
      if (!profile.customerId) continue;
      const defaults = byCustomer.get(profile.customerId) ?? {};
      if (profile.kind === "customer") defaults.customerProfileId = profile.id;
      if (profile.kind === "consignee") {
        defaults.consigneeProfileId = profile.id;
      }
      if (profile.kind === "notify_party") {
        defaults.notifyPartyProfileId = profile.id;
      }
      byCustomer.set(profile.customerId, defaults);
    }
    return records.map((record) => ({
      ...record,
      data: purchaseOrderDocumentDataSchema.parse(
        applyCustomerProfileSelectionDefaults(
          record.data,
          byCustomer.get(record.customerId) ?? {},
        ),
      ),
    }));
  }

  async findByPurchaseOrderId(
    purchaseOrderId: string,
  ): Promise<PurchaseOrderDocumentDataRecord | null> {
    const [row] = await this.database
      .select({
        customerId: purchaseOrders.customerId,
        currency: purchaseOrders.currency,
        unitPrice: purchaseOrders.unitPrice,
        data: purchaseOrderDocumentData.data,
        version: purchaseOrderDocumentData.version,
        updatedAt: purchaseOrderDocumentData.updatedAt,
      })
      .from(purchaseOrders)
      .leftJoin(
        purchaseOrderDocumentData,
        eq(purchaseOrderDocumentData.purchaseOrderId, purchaseOrders.id),
      )
      .where(eq(purchaseOrders.id, purchaseOrderId))
      .limit(1);
    if (!row) return null;
    const [record] = await this.withCustomerProfileDefaults([
      {
        customerId: row.customerId,
        data: row.data ?? defaultsFromPurchaseOrder(row),
        purchaseOrderId,
        updatedAt: row.updatedAt,
        version: row.version ?? 0,
      },
    ]);
    return record ?? null;
  }

  async listByPurchaseOrderIds(
    ids: readonly string[],
  ): Promise<PurchaseOrderDocumentDataRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.database
      .select({
        purchaseOrderId: purchaseOrders.id,
        customerId: purchaseOrders.customerId,
        currency: purchaseOrders.currency,
        unitPrice: purchaseOrders.unitPrice,
        data: purchaseOrderDocumentData.data,
        version: purchaseOrderDocumentData.version,
        updatedAt: purchaseOrderDocumentData.updatedAt,
      })
      .from(purchaseOrders)
      .leftJoin(
        purchaseOrderDocumentData,
        eq(purchaseOrderDocumentData.purchaseOrderId, purchaseOrders.id),
      )
      .where(inArray(purchaseOrders.id, [...ids]));
    return this.withCustomerProfileDefaults(
      rows.map((row) => ({
        customerId: row.customerId,
        data: row.data ?? defaultsFromPurchaseOrder(row),
        purchaseOrderId: row.purchaseOrderId,
        updatedAt: row.updatedAt,
        version: row.version ?? 0,
      })),
    );
  }

  async loadBusinessPurchaseOrders(ids: readonly string[]) {
    if (ids.length === 0) return [];
    const rows = await this.database
      .select({
        customerId: purchaseOrders.customerId,
        destinationCountry: purchaseOrders.destinationCountry,
        currency: purchaseOrders.currency,
        documentData: purchaseOrderDocumentData.data,
        id: purchaseOrders.id,
        orderedQuantity: purchaseOrders.orderedQuantity,
        state: purchaseOrders.state,
        unitPrice: purchaseOrders.unitPrice,
      })
      .from(purchaseOrders)
      .leftJoin(
        purchaseOrderDocumentData,
        eq(purchaseOrderDocumentData.purchaseOrderId, purchaseOrders.id),
      )
      .where(inArray(purchaseOrders.id, [...ids]));
    const records = await this.withCustomerProfileDefaults(
      rows.map(({ currency, documentData, id, unitPrice, ...row }) => ({
        customerId: row.customerId,
        data:
          documentData ?? defaultsFromPurchaseOrder({ currency, unitPrice }),
        purchaseOrderId: id,
        updatedAt: null,
        version: 0,
      })),
    );
    const dataById = new Map(
      records.map(({ data, purchaseOrderId }) => [purchaseOrderId, data]),
    );
    return rows.map(
      ({
        currency: _currency,
        documentData: _data,
        unitPrice: _unitPrice,
        ...row
      }) => ({
        ...row,
        documentData:
          dataById.get(row.id) ??
          defaultsFromPurchaseOrder({
            currency: _currency,
            unitPrice: _unitPrice,
          }),
      }),
    );
  }

  async loadSourceArchiveSelection(ids: readonly string[]) {
    if (ids.length === 0) {
      return { mappedPurchaseOrderIds: new Set<string>(), totalSizeBytes: 0 };
    }
    const rows = await this.database
      .select({
        purchaseOrderId: purchaseOrderVersions.purchaseOrderId,
        sourceFileId: sourceFiles.id,
        sizeBytes: sourceFiles.sizeBytes,
      })
      .from(purchaseOrderVersions)
      .innerJoin(
        sourceFiles,
        eq(purchaseOrderVersions.sourceFileId, sourceFiles.id),
      )
      .where(
        and(
          inArray(purchaseOrderVersions.purchaseOrderId, [...ids]),
          isNotNull(purchaseOrderVersions.sourceFileId),
        ),
      );
    const sourceSizes = new Map<string, number>();
    for (const row of rows) sourceSizes.set(row.sourceFileId, row.sizeBytes);
    return {
      mappedPurchaseOrderIds: new Set(
        rows.map(({ purchaseOrderId }) => purchaseOrderId),
      ),
      totalSizeBytes: [...sourceSizes.values()].reduce(
        (total, sizeBytes) => total + sizeBytes,
        0,
      ),
    };
  }

  async updatePurchaseOrderData(
    purchaseOrderId: string,
    input: {
      data: PurchaseOrderDocumentData;
      expectedVersion: number;
      reason: string;
    },
    actor: DocumentDataActor,
  ): Promise<PurchaseOrderDocumentDataRecord> {
    const parsed = purchaseOrderDocumentDataSchema.parse(input.data);
    await this.database.transaction(async (transaction) => {
      const [purchaseOrder] = await transaction
        .select({
          id: purchaseOrders.id,
          customerId: purchaseOrders.customerId,
        })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, purchaseOrderId))
        .for("update")
        .limit(1);
      if (!purchaseOrder) throw new DocumentDataPurchaseOrderNotFoundError();
      const [current] = await transaction
        .select()
        .from(purchaseOrderDocumentData)
        .where(eq(purchaseOrderDocumentData.purchaseOrderId, purchaseOrderId))
        .for("update")
        .limit(1);
      const currentVersion = current?.version ?? 0;
      if (currentVersion !== input.expectedVersion) {
        throw new DocumentDataConflictError();
      }
      const nextVersion = currentVersion + 1;
      if (current) {
        await transaction
          .update(purchaseOrderDocumentData)
          .set({
            data: parsed,
            updatedAt: new Date(),
            updatedBy: actor.id,
            version: nextVersion,
          })
          .where(
            eq(purchaseOrderDocumentData.purchaseOrderId, purchaseOrderId),
          );
      } else {
        await transaction.insert(purchaseOrderDocumentData).values({
          customerId: purchaseOrder.customerId,
          data: parsed,
          purchaseOrderId,
          updatedBy: actor.id,
          version: nextVersion,
        });
      }
      await transaction.insert(auditEvents).values({
        action: "purchase_order.document_data_updated",
        actorId: actor.id,
        customerId: purchaseOrder.customerId,
        entityId: purchaseOrderId,
        entityType: "purchase_order_document_data",
        newValue: { data: parsed, version: nextVersion },
        oldValue: current
          ? { data: current.data, version: current.version }
          : null,
        purchaseOrderId,
        reason: input.reason,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
    });
    const updated = await this.findByPurchaseOrderId(purchaseOrderId);
    if (!updated) throw new DocumentDataPurchaseOrderNotFoundError();
    return updated;
  }

  async applyBulkDefaults(
    input: {
      defaults: DocumentDataDefaults;
      purchaseOrderIds: readonly string[];
      reason: string;
    },
    actor: DocumentDataActor,
  ): Promise<PurchaseOrderDocumentDataRecord[]> {
    const ids = [...new Set(input.purchaseOrderIds)];
    if (ids.length !== input.purchaseOrderIds.length) {
      throw new DocumentDataPurchaseOrderNotFoundError();
    }
    const definedDefaults = Object.fromEntries(
      Object.entries(input.defaults).filter(([, value]) => value !== undefined),
    );
    await this.database.transaction(async (transaction) => {
      const purchaseOrderRows = await transaction
        .select({
          id: purchaseOrders.id,
          customerId: purchaseOrders.customerId,
          currency: purchaseOrders.currency,
          unitPrice: purchaseOrders.unitPrice,
        })
        .from(purchaseOrders)
        .where(inArray(purchaseOrders.id, ids))
        .for("update");
      if (purchaseOrderRows.length !== ids.length) {
        throw new DocumentDataPurchaseOrderNotFoundError();
      }
      const existingRows = await transaction
        .select()
        .from(purchaseOrderDocumentData)
        .where(inArray(purchaseOrderDocumentData.purchaseOrderId, ids))
        .for("update");
      const existingByPo = new Map(
        existingRows.map((row) => [row.purchaseOrderId, row]),
      );
      for (const purchaseOrder of purchaseOrderRows) {
        const current = existingByPo.get(purchaseOrder.id);
        const oldData =
          current?.data ?? defaultsFromPurchaseOrder(purchaseOrder);
        const data = purchaseOrderDocumentDataSchema.parse({
          ...oldData,
          ...definedDefaults,
        });
        const nextVersion = (current?.version ?? 0) + 1;
        if (current) {
          await transaction
            .update(purchaseOrderDocumentData)
            .set({
              data,
              updatedAt: new Date(),
              updatedBy: actor.id,
              version: nextVersion,
            })
            .where(
              eq(purchaseOrderDocumentData.purchaseOrderId, purchaseOrder.id),
            );
        } else {
          await transaction.insert(purchaseOrderDocumentData).values({
            customerId: purchaseOrder.customerId,
            data,
            purchaseOrderId: purchaseOrder.id,
            updatedBy: actor.id,
            version: nextVersion,
          });
        }
        await transaction.insert(auditEvents).values({
          action: "purchase_order.document_data_bulk_updated",
          actorId: actor.id,
          customerId: purchaseOrder.customerId,
          entityId: purchaseOrder.id,
          entityType: "purchase_order_document_data",
          newValue: { data, version: nextVersion },
          oldValue: current
            ? { data: current.data, version: current.version }
            : null,
          purchaseOrderId: purchaseOrder.id,
          reason: input.reason,
          requestId: actor.requestId,
          sourceClient: actor.sourceClient,
        });
      }
    });
    return this.listByPurchaseOrderIds(ids);
  }

  async listTradeProfiles(filters: {
    customerId?: string | undefined;
    kind?: "company" | "customer" | "consignee" | "notify_party" | undefined;
  }) {
    const conditions = [eq(tradeProfiles.active, true)];
    if (filters.customerId) {
      conditions.push(eq(tradeProfiles.customerId, filters.customerId));
    }
    if (filters.kind) {
      conditions.push(eq(tradeProfiles.kind, filters.kind));
    }
    return this.database
      .select()
      .from(tradeProfiles)
      .where(and(...conditions));
  }

  async createTradeProfile(
    input: {
      customerId: string | null;
      active: boolean;
      data: TradeProfileData;
      isDefault: boolean;
      kind: "company" | "customer" | "consignee" | "notify_party";
      reason: string;
    },
    actor: DocumentDataActor,
  ) {
    const kind = tradeProfileKindSchema.parse(input.kind);
    const data = tradeProfileDataSchema.parse(input.data);
    const company = kind === "company";
    if ((company && input.customerId) || (!company && !input.customerId)) {
      throw new TradeProfileCustomerScopeError();
    }
    if (!company) {
      return new CustomerMasterDataRepository(this.database).createProfile(
        input.customerId as string,
        {
          active: input.active,
          data,
          isDefault: input.isDefault,
          reason: input.reason,
          role: kind,
        },
        actor,
      );
    }
    if (input.isDefault) throw new TradeProfileCustomerScopeError();
    return this.database.transaction(async (transaction) => {
      if (input.customerId) {
        const [customer] = await transaction
          .select({ id: customers.id })
          .from(customers)
          .where(eq(customers.id, input.customerId))
          .limit(1);
        if (!customer) throw new TradeProfileCustomerScopeError();
      }
      const [profile] = await transaction
        .insert(tradeProfiles)
        .values({
          createdBy: actor.id,
          customerId: input.customerId,
          active: input.active,
          data,
          isDefault: false,
          kind,
          updatedBy: actor.id,
        })
        .returning();
      if (!profile) throw new Error("Trade profile insert returned no row");
      await transaction.insert(auditEvents).values({
        action: "trade_profile.created",
        actorId: actor.id,
        customerId: input.customerId,
        entityId: profile.id,
        entityType: "trade_profile",
        newValue: { data: redactProfileData(data), kind, version: 1 },
        reason: input.reason,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
      return profile;
    });
  }

  async updateTradeProfile(
    id: string,
    input: {
      active: boolean;
      data: TradeProfileData;
      expectedVersion: number;
      isDefault: boolean;
      reason: string;
    },
    actor: DocumentDataActor,
  ) {
    const data = tradeProfileDataSchema.parse(input.data);
    const [existing] = await this.database
      .select({
        customerId: tradeProfiles.customerId,
        kind: tradeProfiles.kind,
      })
      .from(tradeProfiles)
      .where(eq(tradeProfiles.id, id))
      .limit(1);
    if (!existing) throw new TradeProfileNotFoundError();
    if (existing.kind !== "company") {
      if (!existing.customerId) throw new TradeProfileCustomerScopeError();
      return new CustomerMasterDataRepository(this.database).updateProfile(
        existing.customerId,
        id,
        {
          active: input.active,
          data,
          expectedVersion: input.expectedVersion,
          isDefault: input.isDefault,
          reason: input.reason,
        },
        actor,
      );
    }
    if (input.isDefault) throw new TradeProfileCustomerScopeError();
    return this.database.transaction(async (transaction) => {
      const [current] = await transaction
        .select()
        .from(tradeProfiles)
        .where(eq(tradeProfiles.id, id))
        .for("update")
        .limit(1);
      if (!current) throw new TradeProfileNotFoundError();
      if (current.version !== input.expectedVersion) {
        throw new TradeProfileConflictError();
      }
      const [updated] = await transaction
        .update(tradeProfiles)
        .set({
          active: input.active,
          data,
          isDefault: false,
          updatedAt: new Date(),
          updatedBy: actor.id,
          version: current.version + 1,
        })
        .where(eq(tradeProfiles.id, id))
        .returning();
      if (!updated) throw new Error("Trade profile update returned no row");
      await transaction.insert(auditEvents).values({
        action: "trade_profile.updated",
        actorId: actor.id,
        customerId: current.customerId,
        entityId: id,
        entityType: "trade_profile",
        newValue: {
          data: redactProfileData(data),
          kind: current.kind,
          version: updated.version,
        },
        oldValue: {
          data: redactProfileData(current.data),
          kind: current.kind,
          version: current.version,
        },
        reason: input.reason,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
      return updated;
    });
  }
}
