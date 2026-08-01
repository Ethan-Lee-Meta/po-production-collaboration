# 订单生产进度 V3 全角色客户端实施计划

**Goal:** 将 `订单生产进度表V3.xlsx` 的 53 个字段、8 位责任人、单双号分配和特殊工序规则实现为可持久化、可审计、可由同一个角色客户端更新的生产流程。

**Source design:** `docs/plans/2026-08-01-workflow-v3-role-client-design.md`

**Architecture:** 以共享 V3 清单作为唯一字段定义，发布数据库流程模板；每个激活 PO 保存不可变快照和 PO 级节点负责人；Fastify API 在 PostgreSQL 事务内校验所有权、上游数量和乐观版本；小程序使用动态字段表单，不复制角色页面。

**Technology:** TypeScript 7、Node.js 22、Fastify 5、Zod 4、Drizzle ORM、PostgreSQL 17、Vitest、原生 HTML/CSS/JavaScript 原型；正式客户端后续使用 Taro/微信小程序目标。

**Assumptions:** V3 工作簿 SHA-256 为 `29dee583f3945052763b0b5a90c667b9e529214e7f80e1f4edb491d12c345f34`；空白格式按文本处理，`时间节点` 按日期时间处理；A:I 为 Jeven 管理的 PO 建档字段且图片可空；正式员工账号由管理员创建后绑定责任配置，不在代码中写入默认密码；没有微信 AppID 时先完成 API、全角色网页原型和可测试的客户端领域模型，不宣称已发布微信小程序。

## Task 1: 固化 V3 清单与角色契约

**Depends on:** None

**Files:**
- Create: `packages/contracts/src/workflow-v3.ts`
- Create: `packages/contracts/src/workflow-v3.test.ts`
- Modify: `packages/contracts/src/progress.ts`
- Modify: `packages/contracts/src/identity.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/contracts/package.json`

**Steps:**
1. 先写失败测试，断言 53 列、12 个逻辑节点、8 位责任人、原列号、字段类型、特殊工序和单双号映射。
2. 将工作簿提取结果写为只读 V3 manifest，使用稳定英文 key，并在 metadata 中保留原列、原人员和原格式。
3. 将字段类型扩展为 `text | number | boolean | date | datetime | image`，节点状态增加 `skipped`。
4. 扩展角色 key，但保留旧 key 的兼容解析，避免升级时使现有账号失效。
5. 运行 `pnpm --filter @po-flow/contracts test && pnpm --filter @po-flow/contracts typecheck`；预期全部通过。
6. 提交 `feat: codify the V3 workflow manifest`。

**Acceptance:** 任何 V3 列数、人员、标签、类型或顺序变化都会导致测试失败，其他包可从 `@po-flow/contracts` 读取同一清单。

## Task 2: 扩展流程数据库并发布 V3 模板

**Depends on:** Task 1

**Files:**
- Modify: `packages/database/src/schema/enums.ts`
- Modify: `packages/database/src/schema/workflow.ts`
- Modify: `packages/database/src/schema/index.ts`
- Create: `packages/database/src/seeds/workflow-v3.ts`
- Modify: `packages/database/src/index.ts`
- Create: `packages/database/drizzle/0004_*.sql`
- Modify: `packages/database/drizzle/meta/_journal.json`
- Test: `packages/database/src/schema/schema.integration.test.ts`
- Create: `packages/database/src/seeds/workflow-v3.integration.test.ts`
- Modify: `apps/api/src/bootstrap.ts`
- Modify: `apps/api/src/auth/role-matrix.ts`

**Steps:**
1. 先写集成测试，覆盖新字段类型、`skipped`、PO 节点任务分配、责任人配置、特殊工序决定和必要索引。
2. 新增全局责任人配置表和 PO 快照节点任务表；固定任务保存 assignee，保证人员调整不改写历史 PO。
3. 使用 `pnpm --filter @po-flow/database db:generate` 生成可向前迁移的 SQL；禁止删除历史表或重写状态事件。
4. 实现幂等 V3 模板种子，保存源哈希、列号、导出顺序和 assignment strategy；启动时同步模板和角色权限。
5. 运行 `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm --filter @po-flow/database test`；预期迁移和种子重复运行通过。
6. 提交 `feat: publish the production V3 workflow template`。

**Acceptance:** 新旧数据库都可迁移；已发布 V3 模板恰好包含设计中的 12 个节点和 53 个导出字段；重复启动不产生重复模板或权限。

## Task 3: 实现 PO 激活、负责人分配和任务读取模型

**Depends on:** Task 2

