const assert = require("node:assert/strict");
const test = require("node:test");

const {
  tokenFromLaunchOptions,
  tokenFromValue,
} = require("../services/invitation");

const token = "AbCdEfGhIjKlMnOpQrStUvWx";

test("reads invitation tokens from direct query and mini program scene", () => {
  assert.equal(tokenFromLaunchOptions({ invite: token }), token);
  assert.equal(
    tokenFromValue(
      `pages/login/index?scene=${encodeURIComponent(`invite=${token}`)}`,
    ),
    token,
  );
  assert.equal(
    tokenFromLaunchOptions({ scene: encodeURIComponent(`invite=${token}`) }),
    token,
  );
});

test("reads fallback invitation URLs without accepting malformed tokens", () => {
  assert.equal(
    tokenFromValue(`https://jianyiknitting.cn/invite/${token}`),
    token,
  );
  assert.equal(tokenFromValue("invite=short"), "");
  assert.equal(tokenFromValue("https://example.com/invite/not-a-token"), "");
});
