# 织序 PO 生产协同

面向服装外贸生产团队的 PO 导入、生产进度协作和文件生成交互原型。

## 当前能力

- 展示 Wallis、Burton、Debenhams、NEXT UK、Jaded London、Urban Outfitters 等客户 PO。
- 以客户代码和客户主数据区分所有 PO、状态和导出记录。
- 网页端提供 PO 管理、完整生产进度、状态历史和文件生成工作区。
- 小程序端按角色更新文本、数量、确认、日期和图片等小状态。
- 下游数量严格受直接上游放行数量限制，支持部分完成和累计更新。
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

## 验证

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

## 项目状态

当前已完成 TypeScript 服务端基础、PostgreSQL 数据模型与迁移、管理员登录与 RBAC、数据库会话与 CSRF 防护、客户主数据，以及手工 PO 创建、筛选、分页、修改、取消、版本和审计接口。交互原型继续用于确认网页端和小程序端流程。

流式文件存储、完全重复拦截、持久化解析队列、租约恢复以及版本化解析器注册表已经接入。当前没有可提交的脱敏真实 PO 样本，因此客户专用解析器尚未启用，上传文件会进入人工核对。阿里云 OSS、完整生产进度接口、Excel/PDF/ZIP 文件生成以及微信小程序发布尚未接入。

正式状态字段仍需根据《订单生产进度表V3.xlsx》逐列映射；客户解析规则和业务单据模板需要使用真实 PDF、Excel 及发票/装箱单模板验证。

## 文档

- `docs/plans/2026-08-01-po-production-management-design.md`
- `docs/plans/2026-08-01-po-status-and-document-generation-design.md`
- `docs/plans/2026-08-01-po-status-and-document-generation-implementation.md`
- `prototype/verification.md`
