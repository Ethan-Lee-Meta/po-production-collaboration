const assert = require("node:assert/strict");
const { access, cp, mkdtemp, readFile, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const projectDirectory = path.resolve(__dirname, "..");
const prepareScript = path.join(
  projectDirectory,
  "scripts",
  "prepare-release.mjs",
);
const sourceValidator = path.join(
  projectDirectory,
  "scripts",
  "validate-release-source.mjs",
);

function runNode(script, args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: projectDirectory,
    encoding: "utf8",
  });
}

async function pathExists(candidate) {
  try {
    await access(candidate);
    return true;
  } catch {
    return false;
  }
}

test("formal release package excludes development-only identity switching", async () => {
  const temporaryRoot = await mkdtemp(
    path.join(os.tmpdir(), "po-flow-miniapp-release-"),
  );
  const sourceFixture = path.join(temporaryRoot, "source");
  const releaseDirectory = path.join(sourceFixture, ".release");

  try {
    await cp(projectDirectory, sourceFixture, {
      recursive: true,
      filter(candidate) {
        const relative = path.relative(projectDirectory, candidate);
        return (
          relative !== ".release" && !relative.startsWith(`.release${path.sep}`)
        );
      },
    });

    const rawSourceValidation = runNode(sourceValidator, [
      "--project-dir",
      sourceFixture,
    ]);
    assert.notEqual(rawSourceValidation.status, 0);
    assert.match(
      `${rawSourceValidation.stdout}\n${rawSourceValidation.stderr}`,
      /测试角色|正式发布配置|project\.private\.config/,
    );

    const prepared = runNode(prepareScript, [
      "--source",
      sourceFixture,
      "--app-id",
      "wx0123456789abcdef",
      "--api-base-url",
      "https://miniapp.example.com/api/v1",
    ]);
    assert.equal(prepared.status, 0, prepared.stderr || prepared.stdout);

    const validated = runNode(sourceValidator, [
      "--project-dir",
      releaseDirectory,
    ]);
    assert.equal(validated.status, 0, validated.stderr || validated.stdout);

    const appJson = JSON.parse(
      await readFile(path.join(releaseDirectory, "app.json"), "utf8"),
    );
    assert.equal(appJson.window.navigationBarTitleText, "建意订单与进度");
    assert.equal(appJson.pages.includes("pages/login/index"), true);
    assert.equal(appJson.pages.includes("pages/role-preview/index"), false);
    assert.equal(
      appJson.pages.includes("pages/role-preview-login/index"),
      false,
    );
    assert.equal(
      await pathExists(path.join(releaseDirectory, "pages", "role-preview")),
      false,
    );
    assert.equal(
      await pathExists(
        path.join(releaseDirectory, "pages", "role-preview-login"),
      ),
      false,
    );
    assert.equal(
      await pathExists(
        path.join(releaseDirectory, "services", "role-preview-api.js"),
      ),
      false,
    );
    assert.equal(await pathExists(path.join(releaseDirectory, "test")), false);
    assert.equal(
      await pathExists(path.join(releaseDirectory, "scripts")),
      false,
    );
    assert.equal(
      await pathExists(path.join(releaseDirectory, ".release")),
      false,
    );

    const localConfig = await readFile(
      path.join(releaseDirectory, "config.local.js"),
      "utf8",
    );
    assert.match(localConfig, /https:\/\/miniapp\.example\.com\/api\/v1/);
    assert.match(localConfig, /ROLE_PREVIEW_ENABLED:\s*false/);
    assert.equal(
      require(path.join(releaseDirectory, "config.local.js")).BUILD_VERSION,
      require("../package.json").version,
    );

    const privateConfig = JSON.parse(
      await readFile(
        path.join(releaseDirectory, "project.private.config.json"),
        "utf8",
      ),
    );
    assert.equal(privateConfig.appid, "wx0123456789abcdef");
    assert.equal(privateConfig.setting.urlCheck, true);

    const loginJs = await readFile(
      path.join(releaseDirectory, "pages", "login", "index.js"),
      "utf8",
    );
    const loginWxml = await readFile(
      path.join(releaseDirectory, "pages", "login", "index.wxml"),
      "utf8",
    );
    assert.match(loginJs, /wx\.login\s*\(/);
    assert.match(loginJs, /api\.wechatLogin\s*\(/);
    assert.doesNotMatch(loginJs, /api\.login\s*\(/);
    assert.doesNotMatch(
      loginJs,
      /\b(username|password|bindUsername|bindPassword)\b/,
    );
    assert.match(loginWxml, /邀请链接或 .*邀请码/);
    assert.doesNotMatch(
      loginWxml,
      /<input\b[^>]*(?:name\s*=\s*["'](?:username|password)["']|type\s*=\s*["']password["'])/i,
    );
    assert.match(loginWxml, /PERSONAL WORKSPACE/);
    assert.doesNotMatch(loginWxml, /PO FLOW \/ INTERNAL|管理员|生产数据/);

    const identityWxml = await readFile(
      path.join(releaseDirectory, "pages", "miniapp-identities", "index.wxml"),
      "utf8",
    );
    assert.match(identityWxml, /微信身份授权/);
    assert.doesNotMatch(identityWxml, /微信小程序管理员|人员姓名|待分配人员/);

    const sitemap = JSON.parse(
      await readFile(path.join(releaseDirectory, "sitemap.json"), "utf8"),
    );
    assert.equal(sitemap.desc, "个人订单与制作进度管理小程序");

    const apiJs = await readFile(
      path.join(releaseDirectory, "services", "api.js"),
      "utf8",
    );
    assert.match(apiJs, /\/auth\/miniapp\/wechat/);
    assert.doesNotMatch(
      apiJs,
      /\/auth\/miniapp\/(?:login|test-session|test-identities)/,
    );
    assert.doesNotMatch(apiJs, /\b(?:startTestSession|testIdentities)\b/);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
