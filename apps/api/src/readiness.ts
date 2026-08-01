import { constants } from "node:fs";
import { access } from "node:fs/promises";

export interface ReadinessCheck {
  name: string;
  check: () => Promise<void>;
}

export interface ReadinessCheckResult {
  name: string;
  status: "ready" | "unavailable";
}

export async function runReadinessChecks(
  checks: readonly ReadinessCheck[],
): Promise<readonly ReadinessCheckResult[]> {
  return Promise.all(
    checks.map(async ({ name, check }) => {
      try {
        await check();
        return { name, status: "ready" as const };
      } catch {
        return { name, status: "unavailable" as const };
      }
    }),
  );
}

export function createStorageReadinessCheck(
  storageRoot: string,
): ReadinessCheck {
  return {
    name: "storage",
    check: () => access(storageRoot, constants.R_OK | constants.W_OK),
  };
}
