import {
  type Database,
  migrateDatabase,
  seedCustomers,
  seedDocumentTemplates,
  seedTranslations,
  seedWorkflowV3,
} from "@po-flow/database";

import { seedRoleMatrix } from "./auth/role-matrix.js";

export interface ApplicationDatabasePreparationOptions {
  /**
   * Reference data is intentionally opt-in. Starting the API must never
   * replace values that administrators have edited in a live database.
   */
  synchronizeReferenceData?: boolean;
}

export async function prepareApplicationDatabase(
  database: Database,
  options: ApplicationDatabasePreparationOptions = {},
): Promise<void> {
  await migrateDatabase(database);
  if (!options.synchronizeReferenceData) return;

  await seedCustomers(database);
  await seedDocumentTemplates(database);
  await seedRoleMatrix(database);
  await seedTranslations(database);
  await seedWorkflowV3(database);
}
