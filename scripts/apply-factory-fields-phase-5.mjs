import fs from "node:fs";

function read(path) {
  return fs.readFileSync(path, "utf8");
}

function write(path, content) {
  fs.writeFileSync(path, content);
}

function replaceOnce(content, search, replacement, label) {
  const index = content.indexOf(search);
  if (index < 0) throw new Error(`Patch anchor not found: ${label}`);
  if (content.indexOf(search, index + search.length) >= 0) {
    throw new Error(`Patch anchor is not unique: ${label}`);
  }
  return content.slice(0, index) + replacement + content.slice(index + search.length);
}

function replaceCount(content, search, replacement, expected, label) {
  const count = content.split(search).length - 1;
  if (count !== expected) {
    throw new Error(`Expected ${expected} matches for ${label}, found ${count}`);
  }
  return content.split(search).join(replacement);
}

const workflowPath = "packages/contracts/src/workflow-v3.ts";
let workflow = read(workflowPath);
workflow = replaceCount(workflow, '"织片/工厂名"', '"织片数量"', 2, "knitting labels");
workflow = replaceCount(workflow, '"缝挑/工厂名"', '"缝挑数量"', 2, "linking labels");
workflow = replaceCount(workflow, '"洗水/工厂名"', '"洗水数量"', 1, "washing label");
workflow = replaceOnce(
  workflow,
  "export const V3_FIELDS = [",
  `export const V3_FACTORY_FIELD_KEYS = [
  "front_odd_knitting_factory",
  "front_odd_linking_factory",
  "front_even_knitting_factory",
  "front_even_linking_factory",
  "washing_factory",
] as const;

export const V3_FIELDS = [`,
  "factory field keys",
);
workflow = replaceOnce(
  workflow,
  `  field("delivery_date", "交货时间", "BA", "delivery", "date", "日期", "洪总"),
].map((definition, index) => ({`,
  `  field("delivery_date", "交货时间", "BA", "delivery", "date", "日期", "洪总"),
  field(
    "front_odd_knitting_factory",
    "织片工厂名",
    "BB",
    "front_finishing",
    "text",
    "系统独立字段",
    "前整-彭加伟-单号",
    { required: false, variant: "odd" },
  ),
  field(
    "front_odd_linking_factory",
    "缝挑工厂名",
    "BC",
    "front_finishing",
    "text",
    "系统独立字段",
    "前整-彭加伟-单号",
    { required: false, variant: "odd" },
  ),
  field(
    "front_even_knitting_factory",
    "织片工厂名",
    "BD",
    "front_finishing",
    "text",
    "系统独立字段",
    "前整-柯小君-双号",
    { required: false, variant: "even" },
  ),
  field(
    "front_even_linking_factory",
    "缝挑工厂名",
    "BE",
    "front_finishing",
    "text",
    "系统独立字段",
    "前整-柯小君-双号",
    { required: false, variant: "even" },
  ),
  field(
    "washing_factory",
    "洗水工厂名",
    "BF",
    "back_preparation",
    "text",
    "系统独立字段",
    "后整/洪总",
    { required: false },
  ),
].map((definition, index) => ({`,
  "append factory fields",
);
write(workflowPath, workflow);