**Files:**
- Create: `packages/database/src/repositories/workflow-repository.ts`
- Create: `packages/database/src/repositories/task-repository.ts`
- Modify: `packages/database/src/index.ts`
- Create: `packages/database/src/repositories/workflow-repository.integration.test.ts`
- Create: `packages/database/src/repositories/task-repository.integration.test.ts`
- Modify: `packages/contracts/src/progress.ts`

**Steps:**
1. 先写激活测试：创建快照、初始化字段、按角色配置分配固定节点、按 K 数字奇偶分配前整、缺少负责人时保留管理员可见的未分配异常。
2. 实现幂等 PO 激活事务；已激活 PO 不允许静默更换模板。
3. 实现 `mine/waiting/completed/admin-all` 游标任务查询，所有查询显式带 customer ID 和 PO 身份。
4. 返回动态字段定义、当前值、直接上游放行数量、可编辑原因和等待原因。
5. 运行相应数据库测试并重复执行奇偶分配用例。
6. 提交 `feat: activate V3 purchase order workflows`。

**Acceptance:** 单号只分配奇数前整负责人、双号只分配偶数前整负责人；普通人员看不到他人可编辑任务，管理员能看到未分配和阻塞任务。

## Task 4: 实现事务化状态更新与特殊工序路由

**Depends on:** Task 3

**Files:**
- Create: `packages/database/src/repositories/progress-repository.ts`
- Create: `packages/database/src/repositories/progress-repository.integration.test.ts`
- Modify: `packages/domain/src/progress/release.ts`
- Modify: `packages/domain/src/progress/quantity.ts`
- Create: `packages/domain/src/progress/stage-state.ts`
- Test: `packages/domain/src/progress/stage-state.test.ts`
- Modify: `packages/domain/src/index.ts`

**Steps:**
1. 先写失败测试，覆盖所有权、锁定节点、文本/完成/日期/日期时间/图片引用、增量数量、乐观版本、取消 PO 和幂等重放。
2. 在单事务内锁定任务、当前字段和直接上游任务；校验后追加状态事件并更新投影。
3. 多个必填数量字段按最小累计值放行；并发更新不得突破上游。
4. 实现刘良特殊工序决定：无需时跳过节点 8、9；需要时启用前整埋夹和后整特殊工序。
5. 连续运行并发测试至少 8 次；预期无超量、无重复事件、无丢失更新。
6. 提交 `feat: enforce transactional V3 progress updates`。

**Acceptance:** 任意客户端都无法绕过人员所有权和上游限制；部分数量即时放行；事件历史完整且重复请求只返回原结果。

## Task 5: 提供任务和完整进度 API

**Depends on:** Task 4

**Files:**
- Create: `apps/api/src/routes/tasks.ts`
- Create: `apps/api/src/routes/progress.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `packages/contracts/src/progress.ts`
- Create: `apps/api/src/tasks.integration.test.ts`
- Create: `apps/api/src/progress.integration.test.ts`
- Modify: `apps/api/src/app.test.ts`

**Steps:**
1. 先写 API 集成测试，覆盖登录角色、CSRF、客户隔离、mine/waiting、详情、更新、特殊工序决定、管理员全进度和事件分页。
2. 实现稳定问题代码：`TASK_LOCKED`、`TASK_NOT_ASSIGNED`、`VERSION_CONFLICT`、`UPSTREAM_LIMIT_EXCEEDED`、`PO_CANCELLED`、`FIELD_TYPE_INVALID`。
3. 写操作审计，记录 request ID、source client、actor、customer、PO、stage 和 field。
4. 在 OpenAPI 中公开新路由；敏感存储路径和内部 assignment settings 不返回客户端。
5. 运行 `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm --filter @po-flow/api test`。
6. 提交 `feat: expose role task and complete progress APIs`。

**Acceptance:** 八位演示人员使用各自会话时只获得正确任务和字段；Jeven 能读取所有 PO 的 53 列完整进度与更新事件。

## Task 6: 将当前小程序原型升级为全角色动态演示

**Depends on:** Task 1

**Files:**
- Modify: `prototype/data.js`
- Modify: `prototype/app.js`
- Modify: `prototype/styles.css`
- Modify: `prototype/domain.js`
- Modify: `prototype/domain.test.js`
- Modify: `prototype/verification.md`

**Steps:**
1. 用 V3 的 8 位责任人和 12 个节点替换两个模拟身份及 6 个示例节点。
2. 角色选择改为紧凑人员选择器；普通人员只看到自己的 ready/partial/waiting 任务，Jeven 看到异常和全量视角。
3. 任务详情渲染该责任人在当前节点的全部 V3 字段和正确输入控件；只读上下文显示前后节点。
4. 加入单号、双号、需要特殊工序、不需要特殊工序、部分数量和锁定等待的代表 PO。
5. 扩展原生 Node 测试，校验 53 列、人员任务、单双号和特殊工序分配；运行 `node --test prototype/domain.test.js`。
6. 在桌面和 390px 手机宽度检查所有角色、任务详情、无任务状态和键盘焦点。
7. 提交 `feat: show every V3 role in the mini-program prototype`。

**Acceptance:** `#mini` 可切换并展示 Jeven、刘良、薛旺革、彭加伟、柯小君、洪总、唐德兵和 Lisa；不存在硬编码的“employee/admin 二选一”任务逻辑。

