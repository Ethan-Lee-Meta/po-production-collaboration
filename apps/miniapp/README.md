# 建意微信小程序

原生微信小程序工程，不需要 npm 构建。一个工程服务全部角色；正式环境不要求员工输入账号密码，而是由微信身份映射到后台人员和角色。

## 正式身份流程

正式小程序的身份链路为：

1. 小程序调用 `wx.login()` 获取一次性 code。
2. API 服务端使用小程序 AppID 与 AppSecret 调用微信 `jscode2session`。
3. 服务端只保留用于内部映射的 OpenID SHA-256 指纹；OpenID、`session_key` 和 AppSecret 都不会返回小程序或网页。
4. 网页管理员或小程序管理员可预先填写称呼和角色，生成一次性邀请链接/小程序码；邀请领取前长期有效，领取一次或撤销后失效。服务端只保存邀请令牌的 SHA-256，不保存可直接使用的原始令牌。
5. 受邀人用微信打开链接或扫描小程序码后，当前微信身份自动领取预设角色；邀请领取一次后立即失效，也可在后台提前撤销。
6. 没有邀请的首次微信身份只收到一个 `WX-...` 身份编号，不能读取或更新任何数据；网页管理员仍可按编号直接填写姓名并选择角色。
7. 网页管理员也可授予“小程序管理员”角色；小程序管理员可在“我的 -> 微信用户身份分配”中继续分配角色，但不能授予网页系统管理员角色。
8. 用户重新检查或进入后自动按最新角色登录；角色变更或取消分配会立即撤销原有会话。

正式模式下不注册旧的 `/auth/miniapp/login` 账号密码入口；该入口只在开发角色预览模式下保留。网页管理员登录仍使用原有 `/auth/login`。

## 开发目录与正式发布目录

`apps/miniapp` 是**开发源码目录**。它保留 `pages/role-preview`、测试代码和本地开发脚本，方便开发期模拟角色，因此 **不能直接作为正式上传目录**。

正式体验版/发布版必须先运行 `scripts/configure-release.ps1`。脚本会生成被 Git 忽略的：

```text
apps/miniapp/.release
```

`.release` 是独立正式发布目录，会自动：

- 从 `app.json` 移除 `pages/role-preview/index`；
- 不复制 `pages/role-preview`、`test`、`scripts` 和开发文档；
- 写入正式 AppID；
- 写入 HTTPS `API_BASE_URL`；
- 强制 `ROLE_PREVIEW_ENABLED: false`；
- 强制微信合法域名校验；
- 再执行一次源码安全校验，确认登录页使用 `wx.login()` + `/auth/miniapp/wechat`，且没有账号密码 UI 或服务端微信密钥标记。

**正式上传时，只导入 `.release`；不要上传 `apps/miniapp` 开发源码目录。**

## 微信开发者工具：开发调试

开发阶段可以直接导入 `apps/miniapp`：

1. 打开微信开发者工具，选择“小程序 -> 导入项目”。
2. 项目目录选择 `apps/miniapp`。
3. 开发阶段可使用测试号或本机私有 AppID 配置。
4. HTTP/IP 只允许本地开发调试；正式体验版和发布版必须使用已备案 HTTPS 域名。

仓库中的 `project.config.json` 使用 `touristappid`，避免把真实 AppID 提交到 Git。本地开发可以建立被 Git 忽略的 `project.private.config.json`；可参考 `project.private.config.example.json`。

## Windows 本机开发一键配置与打开

仓库提供 `scripts/open-local-devtools.ps1`，用于开发调试时写入本机配置并调用微信开发者工具 CLI。AppID 必须通过 `-AppId` 或本机环境变量 `WECHAT_MINIAPP_APPID` 提供，不会保存在 Git 中。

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

只生成开发配置、不打开开发者工具：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\open-local-devtools.ps1 `
  -AppId "实际小程序 AppID" `
  -ConfigureOnly
```

开发环境配置 HTTPS 域名时：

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

## Windows 正式发布包生成

先确保正式 API 已有 HTTPS 已备案域名，然后在 PowerShell 执行：

```powershell
cd apps/miniapp
powershell -ExecutionPolicy Bypass -File .\scripts\configure-release.ps1 `
  -AppId "实际小程序 AppID" `
  -ApiBaseUrl "https://实际已备案域名/api/v1"
