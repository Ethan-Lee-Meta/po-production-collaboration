# 后台管理与微信身份易用性修复 Implementation Plan

**Goal:** 让后台翻译内嵌、退出操作、微信身份资料、待分配身份清理、邀请链接轮换和权限布局全部达到已批准的验收标准，并通过网页—小程序生产联动验证。

**Source design:** `docs/plans/2026-09-05-admin-wechat-usability-design.md`

**Architecture:** 保留现有后台与翻译独立页面边界，用精确 Nginx 同源策略恢复 iframe；在现有微信身份与邀请仓储上增加可回滚字段和事务操作；API 继续复用 Fastify 鉴权/CSRF/审计；网页和原生微信小程序分别消费同一组管理接口。

**Technology:** TypeScript、Fastify、Zod、Drizzle ORM、PostgreSQL、原生 DOM/CSS、微信小程序 JavaScript/WXML/WXSS、Vitest、Node test runner、Nginx、Docker/systemd 生产发布脚本。

**Assumptions:** 员工填写的“微信昵称”是用户自报信息而非微信平台验证的个人微信号；待分配身份移除为可恢复归档；邀请“重新获取”采用令牌轮换并使旧链接失效；生产仍为 `111.230.130.19` 上由 `/srv/po-flow` 强门禁脚本管理的现有实例，域名和微信 AppID/AppSecret 保持不变。

## Task 1: 增加微信昵称与身份归档的数据模型

**Depends on:** None

**Files:**
- Modify: `packages/database/src/schema/wechat-miniapp-identities.ts`
- Create: `packages/database/drizzle/0022_admin_wechat_usability.sql`
- Create: `packages/database/drizzle/meta/0022_snapshot.json`
- Modify: `packages/database/drizzle/meta/_journal.json`
- Modify: `packages/database/src/repositories/wechat-miniapp-identity-repository.ts`
- Test: `apps/api/src/miniapp-wechat-identity.integration.test.ts`

**Steps:**
1. 先在集成测试中定义昵称默认值、归档后列表不可见、再次 `observe` 自动恢复、已分配身份禁止归档和审计事件的期望。
2. 在身份表增加可空 `wechat_nickname` 与 `archived_at`，并为按应用过滤可见身份添加合适索引。
3. 运行 `pnpm --filter @po-flow/database db:generate -- --name admin_wechat_usability`；期望只生成追加式 0022 迁移和元数据。
4. 扩展身份记录映射；`list` 排除归档记录；`observe` 在命中旧身份时清除归档时间；增加按当前映射用户更新昵称与仅归档未分配身份的事务方法。
5. 归档、恢复和昵称更新写入不含 OpenID 的审计事件；归档冲突返回可区分结果。
6. 运行 `pnpm migration:check` 和 `pnpm --filter @po-flow/database typecheck`；期望迁移链和类型检查通过。
7. Commit with `feat(database): add recoverable miniapp identity profiles`.

**Acceptance:** 旧数据无需回填即可读取；昵称可保存；未分配身份可归档并从列表消失；相同微信再次登录后恢复；已分配身份不会被归档。

## Task 2: 增加昵称、归档和邀请轮换 API

**Depends on:** 1

**Files:**
- Modify: `packages/database/src/repositories/wechat-miniapp-invitation-repository.ts`
- Modify: `apps/api/src/routes/miniapp-identities.ts`
- Modify: `apps/api/src/routes/account.ts`
- Modify: `apps/api/src/app.ts`
- Test: `apps/api/src/miniapp-wechat-identity.integration.test.ts`

**Steps:**
1. 先补充接口测试：小程序已认证用户可更新自己的昵称；网页/小程序管理员可归档未分配身份；越权、已分配、空昵称和超长昵称被拒绝。
2. 为有效未领取邀请增加事务轮换方法，仅在 `claimed_at` 和 `revoked_at` 均为空时原子替换 `token_hash` 并写审计。
3. 在管理员路由增加身份归档和邀请重新生成端点；重新生成复用现有二维码、URL Link、小程序路径及网页兜底链接生成逻辑。
4. 在账户路由增加当前已认证小程序身份的昵称更新端点，并通过应用 ID 与当前用户映射定位身份；网页普通账号不得伪造其他身份。
5. 对冲突、未找到、失效邀请和微信材料生成部分失败返回稳定错误与警告；不返回旧令牌或 OpenID。
6. 运行 `pnpm --filter @po-flow/api test -- miniapp-wechat-identity.integration.test.ts`；期望新旧微信身份、邀请和权限测试全部通过。
7. Commit with `feat(api): manage miniapp nicknames archives and invite rotation`.

**Acceptance:** 三类新操作都有鉴权、校验、事务和审计；邀请轮换后新令牌可领取，旧令牌返回失效；微信材料失败不丢失基础链接。

