import {
  activatePurchaseOrderWorkflowRequestSchema,
  type V3FieldDefinition,
  canHandleTaskRole,
  hasGlobalProgressScope,
  progressEditAccess,
  submitProgressCorrectionSchema,
  reviewProgressCorrectionSchema,
  purchaseOrderStateSchema,
  SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
  specialProcessDecisionRequestSchema,
  workflowFieldUpdateRequestSchema,
  workflowTaskBucketSchema,
} from "@po-flow/contracts";
import {
  type AuditLogRepository,
  ProgressFieldNotFoundError,
  ProgressInvalidUpdateError,
  ProgressOverproductionConfirmationError,
  ProgressPermissionError,
  type IdentityRepository,
  type ProgressRepository,
  type ProgressCorrectionRepository,
  canRequestProgressCorrection,
  CorrectionValidationError,
  CorrectionReviewConflict,
  ExistingReportCorrectionRequired,
  ProgressTaskLockedError,
  ProgressTaskNotFoundError,
  ProgressVersionConflictError,
  SpecialProcessDecisionLockedError,
  type WorkflowRepository,
  WorkflowActivationConflictError,
  WorkflowAlreadyActivatedError,
  WorkflowPurchaseOrderNotFoundError,
  WorkflowPurchaseOrderStateError,
  type WorkflowTaskPageCursor,
  type WorkflowTaskPaginationRepository,
  WorkflowTemplateUnavailableError,
} from "@po-flow/database";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface ProgressRoutesOptions {
  auditLogRepository: AuditLogRepository;
  guards: AuthGuards;
  identityRepository: IdentityRepository;
  progressRepository: ProgressRepository;
  corrections: ProgressCorrectionRepository;
  taskPaginationRepository: WorkflowTaskPaginationRepository;
  workflowRepository: WorkflowRepository;
}

const idParamsSchema = z.object({ id: z.uuid() });
const fieldParamsSchema = z.object({
  id: z.uuid(),
  fieldKey: z.string().min(1),
});
const specialProcessDelegateSchema = z.object({ userId: z.uuid() });

