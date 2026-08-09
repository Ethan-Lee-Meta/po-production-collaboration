import { randomBytes } from "node:crypto";
import { SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY } from "@po-flow/contracts";
import {
  createDatabase,
  migrateDatabase,
  schema,
  seedWorkflowV3,
} from "@po-flow/database";
import { eq } from "drizzle-orm";

import { hashPassword } from "../auth/password.js";
import { seedRoleMatrix } from "../auth/role-matrix.js";
import { loadConfig } from "../config.js";

const workflowUsers = [
  {
    username: "liu-liang",
    displayName: "刘良",
    roleKey: "sales",
    responsibilityKey: "liu_liang",
    variant: "default",
  },
  {
    username: "xue-wangge",
    displayName: "薛旺革",
    roleKey: "yarn_warehouse",
    responsibilityKey: "xue_wangge",
    variant: "default",
  },
  {
    username: "peng-jiawei",
    displayName: "彭加伟",
    roleKey: "front_finishing",
    responsibilityKey: "peng_jiawei",
    variant: "odd",
  },
  {
    username: "ke-xiaojun",
    displayName: "柯小君",
    roleKey: "front_finishing",
    responsibilityKey: "ke_xiaojun",
    variant: "even",
  },
  {
    username: "hong",
    displayName: "洪总",
    roleKey: "back_finishing",
    responsibilityKey: "hong",
    variant: "default",
  },
  {
    username: "tang-debing",
    displayName: "唐德兵",
    roleKey: "accessories",
    responsibilityKey: "tang_debing",
    variant: "default",
  },
  {
    username: "lisa",
    displayName: "Lisa",
    roleKey: "shipping",
    responsibilityKey: "lisa",
    variant: "default",
  },
] as const;

const config = loadConfig(process.env);
const connection = createDatabase(config.databaseUrl, 2);
const credentials: Array<{ username: string; password: string }> = [];

try {
  await migrateDatabase(connection.db);
  await seedRoleMatrix(connection.db);
  await seedWorkflowV3(connection.db);

  for (const definition of workflowUsers) {
    const [existing] = await connection.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, definition.username))
      .limit(1);
    const password = randomBytes(12).toString("base64url");
    const passwordHash = existing ? undefined : await hashPassword(password);

    await connection.db.transaction(async (transaction) => {
      const [user] = existing
        ? await transaction
            .update(schema.users)
            .set({
              displayName: definition.displayName,
              state: "active",
              updatedAt: new Date(),
            })
            .where(eq(schema.users.id, existing.id))
            .returning({ id: schema.users.id })
        : await transaction
            .insert(schema.users)
            .values({
              username: definition.username,
              displayName: definition.displayName,
              passwordHash: passwordHash as string,
              mustChangePassword: true,
            })
            .returning({ id: schema.users.id });
      const [role] = await transaction
        .select({ id: schema.roles.id })
        .from(schema.roles)
        .where(eq(schema.roles.key, definition.roleKey))
        .limit(1);
      if (!user || !role) {
        throw new Error(`Could not provision ${definition.username}`);
      }
      await transaction
        .insert(schema.userRoles)
        .values({ userId: user.id, roleId: role.id })
        .onConflictDoNothing();
      await transaction
        .insert(schema.workflowResponsibilityAssignments)
        .values({
          responsibilityKey: definition.responsibilityKey,
          variant: definition.variant,
          roleKey: definition.roleKey,
          userId: user.id,
        })
        .onConflictDoUpdate({
          target: [
            schema.workflowResponsibilityAssignments.responsibilityKey,
            schema.workflowResponsibilityAssignments.variant,
          ],
          set: {
            roleKey: definition.roleKey,
            userId: user.id,
            updatedAt: new Date(),
          },
        });
      if (!existing) {
        await transaction.insert(schema.auditEvents).values({
          action: "identity.workflow_user_provisioned",
          actorId: user.id,
          entityType: "user",
          entityId: user.id,
          requestId: "create-workflow-users-cli",
          sourceClient: "cli",
        });
      }
    });

    if (!existing) {
      credentials.push({ username: definition.username, password });
    }
  }

  const [liuLiang] = await connection.db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.username, "liu-liang"))
    .limit(1);
  if (!liuLiang) {
    throw new Error("Expected Liu Liang workflow user");
  }
  await connection.db
    .insert(schema.workflowResponsibilityAssignments)
    .values({
      responsibilityKey: SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
      variant: "default",
      roleKey: "sales",
      userId: liuLiang.id,
    })
    .onConflictDoNothing();
  process.stdout.write(
    `${JSON.stringify({ created: credentials.length, credentials }, null, 2)}\n`,
  );
} finally {
  await connection.close();
}