## Task 3: 在小程序提供昵称入口并同步身份管理能力

**Depends on:** 2

**Files:**
- Modify: `apps/miniapp/pages/profile/index.js`
- Modify: `apps/miniapp/pages/profile/index.wxml`
- Modify: `apps/miniapp/pages/profile/index.wxss`
- Modify: `apps/miniapp/pages/miniapp-identities/index.js`
- Modify: `apps/miniapp/pages/miniapp-identities/index.wxml`
- Modify: `apps/miniapp/pages/miniapp-identities/index.wxss`
- Test: `apps/miniapp/test/miniapp-identity-page.test.js`
- Test: `apps/miniapp/test/release-safety.test.js`

**Steps:**
1. 提取并测试昵称标准化、邀请状态和管理操作可见性等稳定业务规则。
2. 在“我的”页增加非强制微信昵称输入/保存控件，保存成功后刷新本地显示，失败时保持草稿并显示明确提示。
3. 小程序身份管理列表展示身份编号、昵称、人员姓名和角色；未分配项增加带确认的“移除”操作。
4. 最近邀请的有效记录增加“重新生成链接”，成功后复用现有邀请材料展示和复制逻辑；失效记录禁用该操作。
5. 调整 WXML/WXSS，使称呼一行、权限下一行横向紧凑换行，复选框与文字对齐，并检查常见手机宽度。
6. 运行 `pnpm --filter @po-flow/miniapp test` 和 `pnpm miniapp:release-check`；期望单元测试和正式包安全检查通过。
7. Commit with `feat(miniapp): add nickname and reusable identity invitations`.

**Acceptance:** 员工可从小程序保存昵称；有管理权限的角色可移除待分配身份和重新生成邀请；无管理权限角色看不到管理入口；正式包不含开发预览能力。

## Task 4: 修复网页版身份管理内容与紧凑布局

**Depends on:** 2

**Files:**
- Modify: `apps/web/src/miniapp-identity-admin.ts`
- Modify: `apps/web/src/miniapp-identity-admin.css`
- Create: `apps/web/src/miniapp-identity-admin.test.ts`

**Steps:**
1. 为邀请状态、操作可用性和角色布局数据模型增加可独立测试的纯函数测试。
2. 身份表增加微信昵称列；空值显示“未填写”；待分配项增加“从列表移除”，已分配项不提供该按钮。
3. 最近邀请增加“重新生成链接”，成功后在当前面板直接显示可复制链接、备用链接、小程序码和调试路径，并刷新历史状态。
4. 将邀请表单改成“称呼首行、权限次行横向排列、提交按钮同一操作行”；角色复选框统一固定尺寸、基线、点击区域和间距。
5. 压缩身份表格行高和角色区域宽度，在窄屏保持横向滚动或合理换行，不隐藏操作。
6. 运行 `pnpm --filter @po-flow/web test`、`pnpm --filter @po-flow/web typecheck` 和 `pnpm --filter @po-flow/web build`；期望全部通过。
7. Commit with `feat(web): improve miniapp identity administration`.

**Acceptance:** 网页后台可查看昵称、移除待分配身份、重新生成邀请；截图所示复选框未对齐和占空过大问题消失。

## Task 5: 分离身份摘要与退出登录

**Depends on:** None

**Files:**
- Modify: `apps/web/src/main.ts`
- Modify: `apps/web/src/styles.css`
- Test: `apps/web/src/session-controller.test.ts`

**Steps:**
1. 将侧栏 `user-card` 从整体按钮改为身份摘要容器，并增加独立、语义明确的退出按钮。
2. 退出按钮点击后先调用 `window.confirm`；取消时不触发 API 和本地会话清理，确认时保持现有可靠退出流程。
3. 调整焦点、悬停、危险操作视觉和移动端尺寸，保证身份卡主体不可点击且退出按钮点击区域明确。
4. 运行 `pnpm --filter @po-flow/web test` 和 `pnpm --filter @po-flow/web typecheck`；期望会话控制回归通过。
5. Commit with `fix(web): prevent accidental sidebar logout`.

**Acceptance:** 点击头像、姓名、用户名或身份卡空白处均不会退出；独立按钮只有确认后才退出。

## Task 6: 恢复同源翻译内嵌并保留全站防嵌入

**Depends on:** None

**Files:**
- Modify: `infra/nginx/po-flow.conf`
- Modify: `infra/scripts/render-nginx-config.test.sh`
- Test: `scripts/production-operations.test.mjs`

