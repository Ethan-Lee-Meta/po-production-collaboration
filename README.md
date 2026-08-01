# 织序 PO 生产协同

面向服装外贸生产团队的 PO 导入、生产进度协作和文件生成交互原型。

## 当前能力

- 展示 Wallis、Burton、Debenhams、NEXT UK、Jaded London、Urban Outfitters 等客户 PO。
- 以客户代码和客户主数据区分所有 PO、状态和导出记录。
- 网页端提供 PO 管理、完整生产进度、状态历史和文件生成工作区。
- V3 工作流固化 12 个顺序节点、8 位责任人和原表 53 个状态字段。
- 同一个小程序按登录账号动态显示本人任务，不复制角色专用页面。
- 小程序端支持文本、数量、确认、日期、日期时间和图片引用等小状态。
- 下游数量严格受直接上游放行数量限制，支持部分完成和累计更新。
- 前整按 K 批号奇偶分配，特殊工序由刘良分别决定埋夹 02 和其他工序。
- 内部进度表预览包含“完整进度”和“更新明细”两个工作表。
- 文件生成支持客户、日期类型/范围、PO 状态、节点、负责人等筛选。
- 已预留商业发票、装箱单、清关发票、毛料计算表和原始 PO 打包入口。
- API 流式接收 PDF/XLSX，按 SHA-256 拒绝完全相同文件并创建解析任务。
- 独立 Worker 使用 PostgreSQL 租约队列处理任务，未知格式安全进入人工核对。

## 本地运行

启动 PostgreSQL、初始化管理员并运行 API：

```bash
docker compose -f infra/docker/compose.dev.yml up -d --wait
pnpm install
ADMIN_PASSWORD='replace-with-a-strong-password' pnpm --filter @po-flow/api admin:create
pnpm --filter @po-flow/api dev
pnpm --filter @po-flow/worker dev
```

API 默认监听 `http://127.0.0.1:8080`，健康检查为
`/api/v1/health/ready`。首次管理员初始化也会执行数据库迁移和角色权限初始化。

运行交互原型：

```bash
python3 -m http.server 4173 --directory prototype
```

访问：

- 管理员网页：`http://127.0.0.1:4173/`
- 小程序原型：`http://127.0.0.1:4173/#mini`
- 文件生成：`http://127.0.0.1:4173/#exports`

原生微信小程序工程位于 `apps/miniapp`。使用微信开发者工具导入该目录；
开发环境可关闭域名校验，正式发布前必须将 `config.js` 改为已备案并在微信后台登记的 HTTPS 域名。

## 验证

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

## 项目状态

当前已完成 TypeScript 服务端基础、PostgreSQL 数据模型与迁移、管理员登录与 RBAC、网页 Cookie 会话、小程序 Bearer 会话、客户主数据，以及手工 PO 创建、筛选、分页、修改、取消、版本和审计接口。

V3 的 53 个字段、PO 激活快照、责任人任务、单双号分配、严格顺序、部分数量放行、超量确认、手动完成、特殊工序分支和状态事件已经接入数据库与 API。原生微信小程序已有登录、任务列表、动态字段详情和更新页面。

流式文件存储、完全重复拦截、持久化解析队列、租约恢复以及版本化解析器注册表已经接入。下一阶段仍需用真实客户 PO 样本启用客户专用解析器，并实现真实 Excel/PDF/ZIP 文件生成；微信正式发布还需要 AppID、HTTPS 域名和开发者授权。

## 文档

- `docs/plans/2026-08-01-po-production-management-design.md`
- `docs/plans/2026-08-01-po-status-and-document-generation-design.md`
- `docs/plans/2026-08-01-po-status-and-document-generation-implementation.md`
- `docs/plans/2026-08-01-workflow-v3-role-client-design.md`
- `docs/operations/2026-08-01-v3-deployment-verification.md`
- `prototype/verification.md`