## Task 7: 建立正式小程序客户端边界

**Depends on:** Tasks 5 and 6

**Files:**
- Create: `apps/mini/package.json`
- Create: `apps/mini/tsconfig.json`
- Create: `apps/mini/src/domain/task-view.ts`
- Create: `apps/mini/src/domain/task-view.test.ts`
- Create: `apps/mini/src/services/api-client.ts`
- Create: `apps/mini/src/services/session-adapter.ts`
- Create: `apps/mini/src/services/local-session-adapter.ts`
- Create: `apps/mini/src/services/wechat-session-adapter.ts`
- Create: `apps/mini/README.md`

**Steps:**
1. 先建立与 UI 框架无关的任务视图模型、字段控件映射、错误恢复和 API 客户端，并用共享 contracts 验证响应。
2. 提供开发本地会话 adapter 与微信登录 adapter 接口；没有 AppID 时禁止伪造正式发布配置。
3. 测试六类字段、等待原因、数量上限、重复提交和版本冲突呈现。
4. 评估 Taro 当前稳定版本和微信基础库要求后再锁定依赖；该步骤必须使用官方文档并记录包体预算。
5. 运行该包 typecheck/test/build；提交 `feat: establish the production mini-program client boundary`。

**Acceptance:** 客户端领域层不依赖角色专用页面，可直接消费 Task 5 API；微信发布唯一剩余外部前提是 AppID/密钥和开发者授权。

## Task 8: 全量回归、部署和故障验证

**Depends on:** Tasks 1-7

**Files:**
- Modify: `README.md`
- Modify: `docs/operations/deployment.md`
- Modify: `docs/plans/2026-08-01-workflow-v3-role-client-implementation.md`

**Steps:**
1. 运行 `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check`。
2. 构建 linux/amd64 单镜像，校验 Compose 与 Nginx 配置并生成部署前备份。
3. 部署固定提交 SHA；迁移后验证旧管理员权限、V3 模板、任务查询和 Worker。
4. 用服务器本地会话完成单号/双号和特殊工序端到端烟雾测试；不通过公网传输密码。
5. 验证 `http://47.120.61.170/#mini` 的 8 人视角、桌面/手机响应式和公共健康端点。
6. 重启服务器并确认 PostgreSQL、API、Worker、Nginx、页面和数据恢复。
7. 更新 Draft PR、部署记录和 CI 证据；提交 `docs: record V3 role workflow verification`。

**Acceptance:** GitHub CI 通过；服务器重启后 8 人动态原型可见，API 任务/状态链路可用，数据和备份校验通过，8080 仍仅绑定 loopback。

## Verification Matrix

| 需求 | 任务 | 验证 | 证据 |
| --- | --- | --- | --- |
| V3 53 列为唯一字段定义 | 1、2 | manifest 和种子测试 | 列号/角色/标签/类型快照 |
| 所有实际人员使用同一个客户端 | 6、7 | 角色视图与任务视图测试 | 8 位人员视角 |
| 前整单双号分配 | 3、6 | 奇偶批号集成测试 | 单号/双号 assignee 不同 |
| 特殊工序动态路由 | 4、6 | 决定分支集成测试 | skip 或前整/后整任务 |
| 上游完成前下游不可操作 | 4、5 | 锁和并发集成测试 | 稳定错误代码和无超量 |
| 部分数量继续流通 | 4、5 | 最小累计放行测试 | downstream limit 更新 |
| 管理员查看全部 53 列 | 5 | 完整进度 API 测试 | 同一状态投影 |
| 小程序与网页/导出一致 | 1、5、8 | 共享 manifest 和端到端检查 | 相同 field key/value |
| 升级、备份和重启可靠 | 2、8 | 迁移、SHA、重启验证 | 运维记录和 CI |