const seedPath = "packages/database/src/seeds/workflow-v3.ts";
let seed = read(seedPath);
seed = replaceOnce(
  seed,
  `import { V3_FIELDS, V3_SOURCE, V3_STAGES } from "@po-flow/contracts";`,
  `import {
  type V3FieldDefinition,
  V3_FACTORY_FIELD_KEYS,
  V3_FIELDS,
  V3_SOURCE,
  V3_STAGES,
} from "@po-flow/contracts";`,
  "seed contract imports",
);
seed = replaceOnce(
  seed,
  `  workflowFields,
  workflowStages,
  workflowTemplates,
  workflowTemplateVersions,`,
  `  purchaseOrderStageTasks,
  purchaseOrderWorkflowSnapshots,
  statusValues,
  workflowFields,
  workflowStages,
  workflowTemplates,
  workflowTemplateVersions,`,
  "seed schema imports",
);
seed = replaceOnce(
  seed,
  `export const V3_TEMPLATE_VERSION = 2;`,
  `export const V3_TEMPLATE_VERSION = 3;`,
  "workflow template version",
);
seed = replaceOnce(
  seed,
  `function required<T>(rows: readonly T[], label: string): T {
  const row = rows[0];
  if (!row) {
    throw new Error(\`Failed to synchronize \${label}\`);
  }
  return row;
}
`,
  `function required<T>(rows: readonly T[], label: string): T {
  const row = rows[0];
  if (!row) {
    throw new Error(\`Failed to synchronize \${label}\`);
  }
  return row;
}

const factoryFieldKeySet = new Set<string>(V3_FACTORY_FIELD_KEYS);

function repairedFieldState(taskState: string | undefined) {
  if (!taskState || taskState === "locked") return "locked" as const;
  if (taskState === "skipped") return "skipped" as const;
  if (taskState === "complete" || taskState === "closed") {
    return "complete" as const;
  }
  return "ready" as const;
}
`,
  "seed repair helpers",
);
seed = replaceOnce(
  seed,
  `      }
    }
  });
}
`,
  `      }
    }

    const currentFieldByKey = new Map(
      V3_FIELDS.map((field) => [field.key, field]),
    );
    const factoryFields = V3_FIELDS.filter((field) =>
      factoryFieldKeySet.has(field.key),
    );
    const snapshots = await transaction
      .select()
      .from(purchaseOrderWorkflowSnapshots);
    for (const snapshot of snapshots) {
      const definition = snapshot.definition as Record<string, unknown> & {
        fields?: V3FieldDefinition[];
      };
      const existingFields = Array.isArray(definition.fields)
        ? definition.fields
        : [];
      const existingKeys = new Set(existingFields.map((field) => field.key));
      const missingFields = factoryFields.filter(
        (field) => !existingKeys.has(field.key),
      );
      const refreshedFields = existingFields.map(
        (field) => currentFieldByKey.get(field.key) ?? field,
      );
      const fields = [...refreshedFields, ...missingFields];
      const changed =
        missingFields.length > 0 ||
        refreshedFields.some((field, index) => field !== existingFields[index]);
      if (changed) {
        await transaction
          .update(purchaseOrderWorkflowSnapshots)
          .set({ definition: { ...definition, fields } })
          .where(eq(purchaseOrderWorkflowSnapshots.id, snapshot.id));
      }
      if (missingFields.length === 0) continue;

      const tasks = await transaction
        .select()
        .from(purchaseOrderStageTasks)
        .where(eq(purchaseOrderStageTasks.workflowSnapshotId, snapshot.id));
      const taskByStage = new Map(tasks.map((task) => [task.stageKey, task]));
      await transaction
        .insert(statusValues)
        .values(
          missingFields.map((field) => {
            const task = taskByStage.get(field.stageKey);
            const state = repairedFieldState(task?.state);
            return {
              purchaseOrderId: snapshot.purchaseOrderId,
              workflowSnapshotId: snapshot.id,
              stageKey: field.stageKey,
              fieldKey: field.key,
              value: null,
              numericValue: null,
              state,
              manuallyCompleted: false,
              version: 0,
              completedAt:
                state === "complete" || state === "skipped"
                  ? (task?.completedAt ?? task?.updatedAt ?? new Date())
                  : null,
              updatedBy: null,
              updatedAt: task?.updatedAt ?? new Date(),
            };
          }),
        )
        .onConflictDoNothing({
          target: [statusValues.workflowSnapshotId, statusValues.fieldKey],
        });
    }
  });
}
`,
  "legacy snapshot repair",
);
write(seedPath, seed);

const workbookPath = "packages/document-engine/src/progress-workbooks.ts";
let workbook = read(workbookPath);
workbook = replaceOnce(
  workbook,
  `  8.875, 12.25, 8.875,
] as const;`,
  `  8.875, 12.25, 8.875, 16, 16, 16, 16, 16,
] as const;`,
  "factory column widths",
);
workbook = replaceOnce(
  workbook,
  `    ["BA2", "洪总"],
  ] as const;`,
  `    ["BA2", "洪总"],
    ["BB2:BC2", "前整-彭加伟-单号"],
    ["BD2:BE2", "前整-柯小君-双号"],
    ["BF2", "后整/洪总"],
  ] as const;`,
  "factory role groups",
);
write(workbookPath, workbook);

