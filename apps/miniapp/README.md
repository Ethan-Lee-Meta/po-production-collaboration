# 建意微信小程序

原生微信小程序工程，不需要 npm 构建。一个工程服务全部角色；正式环境不要求员工输入账号密码，而是由微信身份映射到后台人员和角色。

## 正式身份流程

正式小程序的身份链路为：

1. 小程序调用 `wx.login()` 获取一次性 code。
2. API 服务端使用小程序 AppID 与 AppSecret 调用微信 `jscode2session`。
3. 服务端只保留用于内部映射的 OpenID SHA-256 指纹；OpenID、`session_key` 和 AppSecret 都不会返回小程序或网页。
4. 首次出现且尚未分配的微信身份只收到一个 `WX-...` 身份编号，不能读取或更新任何生产数据。
5. 管理员在网页版“后台管理 -> 微信小程序身份”中，根据身份编号把该微信身份分配给已有人员。
6. 员工在小程序点击“重新检查”或重新进入后，系统自动签发该人员的现有角色和权限会话。
7. 管理员改绑或解绑时，原人员现有会话会立即撤销。

正式模式下不注册旧的 `/auth/miniapp/login` 账号密码入口；该入口只在开发角色预览模式下保留。网页管理员登录仍使用原有 `/auth/login`。

## 微信开发者工具导入

1. 打开微信开发者工具，选择“小程序 -> 导入项目”。
2. 项目目录选择本目录 `apps/miniapp`。
3. 开发阶段可使用测试号；正式体验版和上传必须使用正式小程序 AppID。
4. HTTP/IP 只允许本地开发调试；正式体验版和发布版必须使用已备案 HTTPS 域名并开启合法域名校验。
5. 身份分配完成后检查“任务、PO 查询、我的”三个底部入口。

仓库中的 `project.config.json` 使用 `touristappid`，目的是避免把真实 AppID 提交到 Git。正式开发者在本地建立不提交的 `project.private.config.json`：

```json
{
  "appid": "实际小程序 AppID",
  "setting": {
    "urlCheck": true
  }
}
```

可参考 `project.private.config.example.json`。

## Windows 本机一键配置与打开

仓库提供 `scripts/open-local-devtools.ps1`，用于写入被 Git 忽略的本机配置并调用微信开发者工具 CLI。AppID 必须通过 `-AppId` 或本机环境变量 `WECHAT_MINIAPP_APPID` 提供，不会保存在 Git 中。

在 Windows PowerShell 中执行：

```powershell
cd apps/miniapp
powershell -ExecutionPolicy Bypass -File .\scripts\open-local-devtools.ps1 `
  -AppId "实际小程序 AppID"
```

也可以先设置仅当前 PowerShell 会话有效的环境变量：

```powershell
$env:WECHAT_MINIAPP_APPID = "实际小程序 AppID"
powershell -ExecutionPolicy Bypass -File .\scripts\open-local-devtools.ps1
```

只生成配置、不打开开发者工具：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\open-local-devtools.ps1 `
  -AppId "实际小程序 AppID" `
  -ConfigureOnly
```

配置 HTTPS 域名后：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\open-local-devtools.ps1 `
  -AppId "实际小程序 AppID" `
  -ApiBaseUrl "https://实际已备案域名/api/v1" `
  -EnableUrlCheck
```

脚本会自动查找常见安装位置。未找到时，可设置：

```powershell
$env:WECHAT_DEVTOOLS_CLI = "C:\实际安装目录\cli.bat"
powershell -ExecutionPolicy Bypass -File .\scripts\open-local-devtools.ps1 `
  -AppId "实际小程序 AppID"
```

AppID 可以存在本机私有配置中；AppSecret、代码上传私钥和微信登录凭据不得写入小程序源码或 Git。开发者工具中的微信账号必须已获得该 AppID 的开发者权限。

## API 服务器配置

正式微信身份认证还需要在 **API 服务器** 设置以下环境变量：

```text
WECHAT_MINIAPP_APP_ID=实际小程序 AppID
WECHAT_MINIAPP_APP_SECRET=实际小程序 AppSecret
```

两项必须同时配置。`WECHAT_MINIAPP_APP_SECRET` 只存在 API 服务器环境中，不写入 `apps/miniapp`、网页资源、Git 或浏览器配置。

正式体验版/发布版还必须在本地建立不提交的 `config.local.js`：

```js
module.exports = {
  API_BASE_URL: "https://实际已备案域名/api/v1",
};
```

同时必须在微信公众平台“小程序后台 -> 开发管理 -> 开发设置 -> 服务器域名”中，将同一个 HTTPS 域名登记为 `request` 合法域名。

## 本地角色预览

本地开发需要模拟不同生产角色时，可启用 API：

```text
NODE_ENV=development
ROLE_PREVIEW_ENABLED=true
```

角色预览和旧小程序账号密码入口仅用于开发，不会在正式模式注册。正式人员权限始终以管理员绑定的后台人员和其服务端角色为准。

## 页面和角色验收

- 身份识别：首次未分配时显示 `WX-...` 身份编号，不显示账号密码输入框。
- 管理员分配：网页版后台可以把身份编号绑定到已有人员，也可以改绑或解绑。
- 已分配登录：再次检查后自动进入任务页，并继承被绑定人员的角色和权限。
- 未分配保护：未分配身份不能查看任务、PO 或更新生产数据。
- 我的任务：可处理、未解锁、已完成；支持客户和 PO 关键词筛选、下拉刷新。
- 更新任务：文本、数量、完成、日期、日期时间和只读图片引用；数量超产二次确认，支持按当前数量手动完成。
- PO 查询：按客户、PO 状态和关键词筛选，查看生产节点和原表字段。
- 特殊工序：按服务端权限决定可操作范围；管理员保留特殊工序决定权。
- 我的：显示服务端角色、任务范围和退出登录。

人员账号和角色由服务端管理，不写入小程序源码。客户端不能自行切换正式角色，也不能通过客户端更新他人或未解锁任务。

## 上传前检查

1. `project.private.config.json` 使用正式 AppID。
2. API 服务器同时设置正确的 `WECHAT_MINIAPP_APP_ID` 与 `WECHAT_MINIAPP_APP_SECRET`。
3. `config.local.js` 使用 HTTPS 已备案域名，不包含 IP 或 HTTP。
4. 微信后台已登记 `request` 合法域名，域名证书链有效。
5. 开发者工具重新打开“域名校验”，完成一次清缓存编译。
6. 用至少两个不同微信账号验证“首次待分配 -> 管理员绑定 -> 自动进入 -> 解绑后立即失效”。
7. 分别把测试微信身份绑定到管理员、营业、毛仓、前整、后整、辅料、船务等人员，验证任务范围。
8. 真机验证下拉刷新、数量更新、日期更新、版本冲突和重新进入后的自动身份恢复。
9. 上传体验版后由非开发者微信账号完成一轮业务验收，再提交审核。

## 自动测试

```bash
pnpm --filter @po-flow/miniapp test
```

工作区 CI 还会使用真实 PostgreSQL 和注入的假微信 code exchange 验证：未分配、管理员绑定、自动登录、权限继承、解绑立即撤销、非管理员禁止管理以及正式模式禁用旧密码登录。
