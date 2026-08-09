# 操作日志与代码质量清理 Implementation Plan

**Goal:** 管理员可在网页集中查询完整操作日志，所有小程序角色可在有权访问的 PO 中查看节点更新时间线，并将仓库 Biome 警告从 59 条降至 0。

**Source design:** `docs/plans/2026-08-09-audit-log-and-quality-cleanup-design.md`

**Architecture:** 将 `audit_events` 高层审计事件与 `status_events` 节点更新事件投影成统一的安全日志模型；管理员端使用游标分页查询，小程序端使用受 PO／任务范围约束的时间线查询。网页新增独立后台模块，小程序在现有任务和 PO 详情内嵌时间线。现有表增加支持全局时间排序的索引。

**Technology:** TypeScript、Fastify、Zod、Drizzle ORM、PostgreSQL、原生 DOM Web 前端、微信小程序 JavaScript/WXML/WXSS、Vitest、Node test、Biome、pnpm。

**Assumptions:** 普通角色当前不需要网页版日志入口；管理员统一日志不返回 `old_value`／`new_value`；节点日志只返回阶段、字段、事件类型、数量摘要、说明、操作人、来源和时间；正式微信登录仍依赖服务器 AppSecret，本地验收继续使用开发者工具角色预览。

## Task 1: 建立统一安全日志查询与索引

**Depends on:** None

**Files:**
- Create: `packages/database/src/repositories/audit-log-repository.ts`
- Create: `packages/database/src/repositories/audit-log-repository.integration.test.ts`
- Modify: `packages/database/src/schema/audit.ts`
- Modify: `packages/database/src/schema/workflow.ts`
- Modify: `packages/database/src/index.ts`
- Create: `packages/database/drizzle/0019_*.sql`
- Create: `packages/database/drizzle/meta/0019_snapshot.json`
- Modify: `packages/database/drizzle/meta/_journal.json`

**Steps:**
1. 先为安全投影、两类事件合并顺序、来源／人员／关键词／日期筛选和稳定游标编写数据库集成测试。
2. 运行 `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow_test pnpm --filter @po-flow/database exec vitest run src/repositories/audit-log-repository.integration.test.ts`; expect 新测试先失败。
3. 实现统一日志记录类型和仓库：分别查询 `audit_events` 与 `status_events`，关联用户、PO、客户，应用同一过滤条件，按 `createdAt + sourceKind + id` 稳定合并并限制页大小。
4. 实现单 PO 时间线查询，合并高层事件和节点事件；不选择敏感 JSON 快照。
5. 为两张事件表增加全局时间排序索引，并补充 `status_events` 的人员时间索引；运行 `pnpm --filter @po-flow/database db:generate` 生成迁移和快照。
6. 运行目标数据库测试和 `pnpm --filter @po-flow/database typecheck`; expect 通过。
7. Commit with `feat(database): add unified audit log queries`。

**Acceptance:** 查询结果包含节点字段更新与高层操作，筛选和跨表游标无重复无遗漏，响应模型不包含敏感快照。

## Task 2: 提供管理员日志与单 PO 时间线 API

**Depends on:** Task 1

**Files:**
- Create: `apps/api/src/routes/audit-logs.ts`
- Create: `apps/api/src/audit-logs.integration.test.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/src/routes/progress.ts`
- Modify: `packages/database/src/repositories/workflow-repository.ts`
- Modify: `apps/api/src/progress-scope.integration.test.ts`

**Steps:**
1. 编写 API 集成测试，覆盖管理员筛选／分页、普通角色 403、单 PO 时间线的角色范围、节点更新后两类端点一致、响应不含敏感字段。
2. 运行目标 API 测试；expect 新测试先失败。
3. 新增 `GET /api/v1/admin/audit-events`，使用 `system.admin` 守卫和 Zod 查询校验，页大小最大 100。
4. 新增 `GET /api/v1/purchase-orders/:id/timeline`，使用 `progress.read`；管理员和全局进度角色可访问，生产角色必须至少被分配到该 PO 的一个节点。
5. 在 workflow repository 增加轻量级 PO 分配检查，避免为鉴权加载完整进度。
6. 对非法日期、来源、游标和超限页大小返回安全的 400；越权返回 403，未知 PO 不泄露额外信息。
7. 运行目标集成测试与 `pnpm --filter @po-flow/api typecheck`; expect 通过。
8. Commit with `feat(api): expose scoped audit timelines`。

