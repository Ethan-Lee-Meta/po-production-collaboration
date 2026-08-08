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

/**
 * Inserts missing administrator-owned records without replacing live edits.
 * Translation synchronization also removes the obsolete style_id key type,
 * but preserves every supported entry that already exists.
 */
export async function synchronizeAdministratorOwnedReferenceData(
  database: Database,
): Promise<void> {
  await seedCustomers(database);
  await seedDocumentTemplates(database);
  await seedTranslations(database);
}

/**
 * Advances application-owned authorization and workflow definitions. Releases
 * that change these definitions must explicitly instruct operators to run the
 * guarded synchronization command after a verified backup.
 */
export async function synchronizeSystemReferenceData(
  database: Database,
): Promise<void> {
  await seedRoleMatrix(database);
  await seedWorkflowV3(database);
}

export async function synchronizeApplicationReferenceData(
  database: Database,
): Promise<void> {
  await synchronizeAdministratorOwnedReferenceData(database);
  await synchronizeSystemReferenceData(database);
}

export async function prepareApplicationDatabase(
  database: Database,
  options: ApplicationDatabasePreparationOptions = {},
): Promise<void> {
  await migrateDatabase(database);
  if (!options.synchronizeReferenceData) return;

  await synchronizeApplicationReferenceData(database);
}
