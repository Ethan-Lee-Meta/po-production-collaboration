const test = require("node:test");
const assert = require("node:assert/strict");
const { API_BASE_URL } = require("../config");

function loadApi(wxOverrides = {}) {
  global.wx = {
    getStorageSync(key) {
      return key === "po_flow_access_token" ? "miniapp-token" : "";
    },
    removeStorageSync() {},
    reLaunch() {},
    ...wxOverrides,
  };
  const apiPath = require.resolve("../services/api");
  const sessionPath = require.resolve("../services/session");
  delete require.cache[apiPath];
  delete require.cache[sessionPath];
  return require("../services/api");
}

test("builds miniapp style image upload with query preflight and bearer auth", async () => {
  let captured;
  const api = loadApi({
    uploadFile(options) {
      captured = options;
      options.success({
        statusCode: 201,
        data: JSON.stringify({ currentImageId: "image-1" }),
      });
    },
  });
  const result = await api.uploadStyleImage("task-1", 7, "wxfile://tmp/a.png");
  assert.equal(result.currentImageId, "image-1");
  assert.equal(captured.filePath, "wxfile://tmp/a.png");
  assert.equal(captured.name, "file");
  assert.match(captured.url, /style-image\?expectedVersion=7$/);
  assert.equal(captured.header.Authorization, "Bearer miniapp-token");
  assert.equal(captured.header["x-client-kind"], "miniapp");
});

test("downloads protected image content to a local preview path", async () => {
  let captured;
  const api = loadApi({
    downloadFile(options) {
      captured = options;
      options.success({
        statusCode: 200,
        tempFilePath: "wxfile://tmp/image.png",
      });
    },
  });
  const result = await api.downloadProtectedFile(
    "/api/v1/style-images/image-1/content",
  );
  assert.equal(result, "wxfile://tmp/image.png");
  assert.equal(captured.url, `${API_BASE_URL}/style-images/image-1/content`);
  assert.equal(captured.header.Authorization, "Bearer miniapp-token");
});

test("parses optimistic image conflicts from upload responses", async () => {
  const api = loadApi({
    uploadFile(options) {
      options.success({
        statusCode: 409,
        data: JSON.stringify({
          code: "CONFLICT",
          detail: "图片或 PO 状态已经变化，请刷新后重试。",
        }),
      });
    },
  });
  await assert.rejects(
    api.uploadStyleImage("task-1", 2, "wxfile://tmp/a.png"),
    (error) =>
      error.code === "CONFLICT" &&
      error.statusCode === 409 &&
      /刷新/.test(error.message),
  );
});

test("keeps the current session when a development login attempt is rejected", async () => {
  let relaunches = 0;
  const api = loadApi({
    reLaunch() {
      relaunches += 1;
    },
    request(options) {
      options.success({
        statusCode: 401,
        data: { code: "INVALID_CREDENTIALS", detail: "登录失败" },
      });
    },
  });

  await assert.rejects(
    api.request("/development-login", {
      method: "POST",
      preserveSessionOnUnauthorized: true,
    }),
    (error) => error.code === "INVALID_CREDENTIALS",
  );
  assert.equal(relaunches, 0);
});