**Acceptance:** 管理员能读取统一日志；普通角色只能读取被分配 PO 的时间线；小程序产生的 `status_events` 能立即在两个端点出现。

## Task 3: 新增管理员网页统一操作日志

**Depends on:** Task 2

**Files:**
- Create: `apps/web/src/audit-log-admin.ts`
- Create: `apps/web/src/audit-log-admin.test.ts`
- Create: `apps/web/src/audit-log-admin.css`
- Modify: `apps/web/src/admin-page.ts`
- Modify: `apps/web/src/api.ts`
- Modify: `apps/web/src/types.ts`
- Modify: `apps/web/src/main.ts`

**Steps:**
1. 为安全 HTML 转义、来源／操作中文标签、筛选查询和继续加载状态编写单元测试。
2. 运行 `pnpm --filter @po-flow/web exec vitest run src/audit-log-admin.test.ts`; expect 新测试先失败。
3. 在 API client 和类型层增加统一日志响应与筛选类型。
4. 新增后台“操作日志”标签和首页入口；实现来源、人员、操作、关键词、日期筛选及每页 50 条的继续加载。
5. 表格显示时间、操作人、来源、操作、关联 PO／客户、节点／字段、原因；PO 记录提供打开 PO 详情按钮。
6. 实现加载、空结果、失败、重试和窄屏布局；复用 PO 日志的 action/source 中文映射或抽出共享映射，避免文案分叉。
7. 运行目标 Web 测试、Web typecheck 和 build；expect 通过。
8. Commit with `feat(web): add administrator audit log workspace`。

**Acceptance:** 管理员后台可筛选并浏览合并日志，能区分小程序节点更新和网页操作，并能从日志打开关联 PO。

## Task 4: 在小程序任务和 PO 详情展示节点时间线

**Depends on:** Task 2

**Files:**
- Create: `apps/miniapp/services/audit-timeline-domain.js`
- Create: `apps/miniapp/test/audit-timeline-domain.test.js`
- Modify: `apps/miniapp/pages/task/index.js`
- Modify: `apps/miniapp/pages/task/index.wxml`
- Modify: `apps/miniapp/pages/task/index.wxss`
- Modify: `apps/miniapp/pages/po/index.js`
- Modify: `apps/miniapp/pages/po/index.wxml`
- Modify: `apps/miniapp/pages/po/index.wxss`

**Steps:**
1. 为事件中文展示、精确时间、数量摘要、未知 action 回退和空列表编写 Node 单元测试。
2. 运行 `pnpm --filter @po-flow/miniapp test`; expect 新测试先失败。
3. 实现时间线展示 domain，保持视图逻辑可测试。
4. 任务详情在成功取得 task 后读取该 PO 时间线；PO 详情并行或顺序读取时间线。失败只影响时间线区域，不阻断任务更新或完整进度。
5. 增加可折叠时间线，显示节点／字段、操作人、来源和精确时间；默认限制最近记录，并提供重新加载。
6. 节点字段更新成功后重新读取时间线，使本人操作立即可见。
7. 运行小程序测试和正式包身份切换排除校验；expect 通过。
8. Commit with `feat(miniapp): show scoped PO activity timeline`。

**Acceptance:** 每个角色在自己的任务和相关 PO 中可看到本人操作及其他节点的具体更新时间；无权限 PO 的时间线请求被拒绝。

## Task 5: 将现有单 PO 网页日志补齐节点事件

**Depends on:** Task 1, Task 2

**Files:**
- Modify: `packages/database/src/repositories/purchase-order-insights-repository.ts`
- Modify: `apps/web/src/purchase-order-insights.ts`
- Modify: `apps/web/src/purchase-order-insights.test.ts`
- Modify: `apps/api/src/purchase-orders.integration.test.ts`