```

成功后脚本会显示：

```text
Release directory: ...\apps\miniapp\.release
```

在微信开发者工具中**新导入或切换到这个 `.release` 目录**，清缓存编译后再上传体验版/正式版。

如果需要生成到其他临时目录，可额外指定：

```powershell
-ReleaseDirectory "D:\temp\jianyi-miniapp-release"
```

AppID 可以进入本机发布目录；AppSecret、代码上传私钥和微信登录凭据不得写入小程序源码、`.release` 或 Git。开发者工具中的微信账号必须已获得该 AppID 的开发者权限。

## API 服务器配置

正式微信身份认证需要在 **API 服务器** 设置：

```text
WECHAT_MINIAPP_APP_ID=实际小程序 AppID
WECHAT_MINIAPP_APP_SECRET=实际小程序 AppSecret
WECHAT_MINIAPP_ENV_VERSION=release
```

前两项必须同时配置。`WECHAT_MINIAPP_ENV_VERSION` 决定邀请打开 `develop`、`trial` 或 `release` 版本，生产默认使用 `release`。`WECHAT_MINIAPP_APP_SECRET` 只存在 API 服务器环境中，不写入 `apps/miniapp`、`.release`、网页资源、Git 或浏览器配置。

同时必须在微信公众平台“小程序后台 -> 开发管理 -> 开发设置 -> 服务器域名”中，将正式 HTTPS 域名登记为 `request` 合法域名。

## 本地角色预览

本地开发需要模拟不同生产角色时，可启用 API：

```text
NODE_ENV=development
ROLE_PREVIEW_ENABLED=true
```

开发源码目录保留 `pages/role-preview-login` 和 `pages/role-preview`。前者只用于本机管理员登录并建立测试会话，后者用于切换服务端返回的测试身份；正式 `.release` 目录会物理剔除这两个页面。旧小程序账号密码入口也只在 development + role preview 模式注册。正式人员权限始终以管理员绑定的后台人员及其服务端角色为准。

## 页面和角色验收

- 身份识别：首次未分配时显示 `WX-...` 身份编号，不显示账号密码输入框。
- 邀请授权：网页版后台和小程序授权管理页都可按称呼、角色生成长期有效的一次性链接/小程序码，查看领取状态并撤销未领取邀请；小程序端还可复制链接和保存二维码。`wx.login` 后由服务端原子领取，不能重复使用。
- 管理员分配：没有邀请时，网页版后台仍可按身份编号直接填写姓名、多选角色或取消分配；小程序管理员可在小程序内执行同类分配。
- 已分配登录：再次检查后自动进入任务页，并取得该微信身份最新的角色和权限。
- 未分配保护：未分配身份不能查看任务、PO 或更新生产数据。
- 我的任务：可处理、未解锁、已完成；支持客户和 PO 关键词筛选、下拉刷新。
- 更新任务：文本、数量、完成、日期、日期时间和只读图片引用；数量超产二次确认，支持按当前数量手动完成。
- PO 查询：按客户、PO 状态和关键词筛选，查看生产节点和原表字段。
- 特殊工序：按服务端权限决定可操作范围；管理员保留特殊工序决定权。
- 我的：显示服务端角色、任务范围和退出登录；授权管理员可进入微信用户身份分配页。

人员账号和角色由服务端管理，不写入小程序源码。普通客户端不能自行切换正式角色；只有授权的小程序管理员能调用身份分配接口，且不能授予网页系统管理员角色。

## 正式上传前检查

1. API 服务器同时设置正确的 `WECHAT_MINIAPP_APP_ID` 与 `WECHAT_MINIAPP_APP_SECRET`。
2. 微信后台已登记正式 HTTPS `request` 合法域名，域名证书链有效。
3. 运行 `configure-release.ps1` 成功生成 `.release`，不得直接上传开发源码目录。
4. `.release/app.json` 不包含 `pages/role-preview/index`，`.release/pages/role-preview` 不存在。
5. `.release/config.local.js` 使用 HTTPS 已备案域名并明确关闭 `ROLE_PREVIEW_ENABLED`。
6. 微信开发者工具导入 `.release` 后启用合法域名校验并完成一次清缓存编译。
7. 用至少三个不同微信账号验证“首次待分配 -> 网页直配小程序管理员 -> 小程序管理员生成邀请链接/二维码 -> 第三人领取 -> 自动进入 -> 取消分配后立即失效”。
8. 分别为测试微信身份分配营业、毛仓、前整、后整、辅料、船务等角色，验证任务范围；确认小程序管理员不能授予网页系统管理员。
9. 真机验证下拉刷新、数量更新、日期更新、版本冲突和重新进入后的自动身份恢复。
10. 上传体验版后由非开发者微信账号完成一轮业务验收，再提交审核。

## 自动测试

```bash
pnpm --filter @po-flow/miniapp test
```

自动测试除了业务域逻辑，还会真实生成临时正式发布目录并验证：

- 开发源码目录不能通过正式发布目录校验；
- 正式包物理剔除测试角色页和测试/脚本目录；
- 登录页必须使用 `wx.login()` + `api.wechatLogin()`；
- 登录页不能出现账号密码输入；
- 正式 API 必须为 HTTPS；
- `ROLE_PREVIEW_ENABLED` 必须关闭；
- AppID 与合法域名校验必须正确；
- 小程序运行时代码不能出现服务端 AppSecret / `jscode2session` 等敏感标记。

工作区 CI 还会使用真实 PostgreSQL 和注入的假微信 code exchange 验证：一次性邀请领取与防重复、邀请撤销、未分配、网页直接分配、小程序管理员继续分配、阻止系统权限升级、自动登录、权限继承、取消分配立即撤销、非管理员禁止管理以及正式模式禁用旧密码登录。
