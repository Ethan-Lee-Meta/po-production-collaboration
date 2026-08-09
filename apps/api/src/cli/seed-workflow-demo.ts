import { randomBytes } from "node:crypto";

import {
  SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
  type V3FieldDefinition,
} from "@po-flow/contracts";
import {
  createDatabase,
  migrateDatabase,
  ProgressRepository,
  PurchaseOrderRepository,
  schema,
  seedCustomers,
  seedWorkflowV3,
  WorkflowRepository,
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
const databaseUrl = new URL(config.databaseUrl);
if (
  config.nodeEnv !== "development" ||
  !["127.0.0.1", "localhost", "::1"].includes(databaseUrl.hostname) ||
  process.env.CONFIRM_LOCAL_WORKFLOW_DEMO !== "true"
) {
  throw new Error(
    "This command only runs against a local development database with CONFIRM_LOCAL_WORKFLOW_DEMO=true.",
  );
}

const connection = createDatabase(config.databaseUrl, 2);
const workflows = new WorkflowRepository(connection.db);
const progress = new ProgressRepository(connection.db);
const purchaseOrders = new PurchaseOrderRepository(connection.db);
const personIds = new Map<string, string>();
let administratorId: string | undefined;
const runId = new Date()
  .toISOString()
  .replace(/[-:.TZ]/g, "")
  .slice(0, 14);

function actor(userId: string) {
  return {
    id: userId,
    isAdmin: false,
    requestId: `local-workflow-demo-${runId}`,
    sourceClient: "local-workflow-demo",
  };
}

function requiredPerson(username: string) {
  const id = personIds.get(username);
  if (!id) throw new Error(`Missing local test identity: ${username}`);
  return id;
}

function administratorActor() {
  if (!administratorId) {
    throw new Error("Missing local administrator identity");
  }
  return {
    ...actor(administratorId),
    isAdmin: true,
  };
}

function textValue(field: V3FieldDefinition) {
  switch (field.type) {
    case "boolean":
      return true;
    case "date":
      return "2026-08-04";
    case "datetime":
      return "2026-08-04 10:00";
    default:
      return "2026-08-04 10:00";
  }
}

async function provisionWorkflowUsers() {
  for (const definition of workflowUsers) {
    const [existing] = await connection.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, definition.username))
      .limit(1);
    const passwordHash = existing
      ? undefined
      : await hashPassword(randomBytes(24).toString("base64url"));
    const [user] = existing
      ? await connection.db
          .update(schema.users)
          .set({ displayName: definition.displayName, state: "active" })
          .where(eq(schema.users.id, existing.id))
          .returning({ id: schema.users.id })
      : await connection.db
          .insert(schema.users)
          .values({
            username: definition.username,
            displayName: definition.displayName,
            passwordHash: passwordHash as string,
          })
          .returning({ id: schema.users.id });
    if (!user) throw new Error(`Could not provision ${definition.username}`);
    const [role] = await connection.db
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(eq(schema.roles.key, definition.roleKey))
      .limit(1);
    if (!role) throw new Error(`Missing role ${definition.roleKey}`);
    await connection.db
      .insert(schema.userRoles)
      .values({ userId: user.id, roleId: role.id })
      .onConflictDoNothing();
    await workflows.assignResponsibility({
      responsibilityKey: definition.responsibilityKey,
      variant: definition.variant,
      roleKey: definition.roleKey,
      userId: user.id,
      updatedBy: user.id,
    });
    personIds.set(definition.username, user.id);
  }
  await workflows.assignResponsibility({
    responsibilityKey: SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
    variant: "default",
    roleKey: "sales",
    userId: requiredPerson("liu-liang"),
    updatedBy: requiredPerson("liu-liang"),
  });
}

async function createScenario(
  suffix: string,
  descriptionZh: string,
  orderedQuantity: number,
) {
  const [customer] = await connection.db
    .select({ id: schema.customers.id })
    .from(schema.customers)
    .orderBy(schema.customers.code)
    .limit(1);
  if (!customer) throw new Error("Expected a seeded customer");
  const purchaseOrder = await purchaseOrders.create(
    {
      customerId: customer.id,
      poNumber: `LOCAL-DEMO-${suffix}-${runId}`,
      customerStyle: `DEMO-${suffix}`,
      descriptionOriginal: descriptionZh,
      descriptionZh,
      colorOriginal: "Test",
      colorZh: "测试色",
      destinationCountry: "GB",
      freightMethodOriginal: "SEA",
      freightMethodZh: "海运",
      orderedQuantity,
      orderDate: "2026-08-04",
      exFactoryDate: "2026-09-15",
      extraData: { isTest: true, localWorkflowDemo: true, scenario: suffix },
    },
    administratorActor(),
  );
  if (!purchaseOrder)
    throw new Error("Local test PO creation did not return a record");
  await workflows.activatePurchaseOrder(
    purchaseOrder.id,
    purchaseOrder.rowVersion,
    actor(requiredPerson("liu-liang")),
  );
  return purchaseOrder.id;
}

