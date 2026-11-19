import { and, desc, eq, inArray } from "drizzle-orm";

import { taskRoleScope } from "./task-role-scope.js";
import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { users } from "../schema/identity.js";
import { purchaseOrders } from "../schema/purchase-orders.js";
import { styleImages } from "../schema/style-images.js";
import {
  purchaseOrderStageTasks,
  statusEvents,
  statusValues,
} from "../schema/workflow.js";
import type { WorkflowActor } from "./workflow-repository.js";

export class StyleImageNotFoundError extends Error {}
export class StyleImagePermissionError extends Error {}
export class StyleImageVersionConflictError extends Error {}
export class StyleImagePurchaseOrderLockedError extends Error {}
export class StyleImageTaskInvalidError extends Error {}

export interface StyleImageActor extends WorkflowActor {
  isAdmin: boolean;
}

export interface StoredStyleImageInput {
  created: boolean;
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  storageKey: string;
}

export interface StyleImageReference {
  imageId: string;
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  source: "import" | "manual";
}

export interface CurrentStyleImageFile {
  id: string;
  mediaType: string;
  originalName: string;
  purchaseOrderId: string;
  sha256: string;
  sizeBytes: number;
  source: "import" | "manual";
  storageKey: string;
}

function imageReference(value: unknown): StyleImageReference | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("imageId" in value) ||
    typeof value.imageId !== "string"
  ) {
    return null;
  }
  const candidate = value as Partial<StyleImageReference>;
  return candidate.mediaType &&
    candidate.originalName &&
    candidate.sha256 &&
    typeof candidate.sizeBytes === "number" &&
    (candidate.source === "import" || candidate.source === "manual")
    ? (candidate as StyleImageReference)
    : null;
}

const workflowImageFieldKey = "image";

const publicSelection = {
  id: styleImages.id,
  purchaseOrderId: styleImages.purchaseOrderId,
  source: styleImages.source,
  originalName: styleImages.originalName,
  mediaType: styleImages.mediaType,
  sha256: styleImages.sha256,
  sizeBytes: styleImages.sizeBytes,
  createdBy: styleImages.createdBy,
  createdByName: users.displayName,
  createdAt: styleImages.createdAt,
};

export class StyleImageRepository {
  constructor(private readonly database: Database) {}

