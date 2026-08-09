import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  CUSTOMER_SEEDS,
  createDatabase,
  type DatabaseConnection,
  DOCUMENT_TEMPLATE_SEEDS,
  migrateDatabase,
  OperationsRepository,
  schema,
} from "@po-flow/database";
import { writeEnvironmentIdentity } from "@po-flow/operations";
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { ALL_PERMISSIONS } from "@po-flow/contracts";

import { ROLE_MATRIX } from "./auth/role-matrix.js";
import { prepareApplicationDatabase } from "./bootstrap.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("application database bootstrap", () => {
  let connection: DatabaseConnection;
  const temporaryRoots: string[] = [];

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 2);
    await migrateDatabase(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "document_templates", "environment_instances" CASCADE',
    );
  });

  afterEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "document_templates", "environment_instances" CASCADE',
    );
    await Promise.all(
      temporaryRoots.splice(0).map((root) =>
        rm(root, {
          force: true,
          recursive: true,
        }),
      ),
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

    await prepareApplicationDatabase(connection.db, {
      synchronizeReferenceData: true,
    });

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

  it("only verifies migrations during normal API startup", async () => {
    const builtInCustomer = CUSTOMER_SEEDS[0];
    if (!builtInCustomer) {
      throw new Error("Built-in customer seed is missing");
    }
    await connection.db.insert(schema.customers).values({
      ...builtInCustomer,
      aliases: ["custom alias"],
      defaultCurrency: "CNY",
      name: "已编辑客户",
      parserKey: "custom-parser",
    });

    await prepareApplicationDatabase(connection.db);

    const [customer] = await connection.db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.code, builtInCustomer.code));
    const roles = await connection.db.select().from(schema.roles);

    expect(customer).toMatchObject({
      aliases: ["custom alias"],
      defaultCurrency: "CNY",
      name: "已编辑客户",
      parserKey: "custom-parser",
    });
    expect(roles).toHaveLength(0);
  });

  it("requires matching database and storage identities before startup", async () => {
    const storageRoot = await mkdtemp(
      path.join(tmpdir(), "po-flow-bootstrap-identity-"),
    );
    temporaryRoots.push(storageRoot);
    const instanceId = "90000000-0000-4000-8000-000000000010";
    const createdAt = "2026-08-09T08:00:00.000Z";
    await new OperationsRepository(connection.db).createEnvironmentIdentity({
      adopted: true,
      createdAt: new Date(createdAt),
      environment: "local",
      instanceId,
    });
    await writeEnvironmentIdentity(storageRoot, {
      createdAt,
      environment: "local",
      instanceId,
      version: 1,
    });

    await expect(
      prepareApplicationDatabase(connection.db, {
        environment: "local",
        storageRoot,
      }),
    ).resolves.toBeUndefined();
    await writeEnvironmentIdentity(storageRoot, {
      createdAt,
      environment: "local",
      instanceId: "90000000-0000-4000-8000-000000000011",
      version: 1,
    });
    await expect(
      prepareApplicationDatabase(connection.db, {
        environment: "local",
        storageRoot,
      }),
    ).rejects.toThrow("does not match");
  });

  it("does not overwrite edited built-in customers during explicit synchronization", async () => {
    const builtInCustomer = CUSTOMER_SEEDS[0];
    if (!builtInCustomer) {
      throw new Error("Built-in customer seed is missing");
    }
    await connection.db.insert(schema.customers).values({
      ...builtInCustomer,
      aliases: ["custom alias"],
      name: "已编辑客户",
    });

    await prepareApplicationDatabase(connection.db, {
      synchronizeReferenceData: true,
    });

    const [customer] = await connection.db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.code, builtInCustomer.code));

    expect(customer).toMatchObject({
      aliases: ["custom alias"],
      name: "已编辑客户",
    });
  });

  it("does not overwrite edited built-in document templates", async () => {
    const builtInTemplate = DOCUMENT_TEMPLATE_SEEDS[0];
    if (!builtInTemplate) {
      throw new Error("Built-in document template seed is missing");
    }
    await connection.db.insert(schema.documentTemplates).values({
      ...builtInTemplate,
      active: false,
      title: "管理员自定义模板",
      rules: { customerPolicy: "single", format: "xlsx", maxPurchaseOrders: 5 },
    });

    await prepareApplicationDatabase(connection.db, {
      synchronizeReferenceData: true,
    });

    const [template] = await connection.db
      .select()
      .from(schema.documentTemplates)
      .where(eq(schema.documentTemplates.key, builtInTemplate.key));
    expect(template).toMatchObject({
      active: false,
      title: "管理员自定义模板",
      rules: { customerPolicy: "single", format: "xlsx", maxPurchaseOrders: 5 },
    });
  });
});