**Steps:**
1. 在渲染测试中先断言 `/translations.html` 精确 location 使用 `SAMEORIGIN` 和 `frame-ancestors 'self'`，其他 Web location 仍使用 `DENY` 和 `frame-ancestors 'none'`。
2. 仅修改翻译页面的响应头；不放宽 API、主页、系统主页面、资源或发布元数据策略。
3. 运行 `bash infra/scripts/render-nginx-config.test.sh` 和 `pnpm test:operations`；期望 Nginx 模板安全断言与生产脚本测试通过。
4. Commit with `fix(nginx): allow same-origin translation embedding`.

**Acceptance:** 后台 iframe 可以同源加载翻译页，跨站 iframe 仍被响应头和 CSP 阻止。

## Task 7: 完整自动化、浏览器和小程序联动验收

**Depends on:** 3, 4, 5, 6

**Files:**
- Create: `docs/operations/2026-09-05-admin-wechat-usability-verification.md`

**Steps:**
1. 运行 `pnpm check`、`pnpm migration:check`、`pnpm security:audit` 和 `pnpm miniapp:release-check`；期望全部通过。
2. 启动隔离本地环境，迁移数据库并创建专用测试身份；不得使用生产业务 PO 验证写操作。
3. 在桌面和窄屏浏览器验证翻译内嵌、侧栏退出确认、身份列表、归档恢复、邀请轮换、复制和紧凑权限布局。
4. 使用微信开发者工具验证小程序“填写昵称 → 网页出现 → 网页分配角色 → 小程序重新登录权限更新”的完整流程，并对全部角色检查可见页面、允许操作和拒绝操作。
5. 验证网页生成邀请、小程序领取、网页显示领取状态；另生成邀请后轮换，确认旧链接失败而新链接成功。
6. 把命令、版本、测试身份、截图/响应状态及无法自动化的边界记录到验证文档，且不记录令牌、Cookie、OpenID 或 AppSecret。
7. Commit with `test: verify admin and miniapp identity workflows`.

**Acceptance:** 五项原始问题和全角色网页—小程序互动都有可复查证据，且没有生产业务数据副作用。

## Task 8: 生产备份、部署与复验

**Depends on:** 7

**Files:**
- Modify: `docs/operations/2026-09-05-admin-wechat-usability-verification.md`

**Steps:**
1. 确认 Git 工作区干净、候选提交 SHA 固定、生产 SSH 主机密钥匹配，并读取当前生产 release/健康状态。
2. 按 `docs/operations/deployment.md` 准备 Linux x64 发布物并传送到 `111.230.130.19`；只使用 `infra/scripts/deploy.sh` 的强门禁流程，先完成新鲜备份、备份校验、恢复演练和迁移策略检查。
3. 部署候选 SHA；期望数据库迁移、API/Worker、Nginx、TLS、release metadata 和公开 Web 检查全部成功，维护模式被安全解除。
4. 构建并上传微信小程序新版本，记录实际版本号和上传结果；不在日志中写入私钥或 AppSecret。
5. 在 `https://jianyiknitting.cn/system/` 复验翻译内嵌、退出交互和管理员身份流程；使用测试微信完成昵称、分配、邀请轮换与角色权限联动。
6. 将生产 SHA、迁移头、备份/恢复门禁结果、网页状态、小程序版本和剩余人工发布步骤写入验证文档。
7. Commit with `docs: record production admin usability deployment`.

**Acceptance:** 域名服务、API、后台和小程序运行新版本；五项修复在生产通过；部署可由固定 SHA、门禁报告和不含秘密的验证记录追溯。

## Verification Matrix

| Requirement | Task | Automated/manual evidence | Expected result |
| --- | --- | --- | --- |
| 中英文对照后台可显示 | 6, 7, 8 | Nginx 渲染测试、浏览器 iframe 检查、生产响应头 | 同源显示，跨站仍禁止 |
| 防止误退出 | 5, 7, 8 | Web 测试、身份卡与确认交互 | 卡片无动作，独立按钮确认后退出 |
| 身份编号与微信昵称 | 1, 2, 3, 4, 7 | API 集成测试、小程序保存、网页列表 | 昵称跨端一致，空值安全显示 |
| 待分配身份可清理 | 1, 2, 3, 4, 7 | 归档/冲突/恢复测试和跨端操作 | 归档隐藏，再登录恢复，已分配不可归档 |
| 最近邀请可重新取得链接 | 2, 3, 4, 7 | 令牌轮换集成测试与领取流程 | 新链接可用，旧链接失效 |
| 权限紧凑且对齐 | 3, 4, 7 | 桌面/窄屏/开发者工具视觉检查 | 横向换行、基线一致、空间明显缩小 |
| 全角色网页—小程序互动 | 7, 8 | 角色矩阵、审计记录、生产复验 | 各角色只见和只能执行被授权功能 |
| 安全部署 | 8 | 迁移、备份、恢复演练、健康门禁 | 固定 SHA 上线且数据与秘密安全 |
