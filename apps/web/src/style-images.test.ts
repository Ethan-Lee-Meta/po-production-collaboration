import { describe, expect, it } from "vitest";
import {
  currentStyleImage,
  formatStyleImageBytes,
  STYLE_IMAGE_MAX_BYTES,
  type StyleImageHistory,
  styleImageContext,
  validateStyleImageFile,
} from "./style-images.js";
import type {
  AuthSession,
  PurchaseOrderProgress,
  WorkflowTaskDetail,
} from "./types.js";

function session(options: {
  id?: string;
  permissions?: string[];
  roles?: string[];
}): AuthSession {
  return {
    expiresAt: "2026-08-07T00:00:00.000Z",
    user: {
      displayName: "测试人员",
      id: options.id ?? "user-1",
      mustChangePassword: false,
      permissions: options.permissions ?? ["progress.read", "progress.write"],
      roles: options.roles ?? [],
      username: "tester",
    },
  };
}

function progress(
  options: {
    assigneeUserId?: string | null;
    state?: PurchaseOrderProgress["purchaseOrder"]["state"];
    statusVersion?: number | null;
  } = {},
): PurchaseOrderProgress {
  const task = {
    assigneeUserId: options.assigneeUserId ?? "user-1",
    fields: [
      {
        column: "A",
        key: "image",
        label: "款式图片",
        required: false,
        stageKey: "po_setup",
        status:
          options.statusVersion === null
            ? null
            : {
                manuallyCompleted: false,
                numericValue: null,
                state: "complete",
                updatedAt: null,
                value: null,
                version: options.statusVersion ?? 2,
              },
        type: "image",
      },
    ],
    id: "task-1",
    stageKey: "po_setup",
  } as WorkflowTaskDetail;
  return {
    purchaseOrder: {
      batchNumber: "K01",
      colorZh: "黑色",
      customerCode: "TEST",
      customerId: "customer-1",
      customerName: "测试客户",
      customerStyle: "STYLE-1",
      descriptionZh: "测试款",
      destinationCountry: "GB",
      exFactoryDate: null,
      id: "po-1",
      orderedQuantity: 100,
      poNumber: "PO-1",
      state: options.state ?? "active",
    },
    specialProcessDecision: null,
    tasks: [task],
  };
}

describe("style image file validation", () => {
  it("accepts supported images within the 8 MB limit", () => {
    expect(
      validateStyleImageFile({
        name: "style.jpeg",
        size: STYLE_IMAGE_MAX_BYTES,
        type: "image/jpeg",
      }),
    ).toBeNull();
    expect(
      validateStyleImageFile({
        name: "style.webp",
        size: 256,
        type: "image/webp",
      }),
    ).toBeNull();
  });

  it("rejects empty, oversized, and mismatched files", () => {
    expect(
      validateStyleImageFile({ name: "empty.png", size: 0, type: "image/png" }),
    ).toContain("有效");
    expect(
      validateStyleImageFile({
        name: "large.png",
        size: STYLE_IMAGE_MAX_BYTES + 1,
        type: "image/png",
      }),
    ).toContain("8 MB");
    expect(
      validateStyleImageFile({
        name: "fake.pdf",
        size: 100,
        type: "image/png",
      }),
    ).toContain("JPG");
  });
});

describe("style image access context", () => {
  it("allows administrators and the PO setup assignee to replace images", () => {
    expect(
      styleImageContext(
        progress({ assigneeUserId: "other-user" }),
        session({ roles: ["administrator"] }),
      )?.canUpload,
    ).toBe(true);
    expect(
      styleImageContext(
        progress({ assigneeUserId: "user-1" }),
        session({ id: "user-1" }),
      )?.canUpload,
    ).toBe(true);
  });

  it("keeps viewers and unrelated production users read-only", () => {
    const viewer = styleImageContext(
      progress(),
      session({ permissions: ["progress.read"], roles: ["viewer"] }),
    );
    expect(viewer?.canUpload).toBe(false);
    expect(viewer?.uploadBlockedReason).toContain("查看权限");

    const unrelated = styleImageContext(
      progress({ assigneeUserId: "other-user" }),
      session({ id: "user-1" }),
    );
    expect(unrelated?.canUpload).toBe(false);
    expect(unrelated?.uploadBlockedReason).toContain("负责人");
  });

  it("blocks ended purchase orders and missing field versions", () => {
    expect(
      styleImageContext(progress({ state: "completed" }), session({}))
        ?.uploadBlockedReason,
    ).toContain("已结束");
    expect(
      styleImageContext(progress({ statusVersion: null }), session({}))
        ?.uploadBlockedReason,
    ).toContain("初始化");
  });
});

describe("style image presentation", () => {
  const history: StyleImageHistory = {
    currentImageId: "image-2",
    items: [
      {
        contentUrl: "/api/v1/style-images/image-1/content",
        createdAt: "2026-08-01T00:00:00.000Z",
        createdBy: null,
        createdByName: null,
        id: "image-1",
        mediaType: "image/png",
        originalName: "first.png",
        purchaseOrderId: "po-1",
        sha256: "a".repeat(64),
        sizeBytes: 1_024,
        source: "manual",
      },
      {
        contentUrl: "/api/v1/style-images/image-2/content",
        createdAt: "2026-08-02T00:00:00.000Z",
        createdBy: "user-1",
        createdByName: "管理员",
        id: "image-2",
        mediaType: "image/webp",
        originalName: "current.webp",
        purchaseOrderId: "po-1",
        sha256: "b".repeat(64),
        sizeBytes: 2_048,
        source: "manual",
      },
    ],
  };

  it("resolves the current immutable image and formats its size", () => {
    expect(currentStyleImage(history)?.id).toBe("image-2");
    expect(formatStyleImageBytes(1_024)).toBe("1.0 KB");
    expect(formatStyleImageBytes(2 * 1_024 * 1_024)).toBe("2.00 MB");
  });
});
