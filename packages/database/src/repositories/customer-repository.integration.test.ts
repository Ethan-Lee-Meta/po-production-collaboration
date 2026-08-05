import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import { auditEvents, customers, users } from "../schema/index.js";
import {
  CustomerRepository,
  CustomerVersionConflictError,
} from "./customer-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("CustomerRepository", () => {
  let connection: DatabaseConnection;
  let repository: CustomerRepository;
  let actorId: string;
  let customerId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new CustomerRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers" CASCADE',
    );
    const [actor] = await connection.db
      .insert(users)
      .values({
        displayName: "Jeven",
        passwordHash: "test-only",
        username: "admin",
      })
      .returning({ id: users.id });
    const [customer] = await connection.db
      .insert(customers)
      .values({ code: "WALLIS", name: "Wallis" })
      .returning({ id: customers.id });
    if (!actor || !customer) throw new Error("Expected customer fixtures");
    actorId = actor.id;
    customerId = customer.id;
  });

  afterAll(async () => {
    await connection.close();
  });

  function actor() {
    return {
      id: actorId,
      requestId: "customer-maintenance-test",
      sourceClient: "test",
    };
  }

  it("updates customer data with optimistic locking and audit", async () => {
    const updated = await repository.update(
      customerId,
      {
        active: false,
        aliases: ["Wallis", "Wallis UK"],
        defaultCurrency: "GBP",
        expectedVersion: 1,
        name: "Wallis UK",
        reason: "调整客户基础资料",
      },
      actor(),
    );

    expect(updated).toMatchObject({
      active: false,
      aliases: ["Wallis", "Wallis UK"],
      defaultCurrency: "GBP",
      name: "Wallis UK",
      version: 2,
    });

    await expect(
      repository.update(
        customerId,
        {
          active: true,
          aliases: [],
          defaultCurrency: null,
          expectedVersion: 1,
          name: "Outdated",
          reason: "过期更新",
        },
        actor(),
      ),
    ).rejects.toBeInstanceOf(CustomerVersionConflictError);

    await expect(
      connection.db
        .select({
          action: auditEvents.action,
          reason: auditEvents.reason,
        })
        .from(auditEvents)
        .where(eq(auditEvents.entityId, customerId)),
    ).resolves.toEqual([
      {
        action: "customer.updated",
        reason: "调整客户基础资料",
      },
    ]);
  });
});
