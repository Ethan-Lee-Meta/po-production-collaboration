import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "./client.js";
import { PostgresAdvisoryLock } from "./advisory-lock.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("PostgresAdvisoryLock", () => {
  let firstConnection: DatabaseConnection;
  let secondConnection: DatabaseConnection;

  beforeAll(() => {
    firstConnection = createDatabase(testDatabaseUrl as string, 1);
    secondConnection = createDatabase(testDatabaseUrl as string, 1);
  });

  afterAll(async () => {
    await Promise.all([firstConnection.close(), secondConnection.close()]);
  });

  it("serializes the same named critical section across connections", async () => {
    const firstLock = new PostgresAdvisoryLock(
      firstConnection.client,
      "style-image-mutations-test",
    );
    const secondLock = new PostgresAdvisoryLock(
      secondConnection.client,
      "style-image-mutations-test",
    );
    let releaseFirst: (() => void) | undefined;
    const firstCanFinish = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered = false;
    let secondEntered = false;

    const first = firstLock.runExclusive(async () => {
      firstEntered = true;
      await firstCanFinish;
    });
    while (!firstEntered) await delay(5);

    const second = secondLock.runExclusive(async () => {
      secondEntered = true;
    });
    await delay(50);
    expect(secondEntered).toBe(false);

    releaseFirst?.();
    await Promise.all([first, second]);
    expect(secondEntered).toBe(true);
  });

  it("releases the lock when the operation throws", async () => {
    const firstLock = new PostgresAdvisoryLock(
      firstConnection.client,
      "style-image-mutations-failure-test",
    );
    const secondLock = new PostgresAdvisoryLock(
      secondConnection.client,
      "style-image-mutations-failure-test",
    );

    await expect(
      firstLock.runExclusive(async () => {
        throw new Error("expected failure");
      }),
    ).rejects.toThrow("expected failure");
    await expect(secondLock.runExclusive(async () => "entered")).resolves.toBe(
      "entered",
    );
  });
});