**Steps:**
1. 增加回归测试，证明 PO insights 包含 `status_events` 节点更新并保留原有版本、文件和高层审计记录。
2. 复用统一日志仓库的单 PO 投影，替换 insights 中只查 `audit_events` 的逻辑。
3. 增加节点／字段和数量摘要的安全展示，不展示原始 JSON 值。
4. 运行相关数据库、API 和 Web 测试；expect 通过。
5. Commit with `fix(web): include node updates in PO history`。

**Acceptance:** 管理员打开单张 PO 时能看到所有角色的节点更新操作时间，原有操作历史不回退。

## Task 6: 清除全部 Biome 警告

**Depends on:** Tasks 3–5

**Files:**
- Modify: `apps/api/src/config.ts`
- Modify: `apps/miniapp/services/style-image-domain.js`
- Modify: `apps/web/src/purchase-order-insights.test.ts`
- Modify: `packages/database/src/repositories/document-repository.ts`
- Modify: `apps/web/src/readability.css`
- Modify: `apps/web/src/style-image-ui.css`
- Modify: `apps/web/src/styles.css`
- Modify: `apps/web/src/translations-admin.css`
- Modify: any new feature files that produce diagnostics

**Steps:**
1. 保存基线 `pnpm biome lint . --max-diagnostics=200`; expect 现有 59 条警告。
2. 将非空断言改为显式校验和类型收窄，将等价逻辑改为可选链。
3. 通过组件作用域、状态类和规则顺序修复 CSS specificity；用明确状态选择器替代 8 处 `!important`，不增加忽略规则。
4. 运行 `pnpm biome lint . --max-diagnostics=200`; expect 0 warnings、0 errors。
5. 运行受影响组件测试、Web build，并在桌面与窄屏检查登录页、进度表、图片面板、后台管理和翻译页面。
6. Commit with `refactor: clear biome quality warnings`。

**Acceptance:** Biome 输出无警告，页面关键布局和交互未发生非预期变化。

## Task 7: 完整端到端验收

**Depends on:** Tasks 1–6

**Files:**
- Modify: only test fixtures or documentation if verification exposes a defect

**Steps:**
1. 运行 `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow_test pnpm check`; expect 格式、Lint、类型、测试和构建全部通过且无警告。
2. 启动或刷新本地环境，检查 `/api/v1/health/ready` 和网页 HTTP 200。
3. 在微信开发者工具使用 8 个本地角色分别打开任务／PO 时间线；至少执行一次真实节点更新并确认操作立即出现。
4. 在网页管理员后台筛选“小程序”来源，确认同一节点事件、操作人、PO 和时间与小程序一致。
5. 验证普通角色调用管理员日志为 403、调用无关 PO 时间线为 403。
6. 检查 `git diff --check`、Drizzle 元数据父链、工作区状态并总结测试数据。
7. Commit verification-only fixes if any; otherwise leave the worktree clean。

**Acceptance:** 从小程序节点更新到管理员统一日志和单 PO 时间线的主链路完整可见，全部自动化门禁与本地 UI 验收通过。

## Verification Matrix

| Requirement | Task | Evidence |
| --- | --- | --- |
| 管理员统一查看网页、小程序、Worker、系统日志 | 1–3 | 数据库合并测试、API 管理员测试、后台筛选 UI |
| 小程序角色查看本人及同 PO 其他节点时间 | 2、4 | 角色范围集成测试、8 角色开发者工具验收 |
| 单 PO 网页日志保留并补齐节点更新 | 5 | PO insights 数据库/API/Web 回归测试 |
| 普通角色不新增网页版功能但保留接口 | 2–4 | 仅管理员后台入口；受权限约束的通用时间线 API |
| 敏感审计数据不外泄 | 1、2 | 响应白名单测试，不选择 raw JSON 快照 |
| 59 条代码质量警告清零 | 6 | `pnpm biome lint . --max-diagnostics=200` 零警告 |
| 完整业务链路可运行 | 7 | `pnpm check`、readiness、网页和微信开发者工具记录 |

