import {
  type Database,
  migrateDatabase,
  seedCustomers,
  seedDocumentTemplates,
  seedTranslations,
  seedWorkflowV3,
} from "@po-flow/database";

import { seedRoleMatrix } from "./auth/role-matrix.js";

export async function prepareApplicationDatabase(
  database: Database,
): Promise<void> {
  await migrateDatabase(database);
  await seedCustomers(database);
  await seedDocumentTemplates(database);
  await seedRoleMatrix(database);
  await seedTranslations(database);
  await seedWorkflowV3(database);
}
