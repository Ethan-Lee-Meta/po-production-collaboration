import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "./client.js";
import {
  applyMigrations,
  inspectMigrationState,
  MigrationStateError,
  verifyMigrationState,
} from "./migration.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("migration verification", () => {
  let connection: DatabaseConnection;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 2);
    await applyMigrations(connection.db);
  });

  afterAll(async () => connection.close());

  it("inspects and verifies the current migration head without writing", async () => {
    const [before] = await connection.db.execute<{ count: number }>(sql`
      select count(*)::int as count from drizzle.__drizzle_migrations
    `);
    const verified = await verifyMigrationState(connection.db);
    const [after] = await connection.db.execute<{ count: number }>(sql`
      select count(*)::int as count from drizzle.__drizzle_migrations
    `);

    expect(verified).toMatchObject({
      currentTag: "0020_production_operations",
      status: "current",
    });
    expect(after?.count).toBe(before?.count);
  });

  it("rejects a database behind the release without applying anything", async () => {
    await expect(
      connection.db.transaction(async (transaction) => {
        await transaction.execute(sql`
          delete from drizzle.__drizzle_migrations
          where id = (select max(id) from drizzle.__drizzle_migrations)
        `);
        const inspection = await inspectMigrationState(transaction);
        expect(inspection).toMatchObject({
          currentTag: "0019_overrated_the_renegades",
          status: "behind",
        });
        await verifyMigrationState(transaction);
      }),
    ).rejects.toThrow("run the explicit migration command");
    await expect(verifyMigrationState(connection.db)).resolves.toMatchObject({
      currentTag: "0020_production_operations",
    });
  });

  it("rejects altered or unknown applied migration history", async () => {
    await expect(
      connection.db.transaction(async (transaction) => {
        await transaction.execute(sql`
          update drizzle.__drizzle_migrations
          set hash = ${"f".repeat(64)}
          where id = (select min(id) from drizzle.__drizzle_migrations)
        `);
        await verifyMigrationState(transaction);
      }),
    ).rejects.toBeInstanceOf(MigrationStateError);
    await expect(verifyMigrationState(connection.db)).resolves.toMatchObject({
      status: "current",
    });
  });

  it("keeps explicit migration application idempotent", async () => {
    await applyMigrations(connection.db);
    await applyMigrations(connection.db);
    const inspection = await inspectMigrationState(connection.db);
    expect(inspection.applied).toHaveLength(21);
    expect(inspection.status).toBe("current");
  });
});
