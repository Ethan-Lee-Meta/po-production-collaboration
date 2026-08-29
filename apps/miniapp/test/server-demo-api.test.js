const test = require("node:test");
const assert = require("node:assert/strict");

function loadApi(user, capturedRequests) {
  global.wx = {
    getStorageSync(key) {
      if (key === "po_flow_access_token") return user ? "demo-token" : "";
      if (key === "po_flow_user") return user;
      return "";
    },
    removeStorageSync() {},
    reLaunch() {},
    request(options) {
      capturedRequests.push(options);
      options.success({ statusCode: 200, data: { items: [] } });
    },
  };
  const apiPath = require.resolve("../services/api");
  const sessionPath = require.resolve("../services/session");
  const reporterPath = require.resolve("../services/runtime-error-reporter");
  delete require.cache[apiPath];
  delete require.cache[sessionPath];
  delete require.cache[reporterPath];
  return require("../services/api");
}

test("routes feature demo requests through isolated server endpoints", async () => {
  const captured = [];
  const api = loadApi({ demo: true }, captured);
  await api.get("/customers");
  assert.match(captured[0].url, /\/api\/v1\/demo\/customers$/);
  assert.equal(captured[0].header.Authorization, "Bearer demo-token");
});

test("starts a server demo session without rewriting the session endpoint", async () => {
  const captured = [];
  const api = loadApi(null, captured);
  await api.startDemo();
  assert.match(captured[0].url, /\/api\/v1\/demo\/session$/);
  assert.equal(captured[0].method, "POST");
  assert.equal(captured[0].header.Authorization, undefined);
});
