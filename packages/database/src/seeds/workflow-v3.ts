import { V3_FIELDS, V3_SOURCE, V3_STAGES } from "@po-flow/contracts";
import { and, eq, inArray, max, sql } from "drizzle-orm";

import type { Database } from "../client.js";
import {
  workflowFields,
  workflowStages,
  workflowTemplates,
  workflowTemplateVersions,
} from "../schema/workflow.js";

export const V3_TEMPLATE_CODE = "ORDER_PROGRESS_V3";
export const V3_TEMPLATE_VERSION = 2;

function required<T>(rows: readonly T[], label: string): T {
  const row = rows[0];
  if (!row) {
    throw new Error(`Failed to synchronize ${label}`);
  }
  return row;
}

export async function seedWorkflowV3(database: Database): Promise<void> {
  await database.transaction(async (transaction) => {
    const template = required(
      await transaction
        .insert(workflowTemplates)
        .values({ code: V3_TEMPLATE_CODE, name: "订单生产进度 V3" })
        .onConflictDoUpdate({
          target: workflowTemplates.code,
          set: { name: "订单生产进度 V3" },
        })
        .returning({ id: workflowTemplates.id }),
      "V3 workflow template",
    );

    const version = required(
      await transaction
        .insert(workflowTemplateVersions)
        .values({
          templateId: template.id,
          version: V3_TEMPLATE_VERSION,
          state: "published",
          publishedAt: new Date(),
          settings: {
            sourceFile: V3_SOURCE.fileName,
            sourceHash: V3_SOURCE.sha256,
            sourceRange: V3_SOURCE.sourceRange,
            exportRange: V3_SOURCE.exportRange,
            fieldCount: V3_FIELDS.length,
          },
        })
        .onConflictDoUpdate({
          target: [
            workflowTemplateVersions.templateId,
            workflowTemplateVersions.version,
          ],
          set: {
            state: "published",
            settings: {
              sourceFile: V3_SOURCE.fileName,
              sourceHash: V3_SOURCE.sha256,
              sourceRange: V3_SOURCE.sourceRange,
              exportRange: V3_SOURCE.exportRange,
              fieldCount: V3_FIELDS.length,
            },
          },
        })
        .returning({ id: workflowTemplateVersions.id }),
      "V3 workflow version",
    );

    const stageKeys = V3_STAGES.map(({ key }) => key);
    const [currentSequence] = await transaction
      .select({ maximum: max(workflowStages.sequence) })
      .from(workflowStages)
      .where(eq(workflowStages.workflowVersionId, version.id));
    const sequenceOffset =
      Number(currentSequence?.maximum ?? 0) + V3_STAGES.length + 1;

    // The stage key is stable, but its display sequence can change between
    // releases. Move known stages above the current range first so changing
    // two stages (for example 8 ↔ 9) cannot violate the unique sequence index.
    await transaction
      .update(workflowStages)
      .set({
        sequence: sql`${workflowStages.sequence} + ${sequenceOffset}`,
      })
      .where(
        and(
          eq(workflowStages.workflowVersionId, version.id),
          inArray(workflowStages.key, stageKeys),
        ),
      );
    for (const stage of V3_STAGES) {
      const persistedStage = required(
        await transaction
          .insert(workflowStages)
          .values({
            workflowVersionId: version.id,
            key: stage.key,
            label: stage.label,
            roleKey: stage.roleKey,
            sequence: stage.sequence,
            assignmentStrategy: stage.assignmentStrategy,
            settings: {
              sourceColumns: stage.sourceColumns,
              responsibilityKeys: stage.responsibilityKeys,
              ...("conditional" in stage
                ? { conditional: stage.conditional }
                : {}),
            },
          })
          .onConflictDoUpdate({
            target: [workflowStages.workflowVersionId, workflowStages.key],
            set: {
              label: stage.label,
              roleKey: stage.roleKey,
              sequence: stage.sequence,
              assignmentStrategy: stage.assignmentStrategy,
              settings: {
                sourceColumns: stage.sourceColumns,
                responsibilityKeys: stage.responsibilityKeys,
                ...("conditional" in stage
                  ? { conditional: stage.conditional }
                  : {}),
              },
            },
          })
          .returning({ id: workflowStages.id }),
        `V3 stage ${stage.key}`,
      );

      for (const field of V3_FIELDS.filter(
        ({ stageKey }) => stageKey === stage.key,
      )) {
        await transaction
          .insert(workflowFields)
          .values({
            stageId: persistedStage.id,
            key: field.key,
            label: field.label,
            type: field.type,
            sequence: field.sequence,
            required: field.required,
            controlsRelease: field.controlsRelease,
            unit: field.unit,
            settings: {
              column: field.column,
              sourceFormat: field.sourceFormat,
              sourceRole: field.sourceRole,
              variant: field.variant,
            },
          })
          .onConflictDoUpdate({
            target: [workflowFields.stageId, workflowFields.key],
            set: {
              label: field.label,
              type: field.type,
              sequence: field.sequence,
              required: field.required,
              controlsRelease: field.controlsRelease,
              unit: field.unit,
              settings: {
                column: field.column,
                sourceFormat: field.sourceFormat,
                sourceRole: field.sourceRole,
                variant: field.variant,
              },
            },
          });
      }
    }
  });
}
