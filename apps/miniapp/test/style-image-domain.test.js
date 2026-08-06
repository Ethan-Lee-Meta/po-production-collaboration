const test = require("node:test");
const assert = require("node:assert/strict");

const {
  STYLE_IMAGE_MAX_BYTES,
  currentStyleImage,
  filenameFromPath,
  formatStyleImageBytes,
  presentStyleImageHistory,
  styleImageContext,
  validateStyleImageSelection,
} = require("../services/style-image-domain");

test("validates miniapp image selections before upload", () => {
  assert.equal(
    validateStyleImageSelection({
      tempFilePath: "wxfile://tmp/style.webp",
      size: STYLE_IMAGE_MAX_BYTES,
    }),
    null,
  );
  assert.match(
    validateStyleImageSelection({
      tempFilePath: "wxfile://tmp/empty.png",
      size: 0,
    }),
    /有效/,
  );
  assert.match(
    validateStyleImageSelection({
      tempFilePath: "wxfile://tmp/large.jpg",
      size: STYLE_IMAGE_MAX_BYTES + 1,
    }),
    /8 MB/,
  );
  assert.match(
    validateStyleImageSelection({
      tempFilePath: "wxfile://tmp/not-image.pdf",
      size: 100,
    }),
    /JPG/,
  );
});

test("allows only editable active PO setup image fields", () => {
  const field = { type: "image", status: { version: 3 } };
  assert.deepEqual(
    styleImageContext(
      {
        canEdit: true,
        editBlockReason: null,
        purchaseOrderState: "active",
        stageKey: "po_setup",
      },
      field,
    ),
    { canUpload: true, uploadBlockedReason: null },
  );
  assert.match(
    styleImageContext(
      {
        canEdit: false,
        editBlockReason: "任务未分配给当前账号。",
        purchaseOrderState: "active",
        stageKey: "po_setup",
      },
      field,
    ).uploadBlockedReason,
    /未分配/,
  );
  assert.match(
    styleImageContext(
      {
        canEdit: true,
        editBlockReason: null,
        purchaseOrderState: "completed",
        stageKey: "po_setup",
      },
      field,
    ).uploadBlockedReason,
    /已结束/,
  );
  assert.equal(
    styleImageContext({ stageKey: "front_finishing_1" }, field),
    null,
  );
});

test("selects and presents immutable image history", () => {
  const history = {
    currentImageId: "image-2",
    items: [
      {
        id: "image-1",
        createdAt: "2026-08-01T10:20:00.000Z",
        createdByName: null,
        sizeBytes: 1_024,
        source: "import",
      },
      {
        id: "image-2",
        createdAt: "2026-08-02T11:30:00.000Z",
        createdByName: "管理员",
        sizeBytes: 2 * 1_024 * 1_024,
        source: "manual",
      },
    ],
  };
  assert.equal(currentStyleImage(history).id, "image-2");
  const presented = presentStyleImageHistory(history);
  assert.equal(presented[0].sourceLabel, "原始 PO 提取");
  assert.equal(presented[1].versionLabel, "当前版本");
  assert.equal(presented[1].sizeLabel, "2.00 MB");
  assert.equal(formatStyleImageBytes(1_024), "1.0 KB");
  assert.equal(filenameFromPath("wxfile://tmp/current.webp"), "current.webp");
});
