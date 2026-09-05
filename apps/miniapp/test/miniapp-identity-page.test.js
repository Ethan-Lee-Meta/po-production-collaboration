const assert = require("node:assert/strict");
const test = require("node:test");

const originalPage = global.Page;
global.Page = () => {};
const {
  displayRoleName,
  invitationResultView,
  invitationStatus,
  invitationView,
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

test("keeps unclaimed invitations active until claimed or revoked", () => {
  assert.deepEqual(invitationStatus({ claimedAt: null, revokedAt: null }), {
    active: true,
    label: "待领取",
  });
  assert.deepEqual(
    invitationStatus({
      claimedAt: "2026-08-31T00:00:00.000Z",
      revokedAt: null,
    }),
    { active: false, label: "已领取" },
  );
  assert.deepEqual(
    invitationStatus({
      claimedAt: null,
      revokedAt: "2026-08-31T00:00:00.000Z",
    }),
    { active: false, label: "已撤销" },
  );
});

test("presents invitation roles with neutral names", () => {
  const invitation = invitationView(
    {
      claimedAt: null,
      createdAt: "2026-08-31T08:00:00.000Z",
      displayName: "前段使用者",
      revokedAt: null,
      roleKeys: ["front_finishing", "viewer"],
    },
    [
      { key: "front_finishing", name: "前整" },
      { key: "viewer", name: "只读" },
    ],
  );
  assert.equal(invitation.active, true);
  assert.equal(invitation.roleLabel, "制作前段 / 只读");
  assert.equal(invitation.statusLabel, "待领取");
});

test("presents regenerated invitation materials with a reusable primary link", () => {
  const result = invitationResultView(
    {
      fallbackUrl: "https://example.test/invite/new-token",
      invitation: { roleKeys: ["front_finishing"] },
      miniProgramCodeDataUrl: null,
      urlLink: "https://wxaurl.cn/new-link",
      warnings: [],
    },
    [{ key: "front_finishing", name: "前整" }],
  );
  assert.equal(result.primaryLink, "https://wxaurl.cn/new-link");
  assert.equal(result.roleLabel, "制作前段");
  assert.equal(result.hasDistinctFallback, true);
});
