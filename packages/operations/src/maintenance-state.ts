import { lstat } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { readValidatedJson, writeValidatedJson } from "./json-file.js";

export const MAINTENANCE_STATE_FILE = "maintenance.json";

export const maintenanceStateSchema = z
  .object({
    environment: z.string().trim().min(1).max(64),
    instanceId: z.uuid(),
    mode: z.literal("read-only"),
    operationId: z.uuid(),
    operator: z.string().trim().min(1).max(120),
    reason: z.string().trim().min(2).max(500),
    startedAt: z.iso.datetime({ offset: true }),
    targetRelease: z
      .string()
      .regex(/^[0-9a-f]{7,40}$/)
      .optional(),
    version: z.literal(1),
  })
  .strict();

export type MaintenanceState = z.infer<typeof maintenanceStateSchema>;

export function readMaintenanceState(root: string): Promise<MaintenanceState> {
  return readValidatedJson({
    relativePath: MAINTENANCE_STATE_FILE,
    root,
    schema: maintenanceStateSchema,
  });
}

export async function readMaintenanceStateIfPresent(
  root: string,
): Promise<MaintenanceState | null> {
  const filePath = path.join(path.resolve(root), MAINTENANCE_STATE_FILE);
  const entry = await lstat(filePath).catch((error: unknown) => {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return null;
    }
    throw error;
  });
  if (!entry) return null;
  return readMaintenanceState(root);
}

export function writeMaintenanceState(
  root: string,
  state: MaintenanceState,
): Promise<void> {
  return writeValidatedJson({
    relativePath: MAINTENANCE_STATE_FILE,
    root,
    schema: maintenanceStateSchema,
    value: state,
  });
}
