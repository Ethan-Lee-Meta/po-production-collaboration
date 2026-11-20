const assert = require("node:assert/strict");
const test = require("node:test");
const config = require("../config");

test("shows the WeChat release version and the packaged version for trial or offline preview", (t) => {
  const originalWx = global.wx;
  const original = config.BUILD_VERSION;
  config.BUILD_VERSION = "1.2.3";
  t.after(() => {
    config.BUILD_VERSION = original;
    if (originalWx === undefined) delete global.wx;
    else global.wx = originalWx;
  });
  const { versionLabel } = require("../services/version");
  for (const [envVersion, version, label] of [
    ["release", "1.2.4", "1.2.4 · 正式版"],
    ["trial", "", "1.2.3 · 体验版"],
    ["develop", "", "1.2.3 · 开发版"],
    ["release", "", "1.2.3 · 正式版"],
  ]) {
    global.wx = {
      getAccountInfoSync: () => ({ miniProgram: { envVersion, version } }),
    };
    assert.equal(versionLabel(), label);
  }
  global.wx = {};
  assert.equal(versionLabel(), "1.2.3");
});
