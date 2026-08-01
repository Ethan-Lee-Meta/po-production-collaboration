import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
} from "@po-flow/database";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ALL_PERMISSIONS } from "@po-flow/contracts";

import { ROLE_MATRIX } from "./auth/role-matrix.js";
import { prepareApplicationDatabase } from "./bootstrap.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("application database bootstrap", () => {
  let connection: DatabaseConnection;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 2);
    await migrateDatabase(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers" CASCADE',
    );
  });

  afterAll(async () => {
    await connection.close();
  });

  it("upgrades built-in permissions without replacing existing role ids", async () => {
    const legacyRoleId = "90000000-0000-4000-8000-000000000001";
    const administratorDefinition = ROLE_MATRIX.find(
      ({ key }) => key === "administrator",
    );
    if (!administratorDefinition) {
      throw new Error("Administrator role definition is missing");
    }
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "legacy-admin",
        displayName: "旧管理员",
        passwordHash: "not-used-by-this-test",
      })
      .returning({ id: schema.users.id });
    await connection.db.insert(schema.roles).values({
      id: legacyRoleId,
      key: "administrator",
      name: "旧管理员角色",
    });
    await connection.db.insert(schema.rolePermissions).values({
      roleId: legacyRoleId,
      permission: "system.admin",
    });
    if (!user) {
      throw new Error("Failed to create legacy administrator");
    }
    await connection.db.insert(schema.userRoles).values({
      userId: user.id,
      roleId: legacyRoleId,
    });

    await prepareApplicationDatabase(connection.db);

    const [administrator] = await connection.db
      .select()
      .from(schema.roles)
      .where(eq(schema.roles.key, "administrator"));
    const permissions = await connection.db
      .select({ permission: schema.rolePermissions.permission })
      .from(schema.rolePermissions)
      .where(eq(schema.rolePermissions.roleId, legacyRoleId));
    const [assignment] = await connection.db
      .select()
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, user.id));

    expect(administrator).toMatchObject({
      id: legacyRoleId,
      name: administratorDefinition.name,
    });
    expect(permissions.map(({ permission }) => permission).sort()).toEqual(
      [...ALL_PERMISSIONS].sort(),
    );
    expect(assignment?.roleId).toBe(legacyRoleId);
  });
});
