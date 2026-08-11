const assert = require("node:assert/strict");
const test = require("node:test");

const originalPage = global.Page;
global.Page = () => {};
const { mayManage } = require("../pages/miniapp-identities/index");
global.Page = originalPage;

test("allows only system or miniapp identity administrators into assignment page", () => {
  assert.equal(
    mayManage({
      roles: ["miniapp_administrator"],
      permissions: ["miniapp.identity.manage"],
    }),
    true,
  );
  assert.equal(
    mayManage({
      roles: ["administrator"],
      permissions: ["system.admin", "miniapp.identity.manage"],
    }),
    true,
  );
  assert.equal(
    mayManage({
      roles: ["front_finishing"],
      permissions: ["po.read", "progress.write"],
    }),
    false,
  );
  assert.equal(mayManage(null), false);
});
