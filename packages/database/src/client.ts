import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";

import * as schema from "./schema/index.js";

export type Database = PostgresJsDatabase<typeof schema>;

export interface DatabaseConnection {
  db: Database;
  close: () => Promise<void>;
  client: Sql;
}

export function createDatabase(
  connectionString: string,
  maxConnections = 10,
): DatabaseConnection {
  const client = postgres(connectionString, {
    max: maxConnections,
    onnotice: () => undefined,
    prepare: false,
  });

  return {
    client,
    db: drizzle(client, { schema }),
    close: () => client.end({ timeout: 5 }),
  };
}

export async function checkDatabase(database: Database): Promise<void> {
  await database.execute(sql`select 1`);
}
