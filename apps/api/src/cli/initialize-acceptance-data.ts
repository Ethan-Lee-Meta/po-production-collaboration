import { createDatabase } from "@po-flow/database";

import { initializeAcceptanceData } from "../acceptance-data.js";
import { prepareApplicationDatabase } from "../bootstrap.js";
import { loadConfig } from "../config.js";

function parseArguments(argv: readonly string[]): {
  apply: boolean;
  operator: string;
  reason: string;
} {
  let apply = false;
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--apply") {
      apply = true;
      continue;
    }
    if (argument !== "--operator" && argument !== "--reason") {
      throw new Error(`Unexpected argument: ${argument ?? "(missing)"}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${argument} requires a value.`);
    }
    values.set(argument, value);
    index += 1;
  }
  const operator = values.get("--operator");
  const reason = values.get("--reason") ?? "dry-run";
  if (!operator) throw new Error("--operator is required.");
  if (apply && !values.get("--reason")) {
    throw new Error("--reason is required with --apply.");
  }
  return { apply, operator, reason };
}

const config = loadConfig(process.env);
const input = parseArguments(process.argv.slice(2));
const connection = createDatabase(config.databaseUrl, 2);

try {
  await prepareApplicationDatabase(connection.db, {
    environment: config.poFlowEnvironment,
    storageRoot: config.storageRoot,
  });
  const plan = await initializeAcceptanceData(connection.db, {
    apply: input.apply,
    operatorUsername: input.operator,
    reason: input.reason,
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        mode: input.apply ? "applied" : "dry-run",
        removableFrom: "网页后台 > 测试 PO",
        ...plan,
      },
      null,
      2,
    )}\n`,
  );
} finally {
  await connection.close();
}