const seedTestPath = "packages/database/src/seeds/workflow-v3.integration.test.ts";
let seedTest = read(seedTestPath);
seedTest = replaceCount(seedTest, "fieldCount: 53", "fieldCount: 58", 1, "seed field count");
write(seedTestPath, seedTest);

const workflowTestPath =
  "packages/database/src/repositories/workflow-repository.integration.test.ts";
let workflowTest = read(workflowTestPath);
workflowTest = replaceOnce(
  workflowTest,
  `import { V3_RESPONSIBILITIES } from "@po-flow/contracts";
import { and, eq } from "drizzle-orm";`,
  `import {
  V3_FACTORY_FIELD_KEYS,
  V3_RESPONSIBILITIES,
} from "@po-flow/contracts";
import { and, eq, inArray } from "drizzle-orm";`,
  "workflow test imports",
);
workflowTest = replaceCount(
  workflowTest,
  "fieldCount: 53",
  "fieldCount: 58",
  1,
  "activation result field count",
);
workflowTest = replaceCount(
  workflowTest,
  "expect(fields).toHaveLength(53);",
  "expect(fields).toHaveLength(58);",
  1,
  "activation persisted field count",
);
workflowTest = replaceOnce(
  workflowTest,
  `    expect(oddDetail?.fields.map((field) => field.column)).toEqual([
      "L",
      "M",
      "N",
      "O",
    ]);
    expect(evenDetail?.fields.map((field) => field.column)).toEqual([
      "P",
      "Q",
      "R",
      "S",
    ]);`,
  `    expect(oddDetail?.fields.map((field) => field.column)).toEqual([
      "L",
      "M",
      "N",
      "O",
      "BB",
      "BC",
    ]);
    expect(evenDetail?.fields.map((field) => field.column)).toEqual([
      "P",
      "Q",
      "R",
      "S",
      "BD",
      "BE",
    ]);`,
  "variant factory fields",
);
workflowTest = replaceOnce(
  workflowTest,
  `  it("rejects stale and repeated activation", async () => {`,
  `  it("repairs legacy snapshots without changing recorded quantities", async () => {
    const purchaseOrder = await createPurchaseOrder("K101", "PO-LEGACY");
    await repository.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      actor(),
    );
    const [snapshot] = await connection.db
      .select()
      .from(purchaseOrderWorkflowSnapshots)
      .where(
        eq(purchaseOrderWorkflowSnapshots.purchaseOrderId, purchaseOrder.id),
      );
    if (!snapshot) throw new Error("Expected workflow snapshot");
    const definition = snapshot.definition as {
      fields: Array<{ key: string }>;
      [key: string]: unknown;
    };
    await connection.db
      .update(purchaseOrderWorkflowSnapshots)
      .set({
        definition: {
          ...definition,
          fields: definition.fields.filter(
            (field) => !V3_FACTORY_FIELD_KEYS.includes(
              field.key as (typeof V3_FACTORY_FIELD_KEYS)[number],
            ),
          ),
        },
      })
      .where(eq(purchaseOrderWorkflowSnapshots.id, snapshot.id));
    await connection.db
      .delete(statusValues)
      .where(
        and(
          eq(statusValues.workflowSnapshotId, snapshot.id),
          inArray(statusValues.fieldKey, [...V3_FACTORY_FIELD_KEYS]),
        ),
      );
    await connection.db
      .update(statusValues)
      .set({ numericValue: 480, value: 480, state: "partial" })
      .where(
        and(
          eq(statusValues.workflowSnapshotId, snapshot.id),
          eq(statusValues.fieldKey, "front_odd_knitting_quantity"),
        ),
      );

    await seedWorkflowV3(connection.db);

    const [repairedSnapshot] = await connection.db
      .select()
      .from(purchaseOrderWorkflowSnapshots)
      .where(eq(purchaseOrderWorkflowSnapshots.id, snapshot.id));
    const repairedDefinition = repairedSnapshot?.definition as
      | { fields: Array<{ key: string; label: string }> }
      | undefined;
    expect(
      V3_FACTORY_FIELD_KEYS.every((key) =>
        repairedDefinition?.fields.some((field) => field.key === key),
      ),
    ).toBe(true);
    expect(
      repairedDefinition?.fields.find(
        (field) => field.key === "front_odd_knitting_quantity",
      )?.label,
    ).toBe("织片数量");
    const repairedFactories = await connection.db
      .select()
      .from(statusValues)
      .where(
        and(
          eq(statusValues.workflowSnapshotId, snapshot.id),
          inArray(statusValues.fieldKey, [...V3_FACTORY_FIELD_KEYS]),
        ),
      );
    expect(repairedFactories).toHaveLength(V3_FACTORY_FIELD_KEYS.length);
    expect(repairedFactories.every((field) => field.value === null)).toBe(true);
    const [quantity] = await connection.db
      .select()
      .from(statusValues)
      .where(
        and(
          eq(statusValues.workflowSnapshotId, snapshot.id),
          eq(statusValues.fieldKey, "front_odd_knitting_quantity"),
        ),
      );
    expect(quantity).toMatchObject({ numericValue: 480, value: 480 });
  });

  it("rejects stale and repeated activation", async () => {`,
  "legacy snapshot repair test",
);
write(workflowTestPath, workflowTest);

