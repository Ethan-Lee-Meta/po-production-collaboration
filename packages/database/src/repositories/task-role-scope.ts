import { and, eq, exists, inArray, or, sql } from "drizzle-orm";

import type { Database } from "../client.js";
import { roles, userRoles } from "../schema/identity.js";
import { purchaseOrderStageTasks } from "../schema/workflow.js";

export function taskRoleScope(roleKeys: readonly string[]) {
  return roleKeys.includes("administrator")
    ? sql`true`
    : inArray(purchaseOrderStageTasks.roleKey, [...roleKeys]);
}

export function taskScopeForSelectedUser(database: Database, userId: string) {
  return exists(
    database
      .select({ id: roles.id })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(
        and(
          eq(userRoles.userId, userId),
          or(
            eq(roles.key, "administrator"),
            eq(roles.key, purchaseOrderStageTasks.roleKey),
          ),
        ),
      ),
  );
}
