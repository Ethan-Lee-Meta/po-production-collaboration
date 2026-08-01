import { V3_FIELDS, V3_SOURCE, V3_STAGES } from "@po-flow/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  workflowFields,
  workflowStages,
  workflowTemplates,
  workflowTemplateVersions,
} from "../schema/index.js";
import {
  seedWorkflowV3,
  V3_TEMPLATE_CODE,
  V3_TEMPLATE_VERSION,
} from "./workflow-v3.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("V3 workflow seed", () => {
  let connection: DatabaseConnection;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 2);
    await migrateDatabase(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "workflow_templates" CASCADE',
    );
  });

  afterAll(async () => {
    await connection.close();
  });

  it("publishes every source column and remains idempotent", async () => {
    await seedWorkflowV3(connection.db);
    await seedWorkflowV3(connection.db);

    const [template] = await connection.db
      .select()
      .from(workflowTemplates)
      .where(eq(workflowTemplates.code, V3_TEMPLATE_CODE));
    expect(template).toMatchObject({ name: "订单生产进度 V3" });
    if (!template) {
      throw new Error("V3 template was not seeded");
    }
    const [version] = await connection.db
      .select()
      .from(workflowTemplateVersions)
      .where(eq(workflowTemplateVersions.templateId, template.id));
    expect(version).toMatchObject({
      state: "published",
      version: V3_TEMPLATE_VERSION,
      settings: {
        fieldCount: 53,
        sourceHash: V3_SOURCE.sha256,
      },
    });
    if (!version) {
      throw new Error("V3 workflow version was not seeded");
    }
    const stages = await connection.db
      .select()
      .from(workflowStages)
      .where(eq(workflowStages.workflowVersionId, version.id));
    const persistedFields = await connection.db
      .select({
        key: workflowFields.key,
        settings: workflowFields.settings,
        type: workflowFields.type,
      })
      .from(workflowFields)
      .innerJoin(workflowStages, eq(workflowFields.stageId, workflowStages.id))
      .where(eq(workflowStages.workflowVersionId, version.id));

    expect(stages).toHaveLength(V3_STAGES.length);
    expect(persistedFields).toHaveLength(V3_FIELDS.length);
    expect(
      persistedFields
        .map(({ settings }) => settings.column)
        .filter((column): column is string => typeof column === "string")
        .sort(
          (left, right) =>
            V3_FIELDS.findIndex(({ column }) => column === left) -
            V3_FIELDS.findIndex(({ column }) => column === right),
        ),
    ).toEqual(V3_FIELDS.map(({ column }) => column));
    expect(persistedFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "image", type: "image" }),
        expect.objectContaining({
          key: "accessories_arrived_at",
          type: "datetime",
        }),
        expect.objectContaining({ key: "delivery_date", type: "date" }),
      ]),
    );
  });
});
