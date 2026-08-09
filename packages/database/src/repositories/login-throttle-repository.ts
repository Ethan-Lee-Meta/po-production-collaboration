import { createHash } from "node:crypto";

import { and, eq, isNull, lt, or, sql } from "drizzle-orm";

import type { Database } from "../client.js";
import { loginThrottleBuckets } from "../schema/identity.js";

export type LoginThrottleDimension = "ip" | "username" | "combination";

interface ThrottlePolicy {
  blockMilliseconds: number;
  maxFailures: number;
  windowMilliseconds: number;
}

export const LOGIN_THROTTLE_POLICIES: Record<
  LoginThrottleDimension,
  ThrottlePolicy
> = {
  combination: {
    blockMilliseconds: 15 * 60 * 1_000,
    maxFailures: 5,
    windowMilliseconds: 15 * 60 * 1_000,
  },
  username: {
    blockMilliseconds: 30 * 60 * 1_000,
    maxFailures: 10,
    windowMilliseconds: 15 * 60 * 1_000,
  },
  ip: {
    blockMilliseconds: 15 * 60 * 1_000,
    maxFailures: 25,
    windowMilliseconds: 15 * 60 * 1_000,
  },
};

interface LoginThrottleInput {
  clientIp: string;
  username: string;
}

function normalizedUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function hashLoginThrottleKey(
  dimension: LoginThrottleDimension,
  value: string,
): string {
  return createHash("sha256")
    .update(`po-flow-login-throttle\0${dimension}\0${value}`)
    .digest("hex");
}

function bucketKeys(input: LoginThrottleInput) {
  const username = normalizedUsername(input.username);
  const clientIp = input.clientIp.trim();
  return [
    { dimension: "ip" as const, value: clientIp },
    { dimension: "username" as const, value: username },
    {
      dimension: "combination" as const,
      value: `${username}\0${clientIp}`,
    },
  ].map(({ dimension, value }) => ({
    dimension,
    keyHash: hashLoginThrottleKey(dimension, value),
  }));
}

export class LoginThrottleRepository {
  constructor(private readonly database: Database) {}

  async isBlocked(
    input: LoginThrottleInput,
    now = new Date(),
  ): Promise<boolean> {
    const conditions = bucketKeys(input).map(({ dimension, keyHash }) =>
      and(
        eq(loginThrottleBuckets.dimension, dimension),
        eq(loginThrottleBuckets.keyHash, keyHash),
      ),
    );
    const rows = await this.database
      .select({ blockedUntil: loginThrottleBuckets.blockedUntil })
      .from(loginThrottleBuckets)
      .where(or(...conditions));
    return rows.some(
      ({ blockedUntil }) => blockedUntil !== null && blockedUntil > now,
    );
  }

  async recordFailure(
    input: LoginThrottleInput,
    now = new Date(),
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      for (const { dimension, keyHash } of bucketKeys(input)) {
        const policy = LOGIN_THROTTLE_POLICIES[dimension];
        const windowCutoff = new Date(
          now.getTime() - policy.windowMilliseconds,
        );
        const blockUntil = new Date(now.getTime() + policy.blockMilliseconds);
        const windowCutoffSql = sql`${windowCutoff.toISOString()}::timestamptz`;
        const nowSql = sql`${now.toISOString()}::timestamptz`;
        const blockUntilSql = sql`${blockUntil.toISOString()}::timestamptz`;
        const nextCount = sql<number>`case when ${loginThrottleBuckets.windowStartedAt} <= ${windowCutoffSql} then 1 else ${loginThrottleBuckets.failureCount} + 1 end`;
        await transaction
          .insert(loginThrottleBuckets)
          .values({
            dimension,
            keyHash,
            failureCount: 1,
            windowStartedAt: now,
            lastFailedAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [
              loginThrottleBuckets.dimension,
              loginThrottleBuckets.keyHash,
            ],
            set: {
              failureCount: nextCount,
              windowStartedAt: sql`case when ${loginThrottleBuckets.windowStartedAt} <= ${windowCutoffSql} then ${nowSql} else ${loginThrottleBuckets.windowStartedAt} end`,
              blockedUntil: sql`case when ${nextCount} >= ${policy.maxFailures} then greatest(coalesce(${loginThrottleBuckets.blockedUntil}, ${blockUntilSql}), ${blockUntilSql}) else null end`,
              lastFailedAt: now,
              updatedAt: now,
            },
          });
      }
    });
  }

  async clearFailures(input: LoginThrottleInput): Promise<void> {
    const conditions = bucketKeys(input).map(({ dimension, keyHash }) =>
      and(
        eq(loginThrottleBuckets.dimension, dimension),
        eq(loginThrottleBuckets.keyHash, keyHash),
      ),
    );
    await this.database.delete(loginThrottleBuckets).where(or(...conditions));
  }

  async deleteInactiveBefore(cutoff: Date, now = new Date()): Promise<number> {
    const deleted = await this.database
      .delete(loginThrottleBuckets)
      .where(
        and(
          lt(loginThrottleBuckets.updatedAt, cutoff),
          or(
            isNull(loginThrottleBuckets.blockedUntil),
            lt(loginThrottleBuckets.blockedUntil, now),
          ),
        ),
      )
      .returning({ id: loginThrottleBuckets.id });
    return deleted.length;
  }
}