  async assertCanReplace(
    taskId: string,
    expectedVersion: number,
    actor: StyleImageActor,
  ): Promise<void> {
    const [task] = await this.database
      .select()
      .from(purchaseOrderStageTasks)
      .where(eq(purchaseOrderStageTasks.id, taskId))
      .limit(1);
    if (!task) throw new StyleImageNotFoundError();
    if (task.stageKey !== "po_setup") throw new StyleImageTaskInvalidError();
    if (
      !actor.isAdmin &&
      (!task.assigneeUserId || task.assigneeUserId !== actor.id)
    ) {
      throw new StyleImagePermissionError();
    }

    const [purchaseOrder] = await this.database
      .select({ id: purchaseOrders.id, state: purchaseOrders.state })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, task.purchaseOrderId))
      .limit(1);
    if (!purchaseOrder) throw new StyleImageNotFoundError();
    if (purchaseOrder.state !== "active") {
      throw new StyleImagePurchaseOrderLockedError();
    }

    const [current] = await this.database
      .select({ version: statusValues.version })
      .from(statusValues)
      .where(
        and(
          eq(statusValues.purchaseOrderId, task.purchaseOrderId),
          eq(statusValues.workflowSnapshotId, task.workflowSnapshotId),
          eq(statusValues.fieldKey, workflowImageFieldKey),
        ),
      )
      .limit(1);
    if (!current) throw new StyleImageNotFoundError();
    if (current.version !== expectedVersion) {
      throw new StyleImageVersionConflictError();
    }
  }

  async replace(
    taskId: string,
    expectedVersion: number,
    stored: StoredStyleImageInput,
    actor: StyleImageActor,
    source: "import" | "manual" = "manual",
  ) {
    return this.database.transaction(async (transaction) => {
      const [task] = await transaction
        .select()
        .from(purchaseOrderStageTasks)
        .where(eq(purchaseOrderStageTasks.id, taskId))
        .for("update")
        .limit(1);
      if (!task) throw new StyleImageNotFoundError();
      if (task.stageKey !== "po_setup") throw new StyleImageTaskInvalidError();
      if (
        !actor.isAdmin &&
        (!task.assigneeUserId || task.assigneeUserId !== actor.id)
      ) {
        throw new StyleImagePermissionError();
      }

      const [purchaseOrder] = await transaction
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, task.purchaseOrderId))
        .for("update")
        .limit(1);
      if (!purchaseOrder) throw new StyleImageNotFoundError();
      if (purchaseOrder.state !== "active") {
        throw new StyleImagePurchaseOrderLockedError();
      }

      const [current] = await transaction
        .select()
        .from(statusValues)
        .where(
          and(
            eq(statusValues.purchaseOrderId, task.purchaseOrderId),
            eq(statusValues.workflowSnapshotId, task.workflowSnapshotId),
            eq(statusValues.fieldKey, workflowImageFieldKey),
          ),
        )
        .for("update")
        .limit(1);
      if (!current) throw new StyleImageNotFoundError();
      if (current.version !== expectedVersion) {
        throw new StyleImageVersionConflictError();
      }

      const previous = imageReference(current.value);
      const now = new Date();
      const [image] = await transaction
        .insert(styleImages)
        .values({
          purchaseOrderId: purchaseOrder.id,
          customerId: purchaseOrder.customerId,
          workflowSnapshotId: task.workflowSnapshotId,
          statusValueId: current.id,
          source,
          originalName: stored.originalName,
          storageKey: stored.storageKey,
          mediaType: stored.mediaType,
          sha256: stored.sha256,
          sizeBytes: stored.sizeBytes,
          createdBy: actor.id,
          createdAt: now,
        })
        .returning();
      if (!image) throw new Error("Style image insert did not return a row");

      const reference: StyleImageReference = {
        imageId: image.id,
        mediaType: image.mediaType,
        originalName: image.originalName,
        sha256: image.sha256,
        sizeBytes: image.sizeBytes,
        source,
      };
      const [field] = await transaction
        .update(statusValues)
        .set({
          value: reference,
          state: "complete",
          manuallyCompleted: false,
          version: current.version + 1,
          completedAt: now,
          updatedBy: actor.id,
          updatedAt: now,
        })
        .where(eq(statusValues.id, current.id))
        .returning();
      if (!field) throw new Error("Style image status update failed");

      await transaction
        .update(purchaseOrderStageTasks)
        .set({ version: task.version + 1, updatedAt: now })
        .where(eq(purchaseOrderStageTasks.id, task.id));
      await transaction.insert(statusEvents).values({
        customerId: purchaseOrder.customerId,
        purchaseOrderId: purchaseOrder.id,
        statusValueId: current.id,
        stageKey: task.stageKey,
        fieldKey: workflowImageFieldKey,
        eventType: previous ? "image_replaced" : "image_uploaded",
        oldValue: previous,
        newValue: reference,
        actorId: actor.id,
        sourceClient: actor.sourceClient,
      });
      await transaction.insert(auditEvents).values({
        customerId: purchaseOrder.customerId,
        purchaseOrderId: purchaseOrder.id,
        actorId: actor.id,
        action: previous
          ? "purchase_order.style_image.replaced"
          : "purchase_order.style_image.uploaded",
        entityType: "style_image",
        entityId: image.id,
        oldValue: previous,
        newValue: reference,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });

      return {
        currentImageId: image.id,
        previousImageId: previous?.imageId ?? null,
        field,
        image: {
          id: image.id,
          purchaseOrderId: image.purchaseOrderId,
          source: image.source,
          originalName: image.originalName,
          mediaType: image.mediaType,
          sha256: image.sha256,
          sizeBytes: image.sizeBytes,
          createdBy: image.createdBy,
          createdByName: null,
          createdAt: image.createdAt,
        },
      };
    });
  }

  async canReadPurchaseOrder(
    purchaseOrderId: string,
    roleKeys: readonly string[],
  ): Promise<boolean> {
    const [purchaseOrder] = await this.database
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, purchaseOrderId))
      .limit(1);
    if (!purchaseOrder) throw new StyleImageNotFoundError();

    const [task] = await this.database
      .select({ id: purchaseOrderStageTasks.id })
      .from(purchaseOrderStageTasks)
      .where(
        and(
          eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrderId),
          taskRoleScope(roleKeys),
        ),
      )
      .limit(1);
    return Boolean(task);
  }

  async listForPurchaseOrder(purchaseOrderId: string) {
    const [purchaseOrder] = await this.database
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, purchaseOrderId))
      .limit(1);
    if (!purchaseOrder) throw new StyleImageNotFoundError();

    const [currentStatus, items] = await Promise.all([
      this.database
        .select({ value: statusValues.value })
        .from(statusValues)
        .where(
          and(
            eq(statusValues.purchaseOrderId, purchaseOrderId),
            eq(statusValues.fieldKey, workflowImageFieldKey),
          ),
        )
        .limit(1),
      this.database
        .select(publicSelection)
        .from(styleImages)
        .leftJoin(users, eq(styleImages.createdBy, users.id))
        .where(eq(styleImages.purchaseOrderId, purchaseOrderId))
        .orderBy(desc(styleImages.createdAt), desc(styleImages.id)),
    ]);
    return {
      currentImageId: imageReference(currentStatus[0]?.value)?.imageId ?? null,
      items,
    };
  }

  async findCurrentFilesForPurchaseOrders(
    purchaseOrderIds: readonly string[],
  ): Promise<readonly CurrentStyleImageFile[]> {
    if (purchaseOrderIds.length === 0) return [];
    const currentStatuses = await this.database
      .select({
        purchaseOrderId: statusValues.purchaseOrderId,
        value: statusValues.value,
      })
      .from(statusValues)
      .where(
        and(
          inArray(statusValues.purchaseOrderId, [...purchaseOrderIds]),
          eq(statusValues.fieldKey, workflowImageFieldKey),
        ),
      );
    const references = currentStatuses.flatMap((status) => {
      const reference = imageReference(status.value);
      return reference
        ? [{ purchaseOrderId: status.purchaseOrderId, reference }]
        : [];
    });
    if (references.length === 0) return [];

    const images = await this.database
      .select({
        id: styleImages.id,
        mediaType: styleImages.mediaType,
        originalName: styleImages.originalName,
        purchaseOrderId: styleImages.purchaseOrderId,
        sha256: styleImages.sha256,
        sizeBytes: styleImages.sizeBytes,
        source: styleImages.source,
        storageKey: styleImages.storageKey,
      })
      .from(styleImages)
      .where(
        inArray(
          styleImages.id,
          references.map(({ reference }) => reference.imageId),
        ),
      );
    const byId = new Map(images.map((image) => [image.id, image]));
    return references.flatMap(({ purchaseOrderId, reference }) => {
      const image = byId.get(reference.imageId);
      const source =
        image?.source === "import" || image?.source === "manual"
          ? image.source
          : null;
      return image && source && image.purchaseOrderId === purchaseOrderId
        ? [{ ...image, source }]
        : [];
    });
  }

  async findById(id: string) {
    const [image] = await this.database
      .select({
        ...publicSelection,
        storageKey: styleImages.storageKey,
        customerId: styleImages.customerId,
      })
      .from(styleImages)
      .leftJoin(users, eq(styleImages.createdBy, users.id))
      .where(eq(styleImages.id, id))
      .limit(1);
    return image ?? null;
  }
}
