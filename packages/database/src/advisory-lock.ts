import type { Sql } from "postgres";

export interface AsyncMutualExclusion {
  runExclusive<T>(operation: () => Promise<T>): Promise<T>;
}

export const immediateMutualExclusion: AsyncMutualExclusion = {
  runExclusive: (operation) => operation(),
};

/**
 * Serializes a critical section across every process connected to the same
 * PostgreSQL database. A dedicated session is required because session-level
 * advisory locks must be released on the connection that acquired them.
 */
export class PostgresAdvisoryLock implements AsyncMutualExclusion {
  constructor(
    private readonly client: Sql,
    private readonly name: string,
  ) {}

  async runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const reserved = await this.client.reserve();
    let acquired = false;
    try {
      await reserved`
        select pg_advisory_lock(
          hashtext('po-flow'),
          hashtext(${this.name})
        )
      `;
      acquired = true;
      return await operation();
    } finally {
      try {
        if (acquired) {
          await reserved`
            select pg_advisory_unlock(
              hashtext('po-flow'),
              hashtext(${this.name})
            )
          `;
        }
      } finally {
        reserved.release();
      }
    }
  }
}
