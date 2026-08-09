import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import { loginThrottleBuckets } from "../schema/identity.js";
import {
  hashLoginThrottleKey,
  LoginThrottleRepository,
} from "./login-throttle-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("LoginThrottleRepository", () => {
  let connection: DatabaseConnection;
  let repository: LoginThrottleRepository;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 2);
    await migrateDatabase(connection.db);
    repository = new LoginThrottleRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe('TRUNCATE TABLE "login_throttle_buckets"');
  });

  afterAll(async () => {
    await connection.close();
  });

  it("blocks a username and IP combination after five failures", async () => {
    const input = { clientIp: "203.0.113.20", username: " Admin " };
    const startedAt = new Date("2026-08-09T00:00:00.000Z");

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await repository.recordFailure(
        input,
        new Date(startedAt.getTime() + attempt * 1_000),
      );
    }

    expect(
      await repository.isBlocked(input, new Date("2026-08-09T00:00:05.000Z")),
    ).toBe(true);
    const rows = await connection.db.select().from(loginThrottleBuckets);
    expect(rows).toHaveLength(3);
    expect(rows.map(({ keyHash }) => keyHash)).toContain(
      hashLoginThrottleKey("username", "admin"),
    );
    expect(JSON.stringify(rows)).not.toContain("203.0.113.20");
    expect(JSON.stringify(rows)).not.toContain("admin");
  });

  it("clears all corresponding dimensions after a successful login", async () => {
    const input = { clientIp: "203.0.113.21", username: "admin" };
    await repository.recordFailure(input);
    await repository.clearFailures(input);

    expect(await connection.db.select().from(loginThrottleBuckets)).toEqual([]);
  });

  it("removes only inactive and unblocked buckets", async () => {
    const old = new Date("2026-06-01T00:00:00.000Z");
    await connection.db.insert(loginThrottleBuckets).values([
      {
        dimension: "ip",
        keyHash: "a".repeat(64),
        updatedAt: old,
      },
      {
        dimension: "ip",
        keyHash: "b".repeat(64),
        updatedAt: old,
        blockedUntil: new Date("2026-09-01T00:00:00.000Z"),
      },
    ]);

    expect(
      await repository.deleteInactiveBefore(
        new Date("2026-07-01T00:00:00.000Z"),
        new Date("2026-08-09T00:00:00.000Z"),
      ),
    ).toBe(1);
    expect(
      await connection.db.select().from(loginThrottleBuckets),
    ).toHaveLength(1);
  });
});
