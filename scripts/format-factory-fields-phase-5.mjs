import fs from "node:fs";

function replaceOnce(path, search, replacement) {
  const content = fs.readFileSync(path, "utf8");
  const index = content.indexOf(search);
  if (index < 0 || content.indexOf(search, index + search.length) >= 0) {
    throw new Error(`Expected one formatting anchor in ${path}`);
  }
  fs.writeFileSync(
    path,
    content.slice(0, index) + replacement + content.slice(index + search.length),
  );
}

replaceOnce(
  "packages/contracts/src/workflow-v3-factories.test.ts",
  "    expect(new Set(fields.map((field) => field.column)).size).toBe(fields.length);",
  `    expect(new Set(fields.map((field) => field.column)).size).toBe(
      fields.length,
    );`,
);

const workflowTest =
  "packages/database/src/repositories/workflow-repository.integration.test.ts";
replaceOnce(
  workflowTest,
  `import {
  V3_FACTORY_FIELD_KEYS,
  V3_RESPONSIBILITIES,
} from "@po-flow/contracts";`,
  `import { V3_FACTORY_FIELD_KEYS, V3_RESPONSIBILITIES } from "@po-flow/contracts";`,
);
replaceOnce(
  workflowTest,
  `          fields: definition.fields.filter(
            (field) => !V3_FACTORY_FIELD_KEYS.includes(
              field.key as (typeof V3_FACTORY_FIELD_KEYS)[number],
            ),
          ),`,
  `          fields: definition.fields.filter(
            (field) =>
              !V3_FACTORY_FIELD_KEYS.includes(
                field.key as (typeof V3_FACTORY_FIELD_KEYS)[number],
              ),
          ),`,
);

fs.rmSync("scripts/format-factory-fields-phase-5.mjs");
fs.rmSync(".github/workflows/format-factory-fields-phase-5.yml");
