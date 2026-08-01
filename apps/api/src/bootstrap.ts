import {
  type Database,
  migrateDatabase,
  seedCustomers,
} from "@po-flow/database";

import { seedRoleMatrix } from "./auth/role-matrix.js";

export async function prepareApplicationDatabase(
  database: Database,
): Promise<void> {
  await migrateDatabase(database);
  await seedCustomers(database);
  await seedRoleMatrix(database);
}
