import {
  type Database,
  OperationsRepository,
  seedCustomers,
  seedDocumentTemplates,
  seedTranslations,
  seedWorkflowV3,
  verifyMigrationState,
} from "@po-flow/database";
import { readEnvironmentIdentity } from "@po-flow/operations";

import { seedRoleMatrix } from "./auth/role-matrix.js";

export interface ApplicationDatabasePreparationOptions {
  /**
   * Reference data is intentionally opt-in. Starting the API must never
   * replace values that administrators have edited in a live database.
   */
  synchronizeReferenceData?: boolean;
  environment?: string;
  storageRoot?: string;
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
  await verifyMigrationState(database);
  if (options.environment || options.storageRoot) {
    if (!options.environment || !options.storageRoot) {
      throw new Error(
        "Environment and storage root are both required for identity verification.",
      );
    }
    const storageIdentity = await readEnvironmentIdentity(options.storageRoot);
    await new OperationsRepository(database).verifyEnvironmentIdentity({
      environment: options.environment,
      instanceId: storageIdentity.instanceId,
    });
  }
  if (!options.synchronizeReferenceData) return;

  await synchronizeApplicationReferenceData(database);
}
