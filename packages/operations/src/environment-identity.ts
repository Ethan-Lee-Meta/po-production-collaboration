import { z } from "zod";

import { readValidatedJson, writeValidatedJson } from "./json-file.js";

export const ENVIRONMENT_IDENTITY_FILE = ".po-flow-identity.json";

export const environmentIdentitySchema = z
  .object({
    createdAt: z.iso.datetime({ offset: true }),
    environment: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-z][a-z0-9-]*$/),
    instanceId: z.uuid(),
    version: z.literal(1),
  })
  .strict();

export type EnvironmentIdentity = z.infer<typeof environmentIdentitySchema>;

export function readEnvironmentIdentity(
  root: string,
): Promise<EnvironmentIdentity> {
  return readValidatedJson({
    relativePath: ENVIRONMENT_IDENTITY_FILE,
    root,
    schema: environmentIdentitySchema,
  });
}

export function writeEnvironmentIdentity(
  root: string,
  identity: EnvironmentIdentity,
): Promise<void> {
  return writeValidatedJson({
    relativePath: ENVIRONMENT_IDENTITY_FILE,
    root,
    schema: environmentIdentitySchema,
    value: identity,
  });
}
