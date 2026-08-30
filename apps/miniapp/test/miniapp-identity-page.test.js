const assert = require("node:assert/strict");
const test = require("node:test");

const originalPage = global.Page;
global.Page = () => {};
const {
  displayRoleName,
  mayManage,
} = require("../pages/miniapp-identities/index");
global.Page = originalPage;

test("uses neutral role labels without changing permission keys", () => {
  assert.equal(
    displayRoleName({
      key: "miniapp_administrator",
      name: "微信小程序管理员",
    }),
    "授权管理",
  );
  assert.equal(
    displayRoleName({ key: "sales", name: "营业 / 售前" }),
    "订单记录",
  );
  assert.equal(displayRoleName({ key: "custom", name: "自定义" }), "自定义");
});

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
