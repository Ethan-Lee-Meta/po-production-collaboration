# 2026-09-05 后台与微信身份易用性验证记录

## 候选范围

- 设计：`docs/plans/2026-09-05-admin-wechat-usability-design.md`
- 实施：`docs/plans/2026-09-05-admin-wechat-usability-implementation.md`
- 数据库迁移头：`0022_admin_wechat_usability`
- 生产目标：`https://jianyiknitting.cn/system/` / `111.230.130.19`

本记录不包含 Cookie、邀请令牌、微信 OpenID、AppSecret、数据库口令或 SSH 私钥。

## 上线前基线

- 生产 release：`f94b961677d4`
- API readiness：`ready`，database 与 storage 均为 `ready`
- 磁盘可用：153 GB，使用率 10%
- Nginx 与 API/Worker/PostgreSQL/ClamAV 容器正常运行。
- `/translations.html` 基线响应为 `X-Frame-Options: DENY` 且 CSP 为 `frame-ancestors 'none'`，与后台 iframe 空白现象一致。

## 自动化验证

### 完整仓库门禁

使用隔离数据库 `po_flow_test` 运行：

```text
TEST_DATABASE_URL=postgresql://…/po_flow_test pnpm check
```

结果：通过。

- 440 个文件格式检查通过。
- 442 个文件静态检查通过。
- 全工作区 TypeScript 类型检查通过。
- 小程序任务筛选与账号范围校验通过。
- 本地脚本 36 项测试通过。
- 小程序 26 项测试通过。
- Web 16 个测试文件、52 项测试通过。
- 数据库 23 个测试文件、79 项测试通过。
- API 33 个测试文件、134 项测试通过。
- Worker 5 个测试文件、19 项测试通过。
- 全工作区构建通过。

### 迁移与发布安全

- `pnpm migration:check`：通过；0022 被识别为追加式迁移，SQL 和快照哈希匹配。
- `pnpm security:audit` 初检发现 Fastify 与 fast-uri 已公开修复的漏洞；已将 Fastify 升级到 5.12.3，并锁定 fast-uri 3.1.6/4.1.3 修复版本。升级后生产依赖审计通过，完整 `pnpm check` 再次通过。
- Nginx 模板测试：通过；只允许翻译页同源嵌入，其余四个 HTTPS location 继续禁止嵌入。
- 生产运维脚本 13 项测试：通过。
- 正式小程序发布配置校验：通过；使用备案 HTTPS API、合法域名校验开启、角色预览关闭。
- 正式小程序发布目录检查：通过；微信自动登录保留，开发角色页面、账号密码登录和服务端密钥标记均未进入发布包。

## 上线前界面检查

在微信开发者工具 Stable v2.01.2510290 打开正式 `.release` 目录：

- 项目编译并进入现有微信测试身份。
- “我的”页显示微信昵称卡片、身份编号、输入框与独立保存按钮。
- “微信身份授权”页显示紧凑横向权限项。
- 最近邀请的有效记录显示“重新生成链接”和“撤销”两个独立操作。
- 正式包调用尚未部署的新昵称接口时得到预期 404；页面仍可继续使用，证明旧 API 兼容边界安全。

## 生产部署结果

待候选提交固定并通过强门禁部署后补充。

## 生产跨端验收

待部署后使用专用测试身份补充，不修改真实业务 PO。
