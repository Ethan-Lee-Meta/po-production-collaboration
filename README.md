# 建意 PO 生产协同

面向服装外贸生产团队的 PO 导入、生产进度协作和文件生成平台。

## 当前能力

- 展示 Wallis、Burton、Debenhams、NEXT UK、Jaded London、Urban Outfitters 等客户 PO。
- 以客户代码和客户主数据区分所有 PO、状态和导出记录。
- 正式网页端使用真实 API，提供登录、总览、PO 管理、完整生产进度、导入和文件中心。
- V3 工作流固化 12 个顺序节点、8 位责任人和原表 53 个状态字段。
- 同一个小程序按登录账号动态显示本人任务，不复制角色专用页面。
- 小程序端支持文本、数量、确认、日期、日期时间和图片引用等小状态。
- 下游数量严格受直接上游放行数量限制，支持部分完成和累计更新。
- 前整按 K 批号奇偶分配，特殊工序由刘良分别决定埋夹 02 和其他工序。
- 网页和小程序均可查看单个 PO 的 12 个节点与原表全部 53 个状态字段。
- 文件生成支持客户、日期类型/范围、PO 状态、节点、负责人等筛选。
- 已实现商业发票、装箱单、清关发票、毛料计算表和原始 PO 去重打包。
- API 流式接收 PDF/XLSX，按 SHA-256 拒绝完全相同文件并创建解析任务。
- 已支持 Boohoo 集团、Jaded London、Urban Outfitters 和 NEXT 的真实 PDF/XLSX 解析与多 PO 复核入库。
- 管理员可在导入复核中修正字段、补充中文描述/颜色；同合同号再次导入会生成新版本并保留 K 批号和生产进度。
- 文件中心可按客户、日期、PO 状态、节点和负责人筛选，生成包含全部 53 个小状态的内部进度 XLSX 或单客户进度 XLSX。
- 客户进度表支持按导出批次回导 Comments、追加轮次、版本校验和完全重复文件拦截。
- 文件中心支持筛选后逐张勾选 PO、业务资料预检、主体资料复用和逐 PO 明细维护。
- 原始 PO ZIP 按客户分目录，同一物理文件只归档一次，并附带可追溯的 `manifest.xlsx`。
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

构建正式网页：

```bash
pnpm --filter @po-flow/web build
python3 -m http.server 4173 --directory apps/web/dist
```

访问：

- 管理员网页：`http://127.0.0.1:4173/`

原生微信小程序工程位于 `apps/miniapp`。使用微信开发者工具可直接导入；详细配置、角色验收和上传检查见 `apps/miniapp/README.md`。

## 验证

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

## 项目状态

当前已完成 TypeScript 服务端、PostgreSQL 数据模型与迁移、管理员登录与 RBAC、网页 Cookie 会话、小程序 Bearer 会话、客户主数据，以及手工 PO 创建、筛选、分页、修改、取消、版本和审计接口。

V3 的 53 个字段、PO 激活快照、责任人任务、单双号分配、严格顺序、部分数量放行、超量确认、手动完成、特殊工序分支和状态事件已经接入数据库与 API。正式网页使用真实数据库；原生微信小程序包含登录、任务更新、PO 查询、完整进度和特殊工序决定。

流式文件存储、完全重复拦截、持久化解析队列、租约恢复以及版本化解析器注册表已经接入。四类客户专用解析器已用真实样本验证；导入复核、PO 版本更新、内部/客户进度 XLSX 和 Comments 轮次回导已经完成并部署。

商业发票、装箱单、清关发票和毛料计算表已提供系统标准 XLSX 模板，生成时冻结 PO、补充资料和主体资料版本；原始 PO ZIP 已支持去重归档与清单追溯。后续取得公司现行模板后，可只替换版本化模板层而不修改业务数据。中文描述和颜色当前由导入复核人员确认，不调用外部翻译服务；微信公开发布还需要正式 AppID、已备案 HTTPS 域名和开发者权限。

## 文档

- `HANDOFF.md`：新电脑、新维护人员和新 Codex 账号的完整交接入口。
- `docs/plans/2026-08-01-po-production-management-design.md`
- `docs/plans/2026-08-01-po-status-and-document-generation-design.md`
- `docs/plans/2026-08-01-po-status-and-document-generation-implementation.md`
- `docs/plans/2026-08-01-workflow-v3-role-client-design.md`
- `docs/plans/2026-08-02-po-import-and-progress-workbooks-design.md`
- `docs/operations/2026-08-01-v3-deployment-verification.md`
- `docs/operations/2026-08-02-po-import-workbooks-deployment-verification.md`
- `prototype/verification.md`