const progressTestPath = "packages/document-engine/src/progress-workbooks.test.ts";
let progressTest = read(progressTestPath);
progressTest = replaceOnce(
  progressTest,
  `    {
      fieldKey: "production_order_opened_at",
      manuallyCompleted: false,
      numericValue: 0,
      stageKey: "production_order",
      state: "ready",
      updatedAt: null,
      updatedByName: null,
      value: 0,
    },`,
  `    {
      fieldKey: "production_order_opened_at",
      manuallyCompleted: false,
      numericValue: 0,
      stageKey: "production_order",
      state: "ready",
      updatedAt: null,
      updatedByName: null,
      value: 0,
    },
    {
      fieldKey: "front_odd_knitting_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "front_finishing",
      state: "complete",
      updatedAt: "2026-08-01T08:00:00Z",
      updatedByName: "彭加伟",
      value: "东莞织片一厂",
    },`,
  "progress fixture factory field",
);
progressTest = replaceCount(
  progressTest,
  "expect(sheet.columnCount).toBe(53);",
  "expect(sheet.columnCount).toBe(58);",
  1,
  "workbook column count",
);
progressTest = replaceOnce(
  progressTest,
  `    expect(sheet.getCell("J4").text).toBe("");`,
  `    expect(sheet.getCell("J4").text).toBe("");
    expect(sheet.getCell("BB3").text).toBe("织片工厂名");
    expect(sheet.getCell("BB4").text).toBe("东莞织片一厂");
    expect(sheet.getCell("BF3").text).toBe("洗水工厂名");`,
  "factory export assertions",
);
write(progressTestPath, progressTest);

const contractTestPath = "packages/contracts/src/workflow-v3-factories.test.ts";
write(
  contractTestPath,
  `import { describe, expect, it } from "vitest";

import { V3_FACTORY_FIELD_KEYS, V3_FIELDS } from "./workflow-v3.js";

describe("V3 factory fields", () => {
  it("stores factory names separately from release quantities", () => {
    const fields = V3_FIELDS.filter((field) =>
      V3_FACTORY_FIELD_KEYS.includes(
        field.key as (typeof V3_FACTORY_FIELD_KEYS)[number],
      ),
    );
    expect(fields).toHaveLength(5);
    expect(fields.every((field) => field.type === "text")).toBe(true);
    expect(fields.every((field) => !field.required)).toBe(true);
    expect(fields.every((field) => !field.controlsRelease)).toBe(true);
    expect(fields.map((field) => field.column)).toEqual([
      "BB",
      "BC",
      "BD",
      "BE",
      "BF",
    ]);
    expect(
      V3_FIELDS.find((field) => field.key === "front_odd_knitting_quantity")
        ?.label,
    ).toBe("织片数量");
    expect(V3_FIELDS.find((field) => field.key === "washing_quantity")?.label).toBe(
      "洗水数量",
    );
  });
});
`,
);

fs.rmSync("scripts/apply-factory-fields-phase-5.mjs");
fs.rmSync(".github/workflows/apply-factory-fields-phase-5.yml");
console.log("Factory field patch applied and temporary files removed.");
