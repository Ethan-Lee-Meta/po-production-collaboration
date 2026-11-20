import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
  seedWorkflowV3,
} from "@po-flow/database";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "./app.js";
import { hashPassword } from "./auth/password.js";
import { ROLE_MATRIX, seedRoleMatrix } from "./auth/role-matrix.js";
import type { AppConfig } from "./config.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;
const wallisId = "10000000-0000-4000-8000-000000000001";

const config: AppConfig = {
  nodeEnv: "test",
  logLevel: "silent",
  host: "127.0.0.1",
  port: 8080,
  databaseUrl: testDatabaseUrl ?? "postgresql://unused",
  storageRoot: ".data/test-storage",
  publicOrigin: "http://127.0.0.1:4173",
  sessionCookieSecure: false,
  sessionTtlHours: 8,
  rolePreviewEnabled: false,
  uploadMaxBytes: 25 * 1_024 * 1_024,
};

function authCookies(setCookie: string | string[] | undefined) {
  const pairs = (Array.isArray(setCookie) ? setCookie : [setCookie])
    .map((value) => value?.split(";", 1)[0])
    .filter((value): value is string => Boolean(value));
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) throw new Error("Expected authentication cookies");
  return { cookie: pairs.join("; "), csrf };
}

describeWithDatabase("global progress read scope", () => {
  let app: FastifyInstance;
  let connection: DatabaseConnection;
  let auth: Map<string, { cookie: string; csrf: string }>;
  let userIds: Map<string, string>;

  beforeEach(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    app = await buildApp({ config, databaseConnection: connection });
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "workflow_templates" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    await seedWorkflowV3(connection.db);

    const passwordHash = await hashPassword("correct-password");
    const insertedUsers = await connection.db
      .insert(schema.users)
      .values([
        { username: "admin", displayName: "管理员", passwordHash },
        { username: "sales", displayName: "营业", passwordHash },
        { username: "operator", displayName: "生产人员", passwordHash },
        { username: "multi", displayName: "多岗位测试", passwordHash },
        { username: "viewer", displayName: "只读人员", passwordHash },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    userIds = new Map(insertedUsers.map((user) => [user.username, user.id]));

    for (const [username, roleKey] of [
      ["admin", "administrator"],
      ["sales", "sales"],
      ["operator", "front_finishing"],
      ["viewer", "viewer"],
      ["multi", "sales"],
      ["multi", "front_finishing"],
      ["multi", "back_finishing"],
      ["multi", "yarn_warehouse"],
      ["multi", "accessories"],
      ["multi", "shipping"],
      ["multi", "production"],
      ["multi", "miniapp_administrator"],
    ] as const) {
      const userId = userIds.get(username);
      const role = ROLE_MATRIX.find((candidate) => candidate.key === roleKey);
      if (!userId || !role) throw new Error(`Expected ${username} role setup`);
      await connection.db
        .insert(schema.userRoles)
        .values({ roleId: role.id, userId });
    }

    auth = new Map();
    for (const [index, username] of [
      "admin",
      "sales",
      "operator",
      "multi",
      "viewer",
    ].entries()) {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: `127.0.8.${40 + index}`,
        payload: { username, password: "correct-password" },
      });
      expect(login.statusCode).toBe(200);
      auth.set(username, authCookies(login.headers["set-cookie"]));
    }
  });

  afterEach(async () => {
    await app.close();
  });

  function requiredAuth(username: string) {
    const value = auth.get(username);
    if (!value) throw new Error(`Expected ${username} authentication`);
    return value;
  }

  async function createAndActivate(orderedQuantity = 1_000) {
    const admin = requiredAuth("admin");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        customerId: wallisId,
        poNumber: "PO-SCOPE-1",
        customerStyle: "BYY15526",
        descriptionZh: "长款缝线开衫",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-01",
      },
    });
    expect(created.statusCode).toBe(201);
    const purchaseOrder = created.json() as { id: string; rowVersion: number };
    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/workflow/activate`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: { expectedRowVersion: purchaseOrder.rowVersion },
    });
    expect(activated.statusCode).toBe(201);
    return purchaseOrder;
  }

  it("allows viewer and sales to read every task while production roles remain scoped to mine", async () => {
    await createAndActivate();

    for (const username of ["viewer", "sales"] as const) {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/workflow-tasks?scope=all&bucket=all",
        headers: { cookie: requiredAuth(username).cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ total: 13 });
      expect(response.json().items).toHaveLength(13);
    }

    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all",
      headers: { cookie: requiredAuth("operator").cookie },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("FORBIDDEN");
  });

  it("allows a sales account to edit an unassigned sales task and keeps a viewer read-only", async () => {
    await createAndActivate();
    const viewer = requiredAuth("viewer");
    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&stageKey=production_order",
      headers: { cookie: viewer.cookie },
    });
    expect(listed.statusCode).toBe(200);
    const task = listed.json().items[0] as { id: string } | undefined;
    expect(task?.id).toBeTruthy();
    if (!task) throw new Error("Expected an unassigned production-order task");

    for (const username of ["viewer", "sales"] as const) {
      const detail = await app.inject({
        method: "GET",
        url: `/api/v1/workflow-tasks/${task.id}`,
        headers: { cookie: requiredAuth(username).cookie },
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toMatchObject({
        id: task.id,
        canEdit: username === "sales",
      });
    }

    const forbidden = await app.inject({
      method: "GET",
      url: `/api/v1/workflow-tasks/${task.id}`,
      headers: { cookie: requiredAuth("operator").cookie },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("FORBIDDEN");
  });

  it("keeps an assigned read-only task non-editable in task details", async () => {
    await createAndActivate();
    const viewer = requiredAuth("viewer");
    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&stageKey=production_order",
      headers: { cookie: viewer.cookie },
    });
    expect(listed.statusCode).toBe(200);
    const task = listed.json().items[0] as { id: string } | undefined;
    const viewerId = userIds.get("viewer");
    if (!task || !viewerId) throw new Error("Expected viewer task fixture");
    await connection.db
      .update(schema.purchaseOrderStageTasks)
      .set({ assigneeUserId: viewerId })
      .where(eq(schema.purchaseOrderStageTasks.id, task.id));

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/workflow-tasks/${task.id}`,
      headers: { cookie: viewer.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      id: task.id,
      canEdit: false,
      editBlockReason: "read_only_account",
    });
  });

  it("returns explicit edit rights and block reasons for full PO progress", async () => {
    const purchaseOrder = await createAndActivate();

    const viewerProgress = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/progress`,
      headers: { cookie: requiredAuth("viewer").cookie },
    });
    expect(viewerProgress.statusCode).toBe(200);
    expect(viewerProgress.json().tasks).toHaveLength(13);
    expect(
      viewerProgress
        .json()
        .tasks.every(
          (task: { canEdit: boolean; editBlockReason: string }) =>
            !task.canEdit && task.editBlockReason === "read_only_account",
        ),
    ).toBe(true);

    const salesProgress = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/progress`,
      headers: { cookie: requiredAuth("sales").cookie },
    });
    expect(salesProgress.statusCode).toBe(200);
    expect(salesProgress.json().tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stageKey: "production_order",
          canEdit: true,
          editBlockReason: null,
        }),
        expect.objectContaining({
          stageKey: "sales_samples",
          canEdit: false,
          editBlockReason: "task_not_ready",
        }),
        expect.objectContaining({
          stageKey: "yarn_arrival",
          canEdit: false,
          editBlockReason: "task_not_assigned",
        }),
      ]),
    );

    const adminProgress = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/progress`,
      headers: { cookie: requiredAuth("admin").cookie },
    });
    expect(adminProgress.statusCode).toBe(200);
    expect(
      adminProgress
        .json()
        .tasks.some(
          (task: { canEdit: boolean; editBlockReason: string | null }) =>
            task.canEdit && task.editBlockReason === null,
        ),
    ).toBe(true);
  });

  function call(
    user: string,
    method: "GET" | "POST" | "PATCH",
    path: string,
    payload?: Record<string, unknown>,
  ) {
    const session = requiredAuth(user);
    return app.inject({
      method,
      url: "/api/v1" + path,
      headers: {
        cookie: session.cookie,
        "x-csrf-token": session.csrf,
        "x-client-kind": user === "admin" ? "web" : "miniapp",
      },
      ...(payload ? { payload } : {}),
    });
  }

  it("sends calendar control types to released mini programs without changing the workflow snapshot", async () => {
    const po = await createAndActivate(100);
    const path = "/purchase-orders/" + po.id + "/progress";
    const mini = (await call("multi", "GET", path)).json();
    const web = (await call("admin", "GET", path)).json();
    for (const [stage, key, storedType, controlType] of [
      ["production_order", "production_order_opened_at", "text", "date"],
      ["yarn_arrival", "yarn_arrived_at", "text", "date"],
      ["accessories_arrival", "accessories_arrived_at", "datetime", "date"],
      ["shipping", "booking_date", "date", "date"],
      ["back_preparation", "washing_quantity", "number", "number"],
      ["special_back", "special_process_factory", "text", "text"],
    ] as const) {
      const byStage = (t: { stageKey: string }) => t.stageKey === stage;
      const byKey = (f: { key: string }) => f.key === key;
      const summary = mini.tasks.find(byStage);
      const source = web.tasks.find(byStage).fields.find(byKey);
      expect(source.type).toBe(storedType);
      expect(summary.fields.find(byKey)).toEqual({
        ...source,
        type: controlType,
      });
      const detail = await call(
        "multi",
        "GET",
        "/workflow-tasks/" + summary.id,
      );
      expect(detail.statusCode).toBe(200);
      expect(detail.json().fields.find(byKey)).toMatchObject({
        key,
        type: controlType,
        status: source.status,
      });
    }
  });

  async function stageFor(poId: string, stageKey: string) {
    const response = await call(
      "multi",
      "GET",
      "/purchase-orders/" + poId + "/progress",
    );
    expect(response.statusCode).toBe(200);
    const stage = response
      .json()
      .tasks.find((t: { stageKey: string }) => t.stageKey === stageKey);
    if (!stage) throw new Error("Missing fixture stage " + stageKey);
    return stage;
  }

  async function getField(taskId: string, key: string) {
    const detail = await call("multi", "GET", "/workflow-tasks/" + taskId);
    expect(detail.statusCode).toBe(200);
    const field = detail
      .json()
      .fields.find((f: { key: string }) => f.key === key);
    if (!field?.status) throw new Error("Missing fixture field " + key);
    return field.status;
  }

  const fieldPath = (id: string, key: string) =>
    "/workflow-tasks/" + id + "/fields/" + key;
  async function report(
    id: string,
    key: string,
    input: Record<string, unknown>,
    user = "multi",
  ) {
    const field = await getField(id, key);
    const r = await call(user, "PATCH", fieldPath(id, key), {
      ...input,
      expectedVersion: field.version,
    });
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  }

  it("corrects a completed role task date once, preserves time, records actors and relocks an untouched downstream stage", async () => {
    const po = await createAndActivate(182);
    const { id } = await stageFor(po.id, "production_order");
    const key = "production_order_opened_at";
    await report(
      id,
      key,
      { kind: "value", value: "2026-09-08 10:30" },
      "sales",
    );
    const path = fieldPath(id, key) + "/corrections";
    const current = await getField(id, key);
    const body = {
      key: crypto.randomUUID(),
      expectedVersion: current.version,
      reason: "日期误选",
      change: { kind: "value", value: "2026-09-09" },
    };
    for (const user of ["operator", "viewer"])
      expect((await call(user, "POST", path, body)).statusCode).toBe(403);
    expect(
      (
        await call("multi", "POST", path, {
          ...body,
          change: { kind: "value", value: "2026-02-30" },
        })
      ).statusCode,
    ).toBe(400);
    const [first, repeat] = await Promise.all([
      call("multi", "POST", path, body),
      call("multi", "POST", path, body),
    ]);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual(repeat.json());
    expect(first.json().status).toBe("applied");
    expect(await getField(id, key)).toMatchObject({
      value: "2026-09-09 10:30",
      version: current.version + 1,
    });
    expect(
      (await call("multi", "POST", path, { ...body, key: crypto.randomUUID() }))
        .statusCode,
    ).toBe(409);
    expect(await stageFor(po.id, "yarn_arrival")).toMatchObject({
      state: "ready",
    });
    const undo = await call("sales", "POST", path, {
      ...body,
      key: crypto.randomUUID(),
      expectedVersion: current.version + 1,
      change: { kind: "retract" },
    });
    expect(undo.json().status).toBe("applied");
    expect(await stageFor(po.id, "yarn_arrival")).toMatchObject({
      state: "locked",
    });
    expect(await getField(id, key)).toMatchObject({
      value: null,
      state: "ready",
    });
    const detail = (await call("multi", "GET", "/workflow-tasks/" + id)).json();
    expect(detail.corrections).toHaveLength(2);
    expect(detail.corrections).toContainEqual(
      expect.objectContaining({
        requester: "多岗位测试",
        beforeValue: "2026-09-08 10:30",
        afterValue: "2026-09-09 10:30",
      }),
    );
  });

  it("revises one quantity entry, preserves coworker additions and protects real downstream figures during review", async () => {
    const po = await createAndActivate(182);
    const opened = await stageFor(po.id, "production_order");
    const yarn = await stageFor(po.id, "yarn_arrival");
    await report(opened.id, "production_order_opened_at", {
      kind: "value",
      value: "2026-09-09",
    });
    await report(yarn.id, "yarn_arrived_at", {
      kind: "value",
      value: "2026-09-10",
    });
    const front = await stageFor(po.id, "front_finishing");
    const active = front.fields.filter(
      (f: { applicable?: boolean }) => f.applicable !== false,
    );
    const knitting = active.find((f: { key: string }) =>
      f.key.endsWith("knitting_quantity"),
    ).key;
    const linking = active.find((f: { key: string }) =>
      f.key.endsWith("linking_quantity"),
    ).key;
    for (const f of active.filter((f: { key: string }) =>
      f.key.endsWith("_at"),
    ))
      await report(front.id, f.key, { kind: "value", value: "2026-09-10" });
    const quantity = (addition: number) => ({
      kind: "quantity",
      addition,
      overproductionConfirmed: false,
    });
    const original = await report(
      front.id,
      knitting,
      quantity(100),
      "operator",
    );
    const coworker = await report(front.id, knitting, quantity(20));
    await report(front.id, linking, quantity(120), "operator");
    const mid = await stageFor(po.id, "back_preparation");
    const wash = await report(mid.id, "washing_quantity", quantity(95));
    async function adjust(
      id: string,
      field: string,
      eventId: string,
      amount: number,
    ) {
      const { version } = await getField(id, field);
      return call("multi", "POST", fieldPath(id, field) + "/corrections", {
        key: crypto.randomUUID(),
        expectedVersion: version,
        reason: "复核原始报数",
        change: { kind: "quantity", eventId, amount },
      });
    }
    expect(
      (await adjust(front.id, knitting, original.eventId, 90)).json().status,
    ).toBe("applied");
    expect((await getField(front.id, knitting)).numericValue).toBe(110);
    const entries = (
      await call("multi", "GET", "/workflow-tasks/" + front.id)
    ).json().quantityEntries;
    expect(entries).toContainEqual(
      expect.objectContaining({
        id: original.eventId,
        originalAmount: 100,
        effectiveAmount: 90,
        actor: "生产人员",
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        id: coworker.eventId,
        originalAmount: 20,
        effectiveAmount: 20,
        actor: "多岗位测试",
      }),
    );
    const pending = (
      await adjust(front.id, knitting, original.eventId, 70)
    ).json();
    expect(pending).toMatchObject({
      status: "pending",
      reviewReason: expect.stringContaining("95"),
    });
    expect((await getField(front.id, knitting)).numericValue).toBe(110);
    expect(
      (await adjust(front.id, knitting, original.eventId, 70)).json().id,
    ).toBe(pending.id);
    const review = "/progress-corrections/" + pending.id + "/review";
    const decision = { decision: "approve", note: "双方核对记录" };
    expect((await call("multi", "POST", review, decision)).statusCode).toBe(
      403,
    );
    expect((await call("admin", "POST", review, decision)).statusCode).toBe(
      409,
    );
    expect((await getField(mid.id, "washing_quantity")).numericValue).toBe(95);
    expect(
      (await adjust(mid.id, "washing_quantity", wash.eventId, 85)).json()
        .status,
    ).toBe("applied");
    expect(
      (await call("admin", "POST", review, decision)).json(),
    ).toMatchObject({ status: "applied" });
    expect((await getField(front.id, knitting)).numericValue).toBe(90);
    expect((await getField(mid.id, "washing_quantity")).numericValue).toBe(85);
    const summary = (
      await call("admin", "GET", "/purchase-orders/" + po.id + "/progress")
    ).json();
    expect(summary.canReviewCorrections).toBe(true);
    expect(summary.corrections).toContainEqual(
      expect.objectContaining({
        id: pending.id,
        reviewer: "管理员",
        decisionNote: decision.note,
        reviewedAt: expect.any(String),
      }),
    );
    const last = (await adjust(front.id, knitting, coworker.eventId, 0)).json();
    expect(last.status).toBe("pending");
    expect(
      (
        await call(
          "admin",
          "POST",
          "/progress-corrections/" + last.id + "/review",
          { decision: "reject", note: "下游已实际洗水" },
        )
      ).json().status,
    ).toBe("rejected");
    expect((await getField(front.id, knitting)).numericValue).toBe(90);
  });

  it("requires approval on a finished order and only accepts explanations on cancelled orders", async () => {
    const po = await createAndActivate(182);
    const { id } = await stageFor(po.id, "production_order");
    const key = "production_order_opened_at";
    await report(id, key, { kind: "value", value: "2026-09-08" });
    const { version } = await getField(id, key);
    const path = fieldPath(id, key) + "/corrections";
    const input = {
      key: crypto.randomUUID(),
      expectedVersion: version,
      reason: "核对出单日",
      change: { kind: "value", value: "2026-09-09" },
    };
    await connection.db
      .update(schema.purchaseOrders)
      .set({ state: "completed" })
      .where(eq(schema.purchaseOrders.id, po.id));
    const pending = (await call("sales", "POST", path, input)).json();
    expect(pending.status).toBe("pending");
    expect((await getField(id, key)).value).toBe("2026-09-08");
    expect(
      (
        await call(
          "admin",
          "POST",
          "/progress-corrections/" + pending.id + "/review",
          { decision: "approve", note: "已核对" },
        )
      ).json().status,
    ).toBe("applied");
    expect((await getField(id, key)).value).toBe("2026-09-09");
    await connection.db
      .update(schema.purchaseOrders)
      .set({ state: "cancelled" })
      .where(eq(schema.purchaseOrders.id, po.id));
    expect(
      (
        await call("sales", "POST", path, {
          ...input,
          key: crypto.randomUUID(),
          expectedVersion: version + 1,
          change: { kind: "retract" },
        })
      ).statusCode,
    ).toBe(400);
    const note = await call("sales", "POST", path, {
      ...input,
      key: crypto.randomUUID(),
      expectedVersion: version + 1,
      change: { kind: "note" },
    });
    expect(note.json().status).toBe("applied");
    expect((await getField(id, key)).value).toBe("2026-09-09");
  });

  it("uses the same global or role task scope in the overview metrics", async () => {
    await createAndActivate();

    for (const username of ["viewer", "sales"] as const) {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/overview",
        headers: { cookie: requiredAuth(username).cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().metrics).toMatchObject({
        activePurchaseOrders: 1,
        readyTasks: 1,
        waitingTasks: 11,
      });
    }

    const operatorOverview = await app.inject({
      method: "GET",
      url: "/api/v1/overview",
      headers: { cookie: requiredAuth("operator").cookie },
    });
    expect(operatorOverview.statusCode).toBe(200);
    expect(operatorOverview.json().metrics).toMatchObject({
      activePurchaseOrders: 1,
      readyTasks: 0,
      waitingTasks: 2,
    });
  });

  it.each([false, true])(
    "routes a shared sales task through the miniapp API (legacy assignee %s)",
    async (legacy) => {
      const po = await createAndActivate(182);
      const sales = requiredAuth("sales");
      const { items } = (
        await app.inject({
          method: "GET",
          url: "/api/v1/workflow-tasks?scope=mine&bucket=all",
          headers: { cookie: sales.cookie },
        })
      ).json();
      expect(items.map((item: { stageKey: string }) => item.stageKey)).toEqual([
        "production_order",
        "sales_samples",
      ]);
      const opened = items[0];
      expect(opened.assigneeUserId).toBeNull();
      if (legacy) {
        const oldAssignee = userIds.get("operator");
        if (!oldAssignee)
          throw new Error("Missing historical assignee fixture");
        await connection.db
          .update(schema.purchaseOrderStageTasks)
          .set({ assigneeUserId: oldAssignee })
          .where(eq(schema.purchaseOrderStageTasks.id, opened.id));
      }
      async function patch(username: string, id: string, key: string) {
        const session = requiredAuth(username);
        return app.inject({
          method: "PATCH",
          url: `/api/v1/workflow-tasks/${id}/fields/${key}`,
          headers: {
            cookie: session.cookie,
            "x-csrf-token": session.csrf,
            "x-client-kind": "miniapp",
          },
          payload: {
            kind: "value",
            value: "2026-09-09 10:30",
            expectedVersion: 0,
          },
        });
      }
      const ready = await app.inject({
        method: "GET",
        url: `/api/v1/workflow-tasks/${opened.id}`,
        headers: { cookie: requiredAuth("multi").cookie },
      });
      expect(ready.json()).toMatchObject({
        canEdit: true,
        editBlockReason: null,
      });
      const key = "production_order_opened_at";
      expect((await patch("operator", opened.id, key)).statusCode).toBe(403);
      expect((await patch("viewer", opened.id, key)).statusCode).toBe(403);
      const summaryUrl = `/api/v1/purchase-orders/${po.id}/progress`;
      const getSummary = async () =>
        (
          await app.inject({
            method: "GET",
            url: summaryUrl,
            headers: { cookie: requiredAuth("multi").cookie },
          })
        ).json();
      const yarn = (await getSummary()).tasks.find(
        (task: { stageKey: string }) => task.stageKey === "yarn_arrival",
      );
      expect(
        (await patch("multi", yarn.id, "yarn_arrived_at")).statusCode,
      ).toBe(409);
      const saved = await patch("multi", opened.id, key);
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toMatchObject({
        taskState: "complete",
        releasedQuantity: 182,
        field: { value: "2026-09-09 10:30", updatedBy: userIds.get("multi") },
      });
      expect((await patch("sales", opened.id, key)).statusCode).toBe(409);
      expect((await getSummary()).tasks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            stageKey: "yarn_arrival",
            state: "ready",
            canEdit: true,
          }),
          expect.objectContaining({
            stageKey: "front_finishing",
            state: "locked",
            canEdit: false,
          }),
        ]),
      );
      const [event] = await connection.db
        .select()
        .from(schema.statusEvents)
        .where(eq(schema.statusEvents.id, saved.json().eventId));
      expect(event).toMatchObject({
        actorId: userIds.get("multi"),
        sourceClient: "miniapp",
      });
    },
  );
});
