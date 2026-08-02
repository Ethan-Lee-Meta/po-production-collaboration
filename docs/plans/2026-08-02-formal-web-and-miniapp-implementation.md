# 正式网页与微信小程序客户端实施计划

**Goal:** 用真实 API 和真实权限替换线上演示站点，并交付可由微信开发者工具直接编译的原生小程序工程。

**Source design:** `docs/plans/2026-08-02-formal-web-and-miniapp-design.md`

**Architecture:** 新增零运行时依赖的 TypeScript SPA；复用 Fastify Cookie/Bearer 会话与 V3 动态任务 API；补齐按 PO 聚合的完整进度读取模型；原生小程序增加查询、筛选、正式配置和错误恢复；Nginx 托管网页静态构建产物。

**Technology:** TypeScript 7、浏览器原生模块、HTML/CSS、原生微信小程序、Node.js 22、Fastify 5、PostgreSQL 17、Drizzle ORM、Vitest、Nginx、Docker Compose。

**Assumptions:** 现有 V3 后端规则和 8 个账号保持不变；服务器暂时继续使用 HTTP/IP，网页可正式运行但微信公开提交需后续提供 AppID 和 HTTPS 合法域名；本轮优先完成真实客户端和内部进度查看，发票/装箱单等业务文件生成器沿用已批准的后续阶段边界。

## Task 1: 建立正式网页外壳和会话边界

**Depends on:** None

**Files:**
- Create: `apps/web/package.json`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/index.html`
- Create: `apps/web/src/*`
- Create: `apps/web/test/*`

**Steps:**
1. 先写路由、筛选和 API 错误映射测试。
2. 建立无框架 SPA 构建、Cookie 会话恢复、登录/退出和 CSRF 客户端。
3. 实现响应式壳层、五个一级入口、加载/空/错误状态和通知区。
4. 运行 `pnpm --filter @po-flow/web test && pnpm --filter @po-flow/web typecheck && pnpm --filter @po-flow/web build`。

**Acceptance:** 未登录只能看到正式登录页；登录后刷新可恢复会话；生产构建不包含演示数据。

## Task 2: 接入 PO、客户与导入真实数据

**Depends on:** Task 1

**Files:**
- Modify: `apps/web/src/*`
- Test: `apps/web/test/*`

**Steps:**
1. 实现客户主数据加载和带客户身份的筛选控件。
2. 实现 PO 列表、详情、新建、改货期、取消和流程激活操作。
3. 实现 PDF/XLSX 单文件上传、导入历史、解析状态和重复文件错误。
4. 验证所有写操作使用 CSRF 和冲突恢复。

**Acceptance:** 管理员可在网页完成 PO 从导入/建档到流程激活的真实操作，列表按客户、状态、日期和关键词筛选。

## Task 3: 实现完整进度读取模型和网页工作区

**Depends on:** Tasks 1 and 2

**Files:**
- Modify: `packages/database/src/repositories/workflow-repository.ts`
- Modify: `apps/api/src/routes/progress.ts`
- Modify: `packages/contracts/src/progress.ts`
- Modify: `apps/web/src/*`
- Test: `packages/database/src/repositories/workflow-repository.integration.test.ts`
- Test: `apps/api/src/progress.integration.test.ts`

**Steps:**
1. 先写按客户、日期、PO 状态、节点、负责人过滤的完整进度集成测试。
2. 返回 PO 主行、12 节点、53 字段当前值、负责人和最后更新时间。
3. 网页实现完整进度台账、批次轨道和按需详情。
4. 验证取消、跳过、等待、部分完成和超产显示。

**Acceptance:** 管理员可从一个界面查看任意 PO 的所有小状态，筛选不混淆客户。

## Task 4: 完善原生微信小程序

**Depends on:** Task 3

**Files:**
- Modify: `apps/miniapp/app.json`
- Modify: `apps/miniapp/project.config.json`
- Create/Modify: `apps/miniapp/pages/*`
- Modify: `apps/miniapp/services/*`
- Create: `apps/miniapp/config.example.js`
- Create: `apps/miniapp/README.md`
- Test: `apps/miniapp/test/*`

**Steps:**
1. 补齐任务筛选、下拉刷新、分页、PO 查询和管理员全部任务视角。
2. 补齐日期/时间控件、超产二次确认、特殊工序决定、版本冲突刷新和离线错误。
3. 将开发 IP 与正式域名配置分离，提供微信开发者工具导入及上传检查。
4. 运行领域测试，并在微信开发者工具执行编译与页面验收。

**Acceptance:** 八种账号使用同一个小程序工程得到正确任务范围；工程可直接导入微信开发者工具，且不存在演示角色切换。

## Task 5: 正式构建、部署和回归

**Depends on:** Tasks 1-4

**Files:**
- Modify: `infra/docker/Dockerfile`
- Modify: `infra/nginx/po-flow.conf`
- Modify: `infra/scripts/deploy.sh`
- Modify: `README.md`
- Modify: `docs/operations/*`

**Steps:**
1. 将网页构建加入工作区和容器构建，Nginx 根目录切到 `apps/web/dist`。
2. 执行 `pnpm check`，修复格式、类型、测试和构建问题。
3. 备份服务器数据库和当前 release，部署不可变版本。
4. 浏览器验证登录、PO、完整进度、导入和移动宽度；重启服务器后验证恢复。
5. 推送功能分支并记录 commit、release、健康检查和外部发布待办。

**Acceptance:** `http://47.120.61.170/` 提供正式网页而非原型，API/Worker/PostgreSQL 健康且可回滚。

## Verification Matrix

| 要求 | 任务 | 证据 |
| --- | --- | --- |
| 网页真实登录与数据 | 1、2 | 会话/API 测试与线上浏览器检查 |
| 客户、时间、PO 状态筛选 | 2、3 | 查询参数测试与筛选结果 |
| 53 个小状态查看 | 3 | 数据库/API 集成测试与详情页 |
| 八角色小程序更新 | 4 | 小程序领域测试与开发者工具编译 |
| 低资源和高性能 | 1、5 | 无前端运行时依赖、静态构建和响应检查 |
| 可部署可回滚 | 5 | release 目录、健康检查和运维记录 |

