import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { ApplicationError } from "../plugins/error-handler.js";

const SESSION_TTL_MS = 2 * 60 * 60 * 1_000;
const MAX_SESSIONS = 200;

interface DemoStatus {
  numericValue?: number;
  state: string;
  updatedAt: string;
  value?: boolean | number | string;
  version: number;
}

interface DemoField {
  applicable: boolean;
  column: string;
  key: string;
  label: string;
  required: boolean;
  status: DemoStatus;
  type: "boolean" | "date" | "number" | "text";
  unit?: string;
}

interface DemoTask {
  assigneeName: string;
  batchNumber: string;
  canEdit: boolean;
  colorZh: string;
  customerCode: string;
  customerId: string;
  customerName: string;
  customerStyle: string;
  descriptionZh: string;
  destinationCountry: string;
  exFactoryDate: string;
  fields: DemoField[];
  id: string;
  orderedQuantity: number;
  poNumber: string;
  purchaseOrderId: string;
  releasedQuantity: number;
  sequence: number;
  stageKey: string;
  stageLabel: string;
  state: string;
  updatedAt: string;
}

interface DemoPurchaseOrder {
  batchNumber: string;
  colorOriginal: string;
  colorZh: string;
  customerCode: string;
  customerId: string;
  customerName: string;
  customerStyle: string;
  descriptionOriginal: string;
  descriptionZh: string;
  destinationCountry: string;
  exFactoryDate: string;
  id: string;
  orderedQuantity: number;
  poNumber: string;
  state: string;
  updatedAt: string;
}

interface DemoTimelineItem {
  action: string;
  actorId: string | null;
  actorName: string | null;
  actorUsername: string | null;
  createdAt: string;
  cumulativeQuantity: number | null;
  eventSource: "status" | "system";
  fieldLabel: string | null;
  id: string;
  quantityDelta: number | null;
  reason: string | null;
  releasedQuantity: number | null;
  sourceClient: string;
  stageLabel: string | null;
}

interface DemoDecision {
  backRequired: boolean;
  decidedAt: string;
  frontRequired: boolean;
  reason: string;
  required: boolean;
  version: number;
}

interface DemoSession {
  decisions: Record<string, DemoDecision>;
  expiresAt: number;
  purchaseOrders: DemoPurchaseOrder[];
  tasks: DemoTask[];
  timelines: Record<string, DemoTimelineItem[]>;
}

const fieldUpdateSchema = z.discriminatedUnion("kind", [
  z.object({
    addition: z.number().positive(),
    expectedVersion: z.number().int().nonnegative(),
    kind: z.literal("quantity"),
    note: z.string().max(1_000).optional(),
    overproductionConfirmed: z.boolean().optional(),
  }),
  z.object({
    expectedVersion: z.number().int().nonnegative(),
    kind: z.literal("value"),
    note: z.string().max(1_000).optional(),
    value: z.union([z.boolean(), z.string().min(1).max(1_000)]),
  }),
  z.object({
    expectedVersion: z.number().int().nonnegative(),
    kind: z.literal("complete"),
    reason: z.string().min(1).max(1_000),
  }),
]);

