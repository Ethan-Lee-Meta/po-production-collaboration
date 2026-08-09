import type { UpdateCustomer } from "@po-flow/contracts";
import { customerMasterCompleteness } from "@po-flow/domain";
import { asc, eq } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { tradeProfiles } from "../schema/business-documents.js";
import { customerProfileCandidates } from "../schema/customer-profile-candidates.js";
import { customers } from "../schema/customers.js";
import {
  OperationsRepository,
  referenceValueHash,
} from "./operations-repository.js";

const customerSelection = {
  id: customers.id,
  code: customers.code,
  name: customers.name,
  aliases: customers.aliases,
  defaultCurrency: customers.defaultCurrency,
  active: customers.active,
  version: customers.version,
};

export class CustomerRecordNotFoundError extends Error {}
export class CustomerVersionConflictError extends Error {}

export interface CustomerActor {
  id: string;
  requestId: string;
  sourceClient: string;
}

export class CustomerRepository {
  constructor(private readonly database: Database) {}

  async list() {
    const records = await this.database
      .select(customerSelection)
      .from(customers)
      .orderBy(asc(customers.name));
    if (records.length === 0) return [];
    const profiles = await this.database
      .select({
        active: tradeProfiles.active,
        customerId: tradeProfiles.customerId,
        data: tradeProfiles.data,
        isDefault: tradeProfiles.isDefault,
        kind: tradeProfiles.kind,
      })
      .from(tradeProfiles)
      .where(eq(tradeProfiles.active, true));
    const pendingCandidates = await this.database
      .select({ customerId: customerProfileCandidates.customerId })
      .from(customerProfileCandidates)
      .where(eq(customerProfileCandidates.status, "pending"));
    return records.map((customer) => {
      const customerProfiles = profiles.filter(
        (profile) => profile.customerId === customer.id,
      );
      const defaultProfile = (kind: "customer" | "consignee") =>
        customerProfiles.find(
          (profile) => profile.kind === kind && profile.isDefault,
        )?.data ?? null;
      return {
        ...customer,
        completeness: customerMasterCompleteness({
          billTo: defaultProfile("customer"),
          consignee: defaultProfile("consignee"),
          customerName: customer.name,
          defaultCurrency: customer.defaultCurrency,
        }),
        pendingCandidateCount: pendingCandidates.filter(
          ({ customerId }) => customerId === customer.id,
        ).length,
        profileCount: customerProfiles.length,
      };
    });
  }

  async findById(id: string) {
    const [customer] = await this.database
      .select(customerSelection)
      .from(customers)
      .where(eq(customers.id, id))
      .limit(1);
    return customer ?? null;
  }

  async update(id: string, input: UpdateCustomer, actor: CustomerActor) {
    return this.database.transaction(async (transaction) => {
      const [current] = await transaction
        .select(customerSelection)
        .from(customers)
        .where(eq(customers.id, id))
        .for("update")
        .limit(1);
      if (!current) throw new CustomerRecordNotFoundError();
      if (current.version !== input.expectedVersion) {
        throw new CustomerVersionConflictError();
      }

      const nextVersion = current.version + 1;
      const [updated] = await transaction
        .update(customers)
        .set({
          active: input.active,
          aliases: input.aliases,
          defaultCurrency: input.defaultCurrency,
          name: input.name,
          updatedAt: new Date(),
          version: nextVersion,
        })
        .where(eq(customers.id, id))
        .returning(customerSelection);
      if (!updated) throw new CustomerRecordNotFoundError();

      await transaction.insert(auditEvents).values({
        action: "customer.updated",
        actorId: actor.id,
        customerId: id,
        entityId: id,
        entityType: "customer",
        oldValue: current,
        newValue: updated,
        reason: input.reason,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });

      const ownership = new OperationsRepository(transaction);
      for (const [fieldName, previous, next] of [
        ["name", current.name, updated.name],
        ["aliases", current.aliases, updated.aliases],
        ["defaultCurrency", current.defaultCurrency, updated.defaultCurrency],
        ["active", current.active, updated.active],
      ] as const) {
        if (referenceValueHash(previous) === referenceValueHash(next)) continue;
        await ownership.setReferenceFieldOwnership({
          fieldName,
          owner: "administrator",
          recordKey: current.code,
          recordType: "customer",
          updatedBy: actor.id,
        });
      }

      return updated;
    });
  }
}