async function fillStage(
  purchaseOrderId: string,
  stageKey: string,
  quantity: number,
) {
  const snapshot = await workflows.findPurchaseOrderProgress(purchaseOrderId);
  const task = snapshot?.tasks.find(
    (candidate) => candidate.stageKey === stageKey,
  );
  if (!task?.assigneeUserId) {
    throw new Error(`No assigned task for ${stageKey}`);
  }
  for (const field of task.fields) {
    if (!field.applicable || !field.required || !field.status) continue;
    if (field.status.state === "complete" || field.status.state === "skipped") {
      continue;
    }
    const input =
      field.type === "number"
        ? {
            kind: "quantity" as const,
            addition: quantity,
            expectedVersion: field.status.version,
            overproductionConfirmed: false,
          }
        : {
            kind: "value" as const,
            value: textValue(field),
            expectedVersion: field.status.version,
          };
    await progress.updateField(
      task.id,
      field.key,
      input,
      actor(task.assigneeUserId),
    );
  }
}

async function decideNoSpecialProcess(purchaseOrderId: string) {
  await progress.decideSpecialProcess(
    purchaseOrderId,
    {
      expectedVersion: 0,
      frontRequired: false,
      backRequired: false,
      reason: "本地流程测试：不需要特殊工序",
    },
    actor(requiredPerson("liu-liang")),
  );
}

async function summarize(purchaseOrderId: string) {
  const snapshot = await workflows.findPurchaseOrderProgress(purchaseOrderId);
  if (!snapshot) throw new Error("Expected a workflow snapshot");
  return {
    id: snapshot.purchaseOrder.id,
    poNumber: snapshot.purchaseOrder.poNumber,
    batchNumber: snapshot.purchaseOrder.batchNumber,
    state: snapshot.purchaseOrder.state,
    stages: snapshot.tasks.map((task) => ({
      key: task.stageKey,
      state: task.state,
      releasedQuantity: task.releasedQuantity,
      assignee: task.assigneeName,
    })),
  };
}

try {
  await migrateDatabase(connection.db);
  await seedRoleMatrix(connection.db);
  await seedCustomers(connection.db);
  await seedWorkflowV3(connection.db);
  const [administrator] = await connection.db
    .select({ id: schema.users.id })
    .from(schema.users)
    .innerJoin(schema.userRoles, eq(schema.userRoles.userId, schema.users.id))
    .innerJoin(schema.roles, eq(schema.roles.id, schema.userRoles.roleId))
    .where(eq(schema.roles.key, "administrator"))
    .limit(1);
  administratorId = administrator?.id;
  if (!administratorId) {
    throw new Error("Run admin:create before workflow:demo");
  }
  await provisionWorkflowUsers();

  const full = await createScenario(
    "FULL",
    "【本地流程测试】全流程完成",
    1_000,
  );
  await decideNoSpecialProcess(full);
  for (const stageKey of [
    "production_order",
    "yarn_arrival",
    "front_finishing",
    "back_preparation",
    "accessories_arrival",
    "back_finishing",
    "sales_samples",
    "shipping",
    "delivery",
  ]) {
    await fillStage(full, stageKey, 1_000);
  }

  const intermediate = await createScenario(
    "MID",
    "【本地流程测试】中间节点部分完成",
    800,
  );
  await fillStage(intermediate, "production_order", 800);
  await fillStage(intermediate, "yarn_arrival", 800);
  await fillStage(intermediate, "front_finishing", 300);

  const partialFinal = await createScenario(
    "PARTIAL-FINAL",
    "【本地流程测试】部分数量到交货",
    1_000,
  );
  await decideNoSpecialProcess(partialFinal);
  for (const stageKey of [
    "production_order",
    "yarn_arrival",
    "front_finishing",
    "back_preparation",
    "accessories_arrival",
    "back_finishing",
    "sales_samples",
    "shipping",
    "delivery",
  ]) {
    await fillStage(
      partialFinal,
      stageKey,
      stageKey === "production_order" ||
        stageKey === "yarn_arrival" ||
        stageKey === "accessories_arrival" ||
        stageKey === "sales_samples" ||
        stageKey === "shipping" ||
        stageKey === "delivery"
        ? 1_000
        : 300,
    );
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        localOnly: true,
        specialProcessDelegate: "刘良",
        scenarios: {
          full: await summarize(full),
          intermediate: await summarize(intermediate),
          partialFinal: await summarize(partialFinal),
        },
      },
      null,
      2,
    )}\n`,
  );
} finally {
  await connection.close();
}