const decisionSchema = z.object({
  backRequired: z.boolean(),
  expectedVersion: z.number().int().nonnegative(),
  frontRequired: z.boolean(),
  reason: z.string().max(1_000).optional(),
});

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function demoFixtures(): Omit<DemoSession, "expiresAt"> {
  const customerId = "demo-customer-jy";
  const activePo: DemoPurchaseOrder = {
    id: "demo-po-active",
    customerId,
    customerCode: "DEMO",
    customerName: "示例品牌客户",
    poNumber: "PO-DEMO-260829",
    batchNumber: "JY-DEMO-01",
    customerStyle: "KN-2608",
    descriptionOriginal: "Knitted pullover",
    descriptionZh: "针织套头衫",
    colorOriginal: "Forest Green",
    colorZh: "森林绿",
    destinationCountry: "英国",
    orderedQuantity: 800,
    exFactoryDate: "2026-09-18",
    state: "active",
    updatedAt: "2026-08-29T09:20:00.000Z",
  };
  const completedPo: DemoPurchaseOrder = {
    ...activePo,
    id: "demo-po-completed",
    poNumber: "PO-DEMO-260815",
    batchNumber: "JY-DEMO-00",
    customerStyle: "KN-2588",
    descriptionOriginal: "Fine knit cardigan",
    descriptionZh: "精纺针织开衫",
    colorOriginal: "Ivory",
    colorZh: "象牙白",
    orderedQuantity: 500,
    exFactoryDate: "2026-08-26",
    state: "completed",
    updatedAt: "2026-08-26T08:30:00.000Z",
  };
  const activeTask: DemoTask = {
    id: "demo-task-sales",
    purchaseOrderId: activePo.id,
    customerId,
    customerCode: activePo.customerCode,
    customerName: activePo.customerName,
    poNumber: activePo.poNumber,
    batchNumber: activePo.batchNumber,
    customerStyle: activePo.customerStyle,
    descriptionZh: activePo.descriptionZh,
    colorZh: activePo.colorZh,
    destinationCountry: activePo.destinationCountry,
    exFactoryDate: activePo.exFactoryDate,
    orderedQuantity: activePo.orderedQuantity,
    releasedQuantity: 320,
    sequence: 1,
    stageKey: "sales",
    stageLabel: "营业确认",
    state: "partial",
    assigneeName: "示例营业员",
    canEdit: true,
    updatedAt: "2026-08-29T09:20:00.000Z",
    fields: [
      {
        key: "order_confirmed",
        column: "A",
        label: "订单资料确认",
        type: "boolean",
        required: true,
        applicable: true,
        status: {
          state: "complete",
          value: true,
          version: 1,
          updatedAt: "2026-08-28T03:00:00.000Z",
        },
      },
      {
        key: "confirmed_quantity",
        column: "B",
        label: "已确认数量",
        type: "number",
        unit: "件",
        required: true,
        applicable: true,
        status: {
          state: "partial",
          numericValue: 320,
          value: 320,
          version: 2,
          updatedAt: "2026-08-29T09:20:00.000Z",
        },
      },
      {
        key: "planned_start_date",
        column: "C",
        label: "计划开工日期",
        type: "date",
        required: true,
        applicable: true,
        status: {
          state: "complete",
          value: "2026-08-31",
          version: 1,
          updatedAt: "2026-08-28T03:10:00.000Z",
        },
      },
    ],
  };
  const lockedTask: DemoTask = {
    ...clone(activeTask),
    id: "demo-task-yarn",
    sequence: 2,
    stageKey: "yarn_warehouse",
    stageLabel: "毛料准备",
    state: "locked",
    assigneeName: "示例毛仓员",
    releasedQuantity: 0,
    canEdit: false,
    fields: [
      {
        key: "yarn_received",
        column: "D",
        label: "毛料到仓",
        type: "boolean",
        required: true,
        applicable: true,
        status: {
          state: "ready",
          value: false,
          version: 0,
          updatedAt: "2026-08-29T09:20:00.000Z",
        },
      },
    ],
  };
  const productionTask: DemoTask = {
    ...clone(lockedTask),
    id: "demo-task-production",
    sequence: 3,
    stageKey: "production",
    stageLabel: "织片生产",
    state: "locked",
    assigneeName: "示例生产员",
    fields: [
      {
        key: "knitted_quantity",
        column: "E",
        label: "完成织片数量",
        type: "number",
        unit: "件",
        required: true,
        applicable: true,
        status: {
          state: "ready",
          numericValue: 0,
          value: 0,
          version: 0,
          updatedAt: "2026-08-29T09:20:00.000Z",
        },
      },
    ],
  };
  const completedTask: DemoTask = {
    ...clone(activeTask),
    id: "demo-task-completed",
    purchaseOrderId: completedPo.id,
    poNumber: completedPo.poNumber,
    batchNumber: completedPo.batchNumber,
    customerStyle: completedPo.customerStyle,
    descriptionZh: completedPo.descriptionZh,
    colorZh: completedPo.colorZh,
    exFactoryDate: completedPo.exFactoryDate,
    orderedQuantity: completedPo.orderedQuantity,
    releasedQuantity: completedPo.orderedQuantity,
    state: "complete",
    canEdit: false,
    updatedAt: completedPo.updatedAt,
  };
  const timeline: DemoTimelineItem[] = [
    {
      id: "demo-event-3",
      action: "status.quantity_added",
      actorId: "demo-user",
      actorName: "示例营业员",
      actorUsername: "demo.sales",
      createdAt: "2026-08-29T09:20:00.000Z",
      cumulativeQuantity: 320,
      eventSource: "status",
      fieldLabel: "已确认数量",
      quantityDelta: 120,
      reason: "客户确认第二批数量",
      releasedQuantity: 320,
      sourceClient: "miniapp",
      stageLabel: "营业确认",
    },
    {
      id: "demo-event-2",
      action: "workflow.special_process_decided",
      actorId: "demo-user",
      actorName: "示例管理员",
      actorUsername: "demo.admin",
      createdAt: "2026-08-28T04:00:00.000Z",
      cumulativeQuantity: null,
      eventSource: "system",
      fieldLabel: null,
      quantityDelta: null,
      reason: "本批次需要特殊后整",
      releasedQuantity: null,
      sourceClient: "web",
      stageLabel: null,
    },
    {
      id: "demo-event-1",
      action: "workflow.activated",
      actorId: "demo-user",
      actorName: "示例管理员",
      actorUsername: "demo.admin",
      createdAt: "2026-08-28T03:00:00.000Z",
      cumulativeQuantity: null,
      eventSource: "system",
      fieldLabel: null,
      quantityDelta: null,
      reason: null,
      releasedQuantity: null,
      sourceClient: "web",
      stageLabel: null,
    },
  ];
  return {
    purchaseOrders: [activePo, completedPo],
    tasks: [activeTask, lockedTask, productionTask, completedTask],
    timelines: { [activePo.id]: timeline, [completedPo.id]: [] },
    decisions: {
      [activePo.id]: {
        required: true,
        frontRequired: true,
        backRequired: true,
        reason: "本批次需要特殊后整",
        decidedAt: "2026-08-28T04:00:00.000Z",
        version: 1,
      },
    },
  };
}

