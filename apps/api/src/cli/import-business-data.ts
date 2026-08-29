import { readFile } from "node:fs/promises";
import path from "node:path";

import { createDatabase } from "@po-flow/database";

import { prepareApplicationDatabase } from "../bootstrap.js";
import { importBusinessData } from "../business-data-import.js";
import { loadConfig } from "../config.js";

function parseArguments(argv: readonly string[]): {
  apply: boolean;
  file: string;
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
    if (
      argument !== "--file" &&
      argument !== "--operator" &&
      argument !== "--reason"
    ) {
      throw new Error(`Unexpected argument: ${argument ?? "(missing)"}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${argument} requires a value.`);
    }
    values.set(argument, value);
    index += 1;
  }
  const file = values.get("--file");
  const operator = values.get("--operator");
  const reason = values.get("--reason") ?? "dry-run";
  if (!file || !path.isAbsolute(file)) {
    throw new Error("--file must be an absolute path.");
  }
  if (!operator) throw new Error("--operator is required.");
  if (apply && !values.get("--reason")) {
    throw new Error("--reason is required with --apply.");
  }
  return { apply, file, operator, reason };
}

const config = loadConfig(process.env);
const input = parseArguments(process.argv.slice(2));
const connection = createDatabase(config.databaseUrl, 2);

try {
  await prepareApplicationDatabase(connection.db, {
    environment: config.poFlowEnvironment,
    storageRoot: config.storageRoot,
  });
  const rawDocument = JSON.parse(await readFile(input.file, "utf8")) as unknown;
  const plan = await importBusinessData(connection.db, rawDocument, {
    apply: input.apply,
    operatorUsername: input.operator,
    reason: input.reason,
  });
  process.stdout.write(
    `${JSON.stringify({ mode: input.apply ? "applied" : "dry-run", ...plan }, null, 2)}\n`,
  );
} finally {
  await connection.close();
}