const taskQuerySchema = z.object({
  scope: z.enum(["mine", "all"]).default("mine"),
  bucket: workflowTaskBucketSchema.default("ready"),
  customerId: z.uuid().optional(),
  purchaseOrderState: purchaseOrderStateSchema.optional(),
  stageKey: z.string().trim().min(1).max(100).optional(),
  assigneeUserId: z.uuid().optional(),
  exFactoryDateFrom: z.iso.date().optional(),
  exFactoryDateTo: z.iso.date().optional(),
  keyword: z.string().trim().min(1).max(120).optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const taskCursorSchema = z.object({
  exFactoryDate: z.iso.date().nullable(),
  id: z.uuid(),
  sequence: z.number().int().nonnegative(),
});

function invalidRequest(message = "请求数据无效。"): ApplicationError {
  return new ApplicationError({
    code: "VALIDATION_ERROR",
    message,
    statusCode: 400,
  });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw invalidRequest();
  }
  return parsed.data;
}

function decodeTaskCursor(
  value: string | undefined,
): WorkflowTaskPageCursor | undefined {
  if (!value) return undefined;
  try {
    return taskCursorSchema.parse(
      JSON.parse(Buffer.from(value, "base64url").toString("utf8")),
    );
  } catch {
    throw invalidRequest("分页游标无效。");
  }
}

function encodeTaskCursor(cursor: WorkflowTaskPageCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function progressActor(request: FastifyRequest) {
  const user = request.authContext?.user;
  if (!user) {
    throw new ApplicationError({
      code: "UNAUTHORIZED",
      message: "登录已失效，请重新登录。",
      statusCode: 401,
    });
  }
  return {
    id: user.id,
    roleKeys: user.roles,
    canViewAll: hasGlobalProgressScope(user.roles),
    canWrite: user.permissions.includes("progress.write"),
    isAdmin: user.roles.includes("administrator"),
    requestId: request.id,
    sourceClient:
      request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web",
  };
}

// Previously released mini programs choose their input control from the response type.
export function progressFieldsForClient<
  T extends Pick<V3FieldDefinition, "key" | "type">,
>(fields: T[], sourceClient: string) {
  if (sourceClient !== "miniapp") return fields;
  return fields.map((field) =>
    field.type === "datetime" ||
    (field.type === "text" && /_(at|date)$/.test(field.key))
      ? { ...field, type: "date" as const }
      : field,
  );
}

function forbidden(): ApplicationError {
  return new ApplicationError({
    code: "FORBIDDEN",
    message: "当前账号的岗位或权限不允许此操作。",
    statusCode: 403,
  });
}

function mapProgressError(error: unknown): never {
  if (error instanceof ExistingReportCorrectionRequired)
    throw invalidRequest(
      "此项已有记录，请在新版小程序中选择“更正”并填写原因。",
    );
  if (error instanceof CorrectionValidationError)
    throw invalidRequest(error.message);
  if (error instanceof CorrectionReviewConflict)
    throw new ApplicationError({
      code: "CONFLICT",
      message: error.message,
      statusCode: 409,
    });
  if (
    error instanceof WorkflowPurchaseOrderNotFoundError ||
    error instanceof ProgressTaskNotFoundError ||
    error instanceof ProgressFieldNotFoundError
  ) {
    throw new ApplicationError({
      code: "NOT_FOUND",
      message: "PO、任务或状态字段不存在。",
      statusCode: 404,
    });
  }
  if (error instanceof ProgressPermissionError) {
    throw forbidden();
  }
  if (
    error instanceof WorkflowActivationConflictError ||
    error instanceof WorkflowAlreadyActivatedError ||
    error instanceof WorkflowPurchaseOrderStateError ||
    error instanceof ProgressVersionConflictError ||
    error instanceof ProgressTaskLockedError ||
    error instanceof SpecialProcessDecisionLockedError
  ) {
    throw new ApplicationError({
      code: "CONFLICT",
      message: "流程状态已变化或当前节点尚未开放，请刷新后重试。",
      statusCode: 409,
    });
  }
  if (error instanceof ProgressOverproductionConfirmationError) {
    throw new ApplicationError({
      code: "OVERPRODUCTION_CONFIRMATION_REQUIRED",
      message: "完成数量将超过订单数量，请确认后再次提交。",
      statusCode: 409,
    });
  }
  if (error instanceof ProgressInvalidUpdateError) {
    throw invalidRequest("更新方式与当前状态字段类型不匹配。");
  }
  if (error instanceof WorkflowTemplateUnavailableError) {
    throw new ApplicationError({
      code: "TEMPLATE_UNAVAILABLE",
      message: "V3 流程模板尚未发布或版本不一致。",
      statusCode: 503,
    });
  }
  throw error;
}

export async function progressRoutes(
  app: FastifyInstance,
  options: ProgressRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("progress.read"),
  ];
  const writeGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("progress.write"),
    options.guards.requireCsrf,
  ];
  const adminGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
    options.guards.requireCsrf,
  ];
  const adminReadGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
  ];

  app.post<{ Params: unknown; Body: unknown }>(
    "/purchase-orders/:id/workflow/activate",
    { preHandler: adminGuards },
    async (request, reply) => {
      const params = parse(idParamsSchema, request.params);
      const body = parse(
        activatePurchaseOrderWorkflowRequestSchema,
        request.body,
      );
      try {
        const result = await options.workflowRepository.activatePurchaseOrder(
          params.id,
          body.expectedRowVersion,
          progressActor(request),
        );
        return reply.status(201).send(result);
      } catch (error) {
        return mapProgressError(error);
      }
    },
  );

  app.get(
    "/workflow/special-process-delegate",
    { preHandler: adminReadGuards },
    async () => ({
      delegate: await options.workflowRepository.specialProcessDelegate(),
      eligibleUsers:
        await options.identityRepository.listActiveUsersWithPermission(
          "progress.write",
        ),
    }),
  );

  app.put<{ Body: unknown }>(
    "/workflow/special-process-delegate",
    { preHandler: adminGuards },
    async (request) => {
      const body = parse(specialProcessDelegateSchema, request.body);
      const eligibleUsers =
        await options.identityRepository.listActiveUsersWithPermission(
          "progress.write",
        );
      if (!eligibleUsers.some((user) => user.id === body.userId)) {
        throw invalidRequest("只能授权给有生产进度权限的在职账号。");
      }
      const actor = progressActor(request);
      await options.workflowRepository.assignResponsibility({
        responsibilityKey: SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
        variant: "default",
        roleKey: "special_process_delegate",
        userId: body.userId,
        updatedBy: actor.id,
        audit: actor,
        reason: "后台管理更新特殊工序负责人",
      });
      return {
        delegate: await options.workflowRepository.specialProcessDelegate(),
      };
    },
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/workflow-tasks",
    { preHandler: readGuards },
    async (request) => {
      const query = parse(taskQuerySchema, request.query);
      const actor = progressActor(request);
      const { scope, cursor, ...filters } = query;
      const pageFilters = {
        ...filters,
        cursor: decodeTaskCursor(cursor),
      };
      if (scope === "all" && !actor.canViewAll) throw forbidden();
      const page =
        scope === "all"
          ? await options.taskPaginationRepository.listAllTasks(pageFilters)
          : await options.taskPaginationRepository.listTasksForRoles(
              actor.roleKeys,
              pageFilters,
            );
      return {
        items: page.items,
        nextCursor: page.nextCursor ? encodeTaskCursor(page.nextCursor) : null,
        total: page.total,
      };
    },
  );

  app.get<{ Params: unknown }>(
    "/workflow-tasks/:id",
    { preHandler: readGuards },
    async (request) => {
      const params = parse(idParamsSchema, request.params);
      const actor = progressActor(request);
      const task = await options.workflowRepository.findTaskById(params.id);
      if (!task) {
        return mapProgressError(new ProgressTaskNotFoundError());
      }
      if (
        !actor.canViewAll &&
        !canHandleTaskRole(actor.roleKeys, task.roleKey)
      ) {
        throw forbidden();
      }
      const access = progressEditAccess({
        roleKeys: actor.roleKeys,
        taskRoleKey: task.roleKey,
        canWrite: actor.canWrite,
        purchaseOrderState: task.purchaseOrderState,
        taskState: task.state,
      });
      const canCorrect = canRequestProgressCorrection(
        actor.canWrite && canHandleTaskRole(actor.roleKeys, task.roleKey),
        task.purchaseOrderState,
        task.stageKey,
        task.state,
      );
      const [quantityEntries, corrections] = await Promise.all([
        canCorrect && task.fields.some((f) => f.type === "number")
          ? options.corrections.entries(task.id)
          : [],
        options.corrections.list(task.purchaseOrderId, task.id),
      ]);
      return {
        ...task,
        fields: progressFieldsForClient(task.fields, actor.sourceClient),
        canCorrect,
        quantityEntries,
        corrections,
        canEdit: access.canEdit,
        editBlockReason: access.blockReason,
      };
    },
  );

  app.get<{ Params: unknown }>(
    "/purchase-orders/:id/progress",
    { preHandler: readGuards },
    async (request) => {
      const params = parse(idParamsSchema, request.params);
      const actor = progressActor(request);
      const progress =
        await options.workflowRepository.findPurchaseOrderProgress(params.id);
      if (!progress) {
        return mapProgressError(new ProgressTaskNotFoundError());
      }
      return {
        ...progress,
        corrections: await options.corrections.list(params.id),
        canReviewCorrections: actor.isAdmin && actor.canWrite,
        tasks: progress.tasks.map((task) => {
          const access = progressEditAccess({
            roleKeys: actor.roleKeys,
            taskRoleKey: task.roleKey,
            canWrite: actor.canWrite,
            purchaseOrderState: progress.purchaseOrder.state,
            taskState: task.state,
          });
          return {
            ...task,
            fields: progressFieldsForClient(task.fields, actor.sourceClient),
            canCorrect: canRequestProgressCorrection(
              actor.canWrite && canHandleTaskRole(actor.roleKeys, task.roleKey),
              progress.purchaseOrder.state,
              task.stageKey,
              task.state,
            ),
            canEdit: access.canEdit,
            editBlockReason: access.blockReason,
          };
        }),
        canDecideSpecialProcess:
          actor.isAdmin ||
          (await options.progressRepository.canDecideSpecialProcess(actor.id)),
      };
    },
  );

  app.get<{ Params: unknown }>(
    "/purchase-orders/:id/timeline",
    { preHandler: readGuards },
    async (request) => {
      const params = parse(idParamsSchema, request.params);
      const actor = progressActor(request);
      if (
        !actor.canViewAll &&
        !(await options.workflowRepository.hasTaskForRoles(
          params.id,
          actor.roleKeys,
        ))
      ) {
        throw forbidden();
      }
      const page = await options.auditLogRepository.listPurchaseOrderTimeline(
        params.id,
        100,
      );
      if (page.total === 0) {
        return mapProgressError(new ProgressTaskNotFoundError());
      }
      return {
        items: page.items,
        total: page.total,
      };
    },
  );

  app.post<{ Params: unknown; Body: unknown }>(
    "/workflow-tasks/:id/fields/:fieldKey/corrections",
    { preHandler: writeGuards },
    async (request) => {
      const { id, fieldKey } = parse(fieldParamsSchema, request.params);
      const input = parse(submitProgressCorrectionSchema, request.body);
      try {
        return await options.corrections.submit(
          id,
          fieldKey,
          input,
          progressActor(request),
        );
      } catch (error) {
        return mapProgressError(error);
      }
    },
  );

  app.post<{ Params: unknown; Body: unknown }>(
    "/progress-corrections/:id/review",
    { preHandler: adminGuards },
    async (request) => {
      const { id } = parse(idParamsSchema, request.params);
      const input = parse(reviewProgressCorrectionSchema, request.body);
      try {
        return await options.corrections.review(
          id,
          input,
          progressActor(request),
        );
      } catch (error) {
        return mapProgressError(error);
      }
    },
  );

  app.patch<{ Params: unknown; Body: unknown }>(
    "/workflow-tasks/:id/fields/:fieldKey",
    { preHandler: writeGuards },
    async (request) => {
      const params = parse(fieldParamsSchema, request.params);
      if (params.fieldKey === "image") {
        throw invalidRequest("图片字段必须通过专用图片上传接口更新。");
      }
      const body = parse(workflowFieldUpdateRequestSchema, request.body);
      try {
        return await options.progressRepository.updateField(
          params.id,
          params.fieldKey,
          body,
          progressActor(request),
        );
      } catch (error) {
        return mapProgressError(error);
      }
    },
  );

  app.put<{ Params: unknown; Body: unknown }>(
    "/purchase-orders/:id/special-process-decision",
    { preHandler: writeGuards },
    async (request) => {
      const params = parse(idParamsSchema, request.params);
      const body = parse(specialProcessDecisionRequestSchema, request.body);
      try {
        return await options.progressRepository.decideSpecialProcess(
          params.id,
          body,
          progressActor(request),
        );
      } catch (error) {
        return mapProgressError(error);
      }
    },
  );
}