class MiniappDemoService {
  private readonly sessions = new Map<string, DemoSession>();

  createSession() {
    this.purgeExpired();
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value as string | undefined;
      if (oldest) this.sessions.delete(oldest);
    }
    const token = randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + SESSION_TTL_MS;
    this.sessions.set(token, { ...clone(demoFixtures()), expiresAt });
    return {
      accessToken: token,
      expiresAt: new Date(expiresAt).toISOString(),
      status: "authenticated",
      user: {
        id: "demo-user",
        username: "feature.demo",
        displayName: "功能体验用户",
        roles: ["administrator"],
        permissions: ["progress.read", "progress.write"],
        demo: true,
      },
    };
  }

  deleteSession(token: string): void {
    this.sessions.delete(token);
  }

  requireSession(token: string | undefined): DemoSession {
    this.purgeExpired();
    const session = token ? this.sessions.get(token) : undefined;
    if (!session) {
      throw new ApplicationError({
        code: "UNAUTHORIZED",
        message: "功能体验会话已失效，请重新进入。",
        statusCode: 401,
      });
    }
    return session;
  }

  private purgeExpired(): void {
    const now = Date.now();
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(token);
    }
  }
}

function bearerToken(request: FastifyRequest): string | undefined {
  const authorization = request.headers.authorization;
  return authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length).trim()
    : undefined;
}

function applicationError(
  code: "CONFLICT" | "FORBIDDEN" | "NOT_FOUND",
  message: string,
  statusCode: number,
): never {
  throw new ApplicationError({ code, message, statusCode });
}

function matchesKeyword(value: DemoPurchaseOrder | DemoTask, keyword: string) {
  return [
    value.poNumber,
    value.batchNumber,
    value.customerStyle,
    value.customerName,
  ]
    .join(" ")
    .toLowerCase()
    .includes(keyword.toLowerCase());
}

function taskBucket(task: DemoTask): string {
  if (["complete", "closed", "skipped"].includes(task.state)) {
    return "completed";
  }
  return task.state === "locked" ? "waiting" : "ready";
}

