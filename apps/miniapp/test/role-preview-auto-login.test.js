const assert = require("node:assert/strict");
const test = require("node:test");

const {
  localRolePreviewCredentials,
} = require("../pages/role-preview-login/auto-login");

test("uses local role preview credentials only when both values exist", () => {
  assert.deepEqual(
    localRolePreviewCredentials({
      ROLE_PREVIEW_ADMIN_USERNAME: " admin ",
      ROLE_PREVIEW_ADMIN_PASSWORD: "temporary-password",
    }),
    { username: "admin", password: "temporary-password" },
  );
  assert.equal(
    localRolePreviewCredentials({ ROLE_PREVIEW_ADMIN_USERNAME: "admin" }),
    null,
  );
  assert.equal(
    localRolePreviewCredentials({ ROLE_PREVIEW_ADMIN_PASSWORD: "secret" }),
    null,
  );
});
