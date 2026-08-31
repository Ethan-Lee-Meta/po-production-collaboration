import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

async function exists(candidate) {
  try {
    await access(candidate);
    return true;
  } catch {
    return false;
  }
}

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(
  option("project-dir", path.join(scriptDirectory, "..", ".release")),
);
const errors = [];

async function text(relativePath) {
  try {
    return await readFile(path.join(projectDirectory, relativePath), "utf8");
  } catch {
    errors.push(`发布目录缺少 ${relativePath}。`);
    return "";
  }
}

let appJson;
try {
  appJson = JSON.parse(await text("app.json"));
} catch {
  errors.push("app.json 不是有效 JSON。");
}

if (appJson) {
  if (appJson.window?.navigationBarTitleText !== "建意订单与进度") {
    errors.push("正式发布包必须使用个人订单与进度标题。");
  }
  if (!Array.isArray(appJson.pages)) {
    errors.push("app.json pages 必须是数组。");
  } else {
    if (!appJson.pages.includes("pages/login/index")) {
      errors.push("正式发布包必须包含微信身份登录页。");
    }
    if (!appJson.pages.includes("pages/miniapp-identities/index")) {
      errors.push("正式发布包必须包含微信用户身份分配页，供小程序管理员使用。");
    }
    if (appJson.pages.includes("pages/role-preview/index")) {
      errors.push("正式发布包不能注册测试角色切换页。");
    }
    if (appJson.pages.includes("pages/role-preview-login/index")) {
      errors.push("正式发布包不能注册本地测试登录页。");
    }
  }
}

if (await exists(path.join(projectDirectory, "pages", "role-preview"))) {
  errors.push("正式发布包不能包含 pages/role-preview 源码目录。");
}
if (await exists(path.join(projectDirectory, "pages", "role-preview-login"))) {
  errors.push("正式发布包不能包含 pages/role-preview-login 源码目录。");
}
if (
  await exists(path.join(projectDirectory, "services", "role-preview-api.js"))
) {
  errors.push("正式发布包不能包含角色预览专用 API 模块。");
}
if (await exists(path.join(projectDirectory, "test"))) {
  errors.push("正式发布包不能包含 miniapp test 目录。");
}
if (await exists(path.join(projectDirectory, "scripts"))) {
  errors.push("正式发布包不能包含发布/开发脚本目录。");
}

const loginJs = await text("pages/login/index.js");
if (!/\bwx\.login\s*\(/.test(loginJs)) {
  errors.push("正式登录页必须调用 wx.login() 获取一次性凭证。");
}
if (!/\bapi\.wechatLogin\s*\(/.test(loginJs)) {
  errors.push("正式登录页必须通过 api.wechatLogin() 完成服务端身份交换。");
}
if (/\bapi\.login\s*\(/.test(loginJs)) {
  errors.push("正式登录页不能调用账号密码 miniapp 登录接口。");
}
if (/\b(username|password|bindUsername|bindPassword)\b/.test(loginJs)) {
  errors.push("正式登录页 JS 不能保留账号密码字段或事件处理器。");
}

const loginWxml = await text("pages/login/index.wxml");
if (
  /<input\b[^>]*(?:name\s*=\s*["'](?:username|password)["']|type\s*=\s*["']password["'])/i.test(
    loginWxml,
  )
) {
  errors.push("正式登录页不能包含账号或密码输入控件。");
}
if (!loginWxml.includes("PERSONAL WORKSPACE")) {
  errors.push("正式登录页必须使用个人工作台标识。");
}

const identityWxml = await text("pages/miniapp-identities/index.wxml");
const workflowSettingsWxml = await text("pages/workflow-settings/index.wxml");
for (const organizationMarker of [
  "PO FLOW / INTERNAL",
  "内部小程序",
  "微信小程序管理员",
  "人员姓名",
  "营业部",
]) {
  if (
    loginWxml.includes(organizationMarker) ||
    identityWxml.includes(organizationMarker) ||
    workflowSettingsWxml.includes(organizationMarker)
  ) {
    errors.push(
      `正式发布包的用户可见文案不能包含组织化标记 ${organizationMarker}。`,
    );
  }
}

let sitemap;
try {
  sitemap = JSON.parse(await text("sitemap.json"));
} catch {
  errors.push("sitemap.json 不是有效 JSON。");
}
if (sitemap?.desc !== "个人订单与制作进度管理小程序") {
  errors.push("正式发布包必须使用个人订单与制作进度说明。");
}

const apiJs = await text("services/api.js");
if (!apiJs.includes('request("/auth/miniapp/wechat"')) {
  errors.push("miniapp API 必须保留 /auth/miniapp/wechat 正式身份入口。");
}
for (const developmentMarker of [
  "/auth/miniapp/login",
  "/auth/miniapp/test-session",
  "/auth/miniapp/test-identities",
  "startTestSession",
  "testIdentities",
]) {
  if (apiJs.includes(developmentMarker)) {
    errors.push(
      `正式 services/api.js 不能包含开发身份接口 ${developmentMarker}。`,
    );
  }
}

const localConfig = await text("config.local.js");
if (!/ROLE_PREVIEW_ENABLED\s*:\s*false\b/.test(localConfig)) {
  errors.push("正式发布配置必须关闭 ROLE_PREVIEW_ENABLED。");
}
const apiMatch = localConfig.match(/API_BASE_URL\s*:\s*["']([^"']+)["']/);
if (!apiMatch?.[1]?.startsWith("https://")) {
  errors.push("正式发布配置必须使用 HTTPS API_BASE_URL。");
}

let privateConfig;
try {
  privateConfig = JSON.parse(await text("project.private.config.json"));
} catch {
  errors.push("project.private.config.json 不是有效 JSON。");
}
if (privateConfig) {
  if (!/^wx[0-9a-fA-F]{16}$/.test(String(privateConfig.appid ?? ""))) {
    errors.push("正式发布包必须使用有效微信小程序 AppID。");
  }
  if (privateConfig.setting?.urlCheck !== true) {
    errors.push("正式发布包必须启用微信合法域名校验。");
  }
}

const forbiddenServerSecrets = [
  "WECHAT_MINIAPP_APP_SECRET",
  "jscode2session",
  "server-secret",
];
for (const [relativePath, content] of [
  ["pages/login/index.js", loginJs],
  ["services/api.js", apiJs],
  ["config.local.js", localConfig],
]) {
  for (const secretMarker of forbiddenServerSecrets) {
    if (content.includes(secretMarker)) {
      errors.push(
        `${relativePath} 包含只应存在于服务端的敏感标记 ${secretMarker}。`,
      );
    }
  }
}

if (errors.length > 0) {
  console.error(`小程序发布目录未通过安全校验：${projectDirectory}`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`小程序发布目录安全校验通过：${projectDirectory}`);
console.log("微信自动身份登录: 已确认");
console.log("测试角色页面/接口: 已从发布包剔除");
console.log("账号密码登录 UI/API: 未发现");
console.log("服务端微信密钥标记: 未发现");
