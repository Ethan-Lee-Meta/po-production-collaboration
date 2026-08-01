import { asc, eq } from "drizzle-orm";

import type { Database } from "../client.js";
import { customers } from "../schema/customers.js";

const customerSelection = {
  id: customers.id,
  code: customers.code,
  name: customers.name,
  aliases: customers.aliases,
  defaultCurrency: customers.defaultCurrency,
  active: customers.active,
};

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
}
