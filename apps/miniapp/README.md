# 建意微信小程序

原生微信小程序工程，不需要 npm 构建。一个工程服务全部角色，登录账号决定任务范围和可编辑字段。

## 微信开发者工具导入

1. 打开微信开发者工具，选择“小程序 -> 导入项目”。
2. 项目目录选择本目录 `apps/miniapp`。
3. 开发阶段可使用测试号；正式体验版和上传必须使用公司小程序 AppID。
4. 当前服务器为 HTTP/IP。开发调试时在“详情 -> 本地设置”勾选“不校验合法域名”；此设置只用于开发。
5. 登录后检查“任务、PO 查询、我的”三个底部入口。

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

仓库提供 `scripts/open-local-devtools.ps1`，用于写入被 Git 忽略的本机配置并调用微信开发者工具 CLI。AppID 必须通过 `-AppId` 或本机环境变量 `WECHAT_MINIAPP_APPID` 提供，不会保存在 Git 中。当前内部验收 API 默认为 `http://47.120.61.170/api/v1`，因此默认关闭合法域名校验。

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

配置 HTTPS 域名后，改为：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\open-local-devtools.ps1 `
  -AppId "实际小程序 AppID" `
  -ApiBaseUrl "https://实际已备案域名/api/v1" `
  -EnableUrlCheck
```

脚本会自动查找常见安装位置。未找到时，设置环境变量后重试：

```powershell
$env:WECHAT_DEVTOOLS_CLI = "C:\实际安装目录\cli.bat"
powershell -ExecutionPolicy Bypass -File .\scripts\open-local-devtools.ps1 `
  -AppId "实际小程序 AppID"
```

AppID 可以存在本机私有配置中；AppSecret、代码上传私钥和微信登录凭据不得写入小程序源码或 Git。开发者工具中的微信账号必须已获得该 AppID 的开发者权限。

## API 环境

默认开发 API：

```text
http://47.120.61.170/api/v1
```

正式体验版/发布版必须在本地建立不提交的 `config.local.js`：

```js
module.exports = {
  API_BASE_URL: "https://实际已备案域名/api/v1",
};
```

同时必须在微信公众平台“小程序后台 -> 开发管理 -> 开发设置 -> 服务器域名”中，将同一个 HTTPS 域名登记为 `request` 合法域名。微信不接受生产小程序使用当前 HTTP IP。

## 页面和角色验收

- 登录：错误账号、过期会话、网络断开均有明确提示。
- 我的任务：可处理、未解锁、已完成；支持客户和 PO 关键词筛选、下拉刷新。
- 更新任务：文本、数量、完成、日期、日期时间和只读图片引用；数量超产二次确认，支持按当前数量手动完成。
- PO 查询：按客户、PO 状态和关键词筛选，查看 12 个节点及原表 53 个字段。
- 特殊工序：刘良和管理员可分别决定埋夹 02、其他特殊工序；不需要时必须填写原因。
- 我的：显示中文角色、任务范围和退出登录。

八个初始人员账号由服务端管理，不写入小程序源码。普通账号不能切换角色，也不能通过客户端更新他人或未解锁任务。

## 上传前检查

1. `project.private.config.json` 使用正式 AppID。
2. `config.local.js` 使用 HTTPS 域名，不包含 IP 或 HTTP。
3. 微信后台已登记 request 合法域名，域名证书链有效。
4. 开发者工具重新打开“域名校验”，完成一次清缓存编译。
5. 分别用管理员、营业、毛仓、前整、后整、辅料、船务账号验证任务范围。
6. 真机验证登录、下拉刷新、数量更新、日期更新、版本冲突和重新登录。
7. 上传体验版后由非开发者微信账号完成一轮业务验收，再提交审核。

## 自动测试

```bash
pnpm --filter @po-flow/miniapp test
```

测试不依赖微信运行时，覆盖查询参数、任务数量、字段 payload、显示值和非适用单双号分支。
