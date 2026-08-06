# 微信小程序正式发布检查

## 当前开发配置不能直接上传

仓库中的默认小程序配置用于本地开发：

- `project.config.json` 使用 `touristappid`；
- 默认 API 是 HTTP 地址；
- 开发环境可通过 `config.local.js` 开启测试角色；
- 本地开发时可关闭微信合法域名校验。

这些设置不会影响本地调试，但正式上传前必须生成独立的本机发布配置。

## 正式发布前置条件

1. 已取得正式小程序 AppID；
2. API 已部署到已备案并配置有效 HTTPS 证书的域名；
3. 微信公众平台已将该 HTTPS 域名加入 request 合法域名；
4. API 固定地址以 `/api/v1` 结尾；
5. 正式包关闭测试角色切换；
6. 微信开发者工具启用合法域名校验。

IP 地址、HTTP 地址、localhost、自定义端口或带查询参数的地址均不能通过发布校验。

## 生成本机正式发布配置

在项目根目录运行：

```powershell
powershell -ExecutionPolicy Bypass `
  -File .\apps\miniapp\scripts\configure-release.ps1 `
  -AppId "wx0123456789abcdef" `
  -ApiBaseUrl "https://miniapp.example.com/api/v1"
```

请将示例 AppID 和域名替换为实际正式值。

脚本会先执行发布校验。只有全部条件通过后，才会写入以下被 Git 忽略的本机文件：

- `apps/miniapp/project.private.config.json`
- `apps/miniapp/config.local.js`

生成结果固定为：

- `urlCheck = true`
- `compileHotReLoad = false`
- `ROLE_PREVIEW_ENABLED = false`

## 单独执行发布校验

也可以先设置环境变量，再运行：

```powershell
$env:WECHAT_MINIAPP_APPID = "wx0123456789abcdef"
$env:WECHAT_MINIAPP_API_BASE_URL = "https://miniapp.example.com/api/v1"
$env:WECHAT_MINIAPP_URL_CHECK = "true"
$env:WECHAT_MINIAPP_ROLE_PREVIEW_ENABLED = "false"
pnpm miniapp:release-check
```

## 上传前人工核对

1. 微信开发者工具右上角显示正式 AppID；
2. 调试器请求地址全部为正式 HTTPS 域名；
3. 首页不显示“测试角色”入口；
4. 管理员、只读、营业和各生产节点账号分别登录验证；
5. PO、任务、特殊工序和文件下载均访问同一正式数据库；
6. 开启合法域名校验后无网络错误；
7. 版本号、提交 SHA 和本次上线变更记录一致。

正式上传不应提交 `config.local.js` 或 `project.private.config.json` 到 GitHub。
