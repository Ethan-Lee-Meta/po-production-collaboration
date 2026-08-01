import {
  checkDatabase,
  type Database,
  type DatabaseConnection,
} from "@po-flow/database";
import type { FastifyInstance } from "fastify";

import type { ReadinessCheck } from "../readiness.js";

declare module "fastify" {
  interface FastifyInstance {
    database: Database;
  }
}

export function registerDatabase(
  app: FastifyInstance,
  connection: DatabaseConnection,
): void {
  app.decorate("database", connection.db);
  app.addHook("onClose", async () => connection.close());
}

export function createDatabaseReadinessCheck(
  database: Database,
): ReadinessCheck {
  return {
    name: "database",
    check: () => checkDatabase(database),
  };
}
