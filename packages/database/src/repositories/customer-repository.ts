import type { UpdateCustomer } from "@po-flow/contracts";
import { asc, eq } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { customers } from "../schema/customers.js";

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

  list() {
    return this.database
      .select(customerSelection)
      .from(customers)
      .orderBy(asc(customers.name));
  }

  async findById(id: string) {
    const [customer] = await this.database
      .select(customerSelection)
      .from(customers)
      .where(eq(customers.id, id))
      .limit(1);
    return customer ?? null;
  }

  async update(
    id: string,
    input: UpdateCustomer,
    actor: CustomerActor,
  ) {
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

      return updated;
    });
  }
}
