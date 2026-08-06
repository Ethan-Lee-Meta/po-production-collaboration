import { isIP } from "node:net";

function option(name, environmentName) {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0) return process.argv[index + 1];
  return process.env[environmentName];
}

function booleanOption(name, environmentName, errors) {
  const value = option(name, environmentName);
  if (value === "true") return true;
  if (value === "false") return false;
  errors.push(`${name} 必须明确设置为 true 或 false。`);
  return undefined;
}

const errors = [];
const appId = option("app-id", "WECHAT_MINIAPP_APPID");
const apiBaseUrl = option("api-base-url", "WECHAT_MINIAPP_API_BASE_URL");
const urlCheck = booleanOption("url-check", "WECHAT_MINIAPP_URL_CHECK", errors);
const rolePreviewEnabled = booleanOption(
  "role-preview-enabled",
  "WECHAT_MINIAPP_ROLE_PREVIEW_ENABLED",
  errors,
);

if (!appId || !/^wx[0-9a-fA-F]{16}$/.test(appId)) {
  errors.push(
    "AppID 必须是 wx 开头并包含 16 位十六进制字符的正式小程序 AppID。",
  );
}

let parsedApiUrl;
try {
  parsedApiUrl = apiBaseUrl ? new URL(apiBaseUrl) : undefined;
} catch {
  errors.push("API_BASE_URL 不是有效 URL。");
}

if (!parsedApiUrl) {
  if (!apiBaseUrl) errors.push("必须提供正式 API_BASE_URL。");
} else {
  if (parsedApiUrl.protocol !== "https:") {
    errors.push("正式小程序 API_BASE_URL 必须使用 HTTPS。");
  }
  if (
    parsedApiUrl.hostname === "localhost" ||
    parsedApiUrl.hostname.endsWith(".local") ||
    isIP(parsedApiUrl.hostname) !== 0
  ) {
    errors.push(
      "正式小程序 API_BASE_URL 必须使用已备案并配置的域名，不能使用本机名或 IP 地址。",
    );
  }
  if (parsedApiUrl.port) {
    errors.push("正式小程序 API_BASE_URL 不应包含自定义端口。");
  }
  if (parsedApiUrl.username || parsedApiUrl.password) {
    errors.push("正式小程序 API_BASE_URL 不能包含账号或密码。");
  }
  if (parsedApiUrl.search || parsedApiUrl.hash) {
    errors.push("正式小程序 API_BASE_URL 不能包含查询参数或片段。");
  }
  if (parsedApiUrl.pathname.replace(/\/+$/, "") !== "/api/v1") {
    errors.push("正式小程序 API_BASE_URL 必须以 /api/v1 作为固定路径。");
  }
}

if (urlCheck !== true) {
  errors.push("正式上传前必须启用微信开发者工具的合法域名校验。");
}
if (rolePreviewEnabled !== false) {
  errors.push("正式上传包必须关闭测试角色切换。");
}

if (errors.length > 0) {
  console.error("小程序发布配置未通过校验：");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log("小程序发布配置校验通过。");
console.log(`AppID: ${appId}`);
console.log(
  `API: ${parsedApiUrl.origin}${parsedApiUrl.pathname.replace(/\/+$/, "")}`,
);
console.log("合法域名校验: 已启用");
console.log("测试角色切换: 已关闭");
