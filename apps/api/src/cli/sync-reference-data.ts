import { createDatabase } from "@po-flow/database";

import { prepareApplicationDatabase } from "../bootstrap.js";
import { loadConfig } from "../config.js";

const config = loadConfig(process.env);
if (
  config.nodeEnv === "production" &&
  process.env.CONFIRM_REFERENCE_DATA_SYNC !== "true"
) {
  throw new Error(
    "Set CONFIRM_REFERENCE_DATA_SYNC=true to synchronize reference data in production.",
  );
}

const connection = createDatabase(config.databaseUrl, 2);

try {
  await prepareApplicationDatabase(connection.db, {
    synchronizeReferenceData: true,
  });
  process.stdout.write(
    "Reference data synchronization completed: administrator-owned values were preserved and system-owned definitions were advanced.\n",
  );
} finally {
  await connection.close();
}