function taskStateAfterUpdate(task: DemoTask): string {
  const states = task.fields.map((field) => field.status.state);
  if (states.every((state) => ["complete", "closed"].includes(state))) {
    return "complete";
  }
  return states.some((state) => ["complete", "partial"].includes(state))
    ? "partial"
    : "ready";
}

export async function miniappDemoRoutes(app: FastifyInstance): Promise<void> {
  const service = new MiniappDemoService();
  const authenticate = async (request: FastifyRequest) => {
    service.requireSession(bearerToken(request));
  };
  const sessionFor = (request: FastifyRequest) =>
    service.requireSession(bearerToken(request));

  app.post(
    "/session",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async () => service.createSession(),
  );

  app.post(
    "/auth/logout",
    { preHandler: [authenticate] },
    async (request, reply) => {
      service.deleteSession(bearerToken(request) ?? "");
      return reply.status(204).send();
    },
  );

  app.get("/customers", { preHandler: [authenticate] }, async (request) => {
    const customers = new Map(
      sessionFor(request).purchaseOrders.map((item) => [
        item.customerId,
        {
          id: item.customerId,
          code: item.customerCode,
          name: item.customerName,
        },
      ]),
    );
    return { items: [...customers.values()] };
  });

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/purchase-orders",
    { preHandler: [authenticate] },
    async (request) => {
      const { customerId, keyword, state } = request.query;
      const items = sessionFor(request).purchaseOrders.filter(
        (item) =>
          (!customerId || item.customerId === customerId) &&
          (!state || item.state === state) &&
          (!keyword || matchesKeyword(item, keyword)),
      );
      return { items, nextCursor: null, total: items.length };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/purchase-orders/:id",
    { preHandler: [authenticate] },
    async (request) => {
      const item = sessionFor(request).purchaseOrders.find(
        (candidate) => candidate.id === request.params.id,
      );
      return item ?? applicationError("NOT_FOUND", "没有找到该演示 PO。", 404);
    },
  );

  app.get<{ Params: { id: string } }>(
    "/purchase-orders/:id/progress",
    { preHandler: [authenticate] },
    async (request) => {
      const session = sessionFor(request);
      const tasks = session.tasks.filter(
        (task) => task.purchaseOrderId === request.params.id,
      );
      if (!tasks.length) {
        applicationError("NOT_FOUND", "该演示 PO 尚未建立流程。", 404);
      }
      return {
        canDecideSpecialProcess: request.params.id in session.decisions,
        specialProcessDecision: session.decisions[request.params.id] ?? null,
        tasks,
      };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/purchase-orders/:id/timeline",
    { preHandler: [authenticate] },
    async (request) => ({
      items: sessionFor(request).timelines[request.params.id] ?? [],
    }),
  );

  app.put<{ Body: unknown; Params: { id: string } }>(
    "/purchase-orders/:id/special-process-decision",
    { preHandler: [authenticate] },
    async (request) => {
      const session = sessionFor(request);
      const body = decisionSchema.parse(request.body);
      const current = session.decisions[request.params.id];
      if (!current) {
        applicationError("NOT_FOUND", "该演示 PO 不支持特殊工序决定。", 404);
      }
      if (current.version !== body.expectedVersion) {
        applicationError("CONFLICT", "演示数据已经变化，请刷新后重试。", 409);
      }
      const decidedAt = new Date().toISOString();
      session.decisions[request.params.id] = {
        required: body.frontRequired || body.backRequired,
        frontRequired: body.frontRequired,
        backRequired: body.backRequired,
        reason: body.reason ?? "",
        decidedAt,
        version: current.version + 1,
      };
      session.timelines[request.params.id]?.unshift({
        id: randomUUID(),
        action: "workflow.special_process_decided",
        actorId: "demo-user",
        actorName: "功能体验用户",
        actorUsername: "feature.demo",
        createdAt: decidedAt,
        cumulativeQuantity: null,
        eventSource: "system",
        fieldLabel: null,
        quantityDelta: null,
        reason: body.reason ?? null,
        releasedQuantity: null,
        sourceClient: "miniapp",
        stageLabel: null,
      });
      return session.decisions[request.params.id];
    },
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/workflow-tasks",
    { preHandler: [authenticate] },
    async (request) => {
      const { bucket, customerId, keyword, stageKey } = request.query;
      const items = sessionFor(request).tasks.filter(
        (task) =>
          (!bucket || taskBucket(task) === bucket) &&
          (!customerId || task.customerId === customerId) &&
          (!stageKey || task.stageKey === stageKey) &&
          (!keyword || matchesKeyword(task, keyword)),
      );
      return { items, nextCursor: null, total: items.length };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/workflow-tasks/:id",
    { preHandler: [authenticate] },
    async (request) => {
      const task = sessionFor(request).tasks.find(
        (candidate) => candidate.id === request.params.id,
      );
      return task ?? applicationError("NOT_FOUND", "没有找到该演示任务。", 404);
    },
  );

  app.patch<{ Body: unknown; Params: { fieldKey: string; id: string } }>(
    "/workflow-tasks/:id/fields/:fieldKey",
    { preHandler: [authenticate] },
    async (request) => {
      const session = sessionFor(request);
      const task = session.tasks.find((item) => item.id === request.params.id);
      if (!task) {
        applicationError("NOT_FOUND", "没有找到该演示任务。", 404);
      }
      if (!task.canEdit) {
        applicationError("FORBIDDEN", "该演示节点尚未解锁。", 403);
      }
      const field = task.fields.find(
        (item) => item.key === request.params.fieldKey,
      );
      if (!field) {
        applicationError("NOT_FOUND", "没有找到该演示字段。", 404);
      }
      const body = fieldUpdateSchema.parse(request.body);
      if (field.status.version !== body.expectedVersion) {
        applicationError("CONFLICT", "演示字段已经变化，请刷新后重试。", 409);
      }
      const now = new Date().toISOString();
      let action = "status.value_updated";
      let quantityDelta: number | null = null;
      let reason = "note" in body ? (body.note ?? null) : null;
      if (body.kind === "quantity") {
        const previous = field.status.numericValue ?? 0;
        const next = previous + body.addition;
        field.status.numericValue = next;
        field.status.value = next;
        field.status.state =
          next >= task.orderedQuantity ? "complete" : "partial";
        quantityDelta = body.addition;
        action = "status.quantity_added";
      } else if (body.kind === "complete") {
        field.status.state = "closed";
        action = "status.manually_completed";
        reason = body.reason;
      } else {
        field.status.value = body.value;
        field.status.state =
          typeof body.value === "boolean" && !body.value ? "ready" : "complete";
      }
      field.status.version += 1;
      field.status.updatedAt = now;
      task.state = taskStateAfterUpdate(task);
      task.releasedQuantity =
        task.state === "complete"
          ? task.orderedQuantity
          : Math.min(
              task.orderedQuantity,
              Math.max(
                0,
                ...task.fields.map((item) => item.status.numericValue ?? 0),
              ),
            );
      task.updatedAt = now;
      if (task.state === "complete") {
        const nextTask = session.tasks.find(
          (item) =>
            item.purchaseOrderId === task.purchaseOrderId &&
            item.sequence === task.sequence + 1,
        );
        if (nextTask?.state === "locked") {
          nextTask.state = "ready";
          nextTask.canEdit = true;
        }
      }
      session.timelines[task.purchaseOrderId]?.unshift({
        id: randomUUID(),
        action,
        actorId: "demo-user",
        actorName: "功能体验用户",
        actorUsername: "feature.demo",
        createdAt: now,
        cumulativeQuantity: field.status.numericValue ?? null,
        eventSource: "status",
        fieldLabel: field.label,
        quantityDelta,
        reason,
        releasedQuantity: task.releasedQuantity,
        sourceClient: "miniapp",
        stageLabel: task.stageLabel,
      });
      return {
        field: { numericValue: field.status.numericValue ?? null },
        releasedQuantity: task.releasedQuantity,
        taskState: task.state,
      };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/purchase-orders/:id/style-images",
    { preHandler: [authenticate] },
    async () => ({ currentImageId: null, items: [] }),
  );
}
