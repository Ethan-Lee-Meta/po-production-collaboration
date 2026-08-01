# PO 生产协同系统生产架构设计

**日期：** 2026-08-01  
**状态：** 已批准  
**代码仓库：** `Ethan-Lee-Meta/po-production-collaboration`  
**首个部署目标：** Ubuntu 单机 `47.120.61.170`

## 1. 目标与原则

将现有静态交互原型升级为正式系统，同时满足：

- 生产进度更新具有严格事务一致性和完整审计历史；
- 客户 PO 解析器、工作流字段和文件模板可独立扩展；
- 单机部署运行快速、资源可控，不提前引入微服务复杂度；
- 网页、小程序与后端共享类型和校验规则，减少重复代码与维护成本；
- 所有运行环境、数据库迁移和发布步骤都可由 GitHub 追溯和回滚。

第一阶段坚持模块化单体，不引入 Redis、Kafka、Kubernetes、服务网格或独立搜索集群。

## 2. 技术架构

采用 TypeScript Monorepo：

- API：Fastify；
- 管理网页：React + Vite；
- 微信小程序：Taro；
- 数据库：PostgreSQL；
- 数据访问：Drizzle schema/migrations，性能热点允许经过测试的原生 SQL；
- 运行时校验与共享契约：Zod；
- 后台任务：PostgreSQL 队列表，使用 `FOR UPDATE SKIP LOCKED`；
- 文件存储：统一存储接口，第一阶段使用本地磁盘，后续可切换阿里云 OSS；
- 网关与静态文件：Nginx；
- 工作区与依赖：pnpm workspace，不引入 Nx 或 Turborepo。

### 2.1 仓库结构

```text
apps/
  api/                  Fastify HTTP API
  admin-web/            管理员网页
  mini/                 Taro 微信小程序
  worker/               解析、翻译和文件生成任务
packages/
  contracts/            Zod DTO、错误码和共享 API 类型
  domain/               PO、流程、数量和文档兼容性纯业务规则
  database/             Drizzle schema、迁移、仓储实现
  file-storage/         本地磁盘与未来 OSS 适配器
  po-parsers/           客户 PO 解析器注册表与插件
  document-engine/      文件模板注册表与生成管线
  observability/        日志、请求 ID、健康检查
infra/
  docker/               生产镜像与 Compose
  nginx/                Nginx 站点配置
  scripts/              初始化、备份、部署、回滚脚本
prototype/              已批准交互原型，作为实现参照
docs/                   设计、实施和运维文档
```

### 2.2 运行拓扑

```text
Internet
  -> Nginx :80/:443
       -> admin-web 静态文件
       -> /api/v1/* -> API 127.0.0.1:3000

API -> PostgreSQL
API -> FileStorage
Worker -> PostgreSQL jobs
Worker -> FileStorage
```

API 和 Worker 使用同一应用镜像、不同启动命令。Worker 初始并发为 1，避免 PDF/Excel 任务与 API 争抢内存。PostgreSQL、API 和 Worker 端口均不向公网开放。

## 3. 模块边界

正式后端按业务模块划分，而不是按 Controller/Service 全局分层：

- `identity`：用户、会话、角色和权限；
- `customers`：客户主数据、别名、地址、币种和模板绑定；
- `purchase-orders`：PO 当前状态、版本、取消和出货日期修改；
- `imports`：上传、文件去重、解析、校验和人工核对；
- `workflow`：模板、节点、小状态、分配和解锁；
- `progress`：状态更新、数量放行、关闭和更正；
- `comments`：客户 Comments 回传和轮次；
- `documents`：模板规则、PO 选择、生成批次和输出文件；
- `audit`：不可变操作日志和管理查询；
- `jobs`：任务领取、重试、租约和死信。

模块只能通过公开应用服务或领域事件协作，不能跨模块直接修改数据表。

## 4. 数据模型

核心表：

- `customers`
- `users`, `roles`, `user_roles`, `sessions`
- `purchase_orders`, `po_versions`, `source_files`
- `workflow_templates`, `workflow_nodes`, `status_definitions`
- `po_workflows`, `po_workflow_nodes`, `status_values`, `status_events`
- `comments`, `comment_import_batches`
- `document_templates`, `generation_batches`, `generation_purchase_orders`, `generated_files`
- `jobs`, `audit_events`

约束与策略：

- 使用 UUIDv7 主键和 `timestamptz`；
- PO 唯一约束为 `(customer_id, po_number)`；
- 文件 SHA-256 建立唯一索引，完全相同文件直接拒绝；
- 核心查询字段使用独立列，未启用的原始字段保存在 `JSONB`；
- PO 修改创建 `po_versions`，当前表只保存已确认版本的投影；
- 状态更新追加 `status_events` 并在同一事务更新 `status_values`；
- 取消、关闭和更正均使用状态与事件，不物理删除业务记录；
- 工作流模板发布后不可原地修改，PO 创建时冻结模板版本；
- 生成批次保存筛选快照、选中 PO、客户范围、数据截止时间和模板版本。

## 5. 数量与并发一致性

数量更新事务：

1. 通过幂等键检查重复请求；
2. `SELECT ... FOR UPDATE` 锁定当前状态值和直接上游放行值；
3. 计算当前累计量、本次增量和上游可用量；
4. 拒绝下游累计量超过直接上游放行量；
5. 写入不可变 `status_events`；
6. 更新 `status_values` 投影与节点状态；
7. 提交后创建轻量通知事件。

第一生产节点超过订单数量需要显式确认。后续节点可处理超产数量，但不能超过直接上游已放行数量。涉及多个必要数量字段时，放行量取最小累计值。

所有修改接口要求 `Idempotency-Key`。同一个用户和键重复请求返回第一次结果，不重复累加数量。

## 6. PO 导入与解析

处理流程：

`流式上传 -> SHA-256 去重 -> 安全存储 -> 解析任务 -> 客户检测 -> 字段提取 -> 中文规范化 -> 校验 -> 管理员核对 -> PO 激活`

客户解析器遵循：

```ts
interface PurchaseOrderParser {
  id: string;
  version: string;
  detect(file: StoredFile): Promise<DetectionResult>;
  extract(file: StoredFile): Promise<ExtractedField[]>;
  normalize(fields: ExtractedField[]): Promise<NormalizedPurchaseOrder>;
  validate(po: NormalizedPurchaseOrder): ValidationIssue[];
}
```

每个解析字段保存原文、规范化值、中文值、置信度、页码/单元格来源、解析器版本和人工修改记录。Wallis、Burton、Debenhams、Jaded London、Urban Outfitters 和 NEXT UK 使用独立版本化插件。

上传使用流式处理，不将文件转成 Base64。限制文件大小、扩展名、MIME、PDF 页数和压缩文件展开量；系统生成存储名，不直接使用客户文件名作为磁盘路径。

## 7. 文件生成

文件模板声明：

- 单 PO 或多 PO；
- 允许的 PO 状态；
- 客户、币种、目的地、日期等必须一致的分组键；
- 必填字段；
- 模板版本和输出格式；
- 当前是否开放。

生成流程：

`选择模板 -> 筛选/选择 PO -> 服务端兼容性校验 -> 补充缺失数据 -> 冻结快照 -> Worker 生成 -> 原子写入 -> 记录输出`

客户进度、发票、装箱单和清关发票禁止跨客户。内部进度允许跨客户，但客户代码和名称位于首列。源文件 ZIP 按客户建立顶层目录。

客户 Comments 使用导出批次 ID、客户 ID 和 PO ID 匹配。导入新 Comments 只新增轮次，不覆盖既有列和历史内容。

## 8. API 与实时更新

- API 前缀：`/api/v1`；
- JSON 使用统一成功结构和 RFC 9457 风格问题详情；
- 列表使用游标分页，禁止无界全表返回；
- OpenAPI 从共享契约生成；
- 写接口使用幂等键、乐观版本号或事务锁；
- 文件上传下载使用流，不经过 JSON；
- 轻量实时提醒使用 SSE，不引入 WebSocket 服务；
- 大型导出永远进入后台任务，不占用 HTTP 请求线程等待。

目标：常规列表与详情 API 在单机正常负载下 p95 小于 200ms，状态更新 p95 小于 300ms；文件上传完成后 1 秒内进入任务队列。

## 9. 身份、安全与审计

- 网页使用 HttpOnly、Secure、SameSite Cookie 会话；
- 密码使用 Argon2id；
- 小程序通过微信登录换取系统会话，不保存管理员密码；
- RBAC 权限精确到查看、导入、核对、状态更新、修改、取消、导出和系统配置；
- 服务端校验角色、PO 状态、节点归属和上游放行，客户端限制不作为安全边界；
- 管理员敏感操作要求原因，并写入 `audit_events`；
- 日志不输出密码、Cookie、Token、文件正文或完整客户地址；
- 下载通过鉴权 API 或短时签名 URL；
- 数据库和文件目录不对公网开放。

## 10. 错误处理与任务恢复

- API 错误使用稳定错误码，并返回可操作说明；
- 每个请求和后台任务携带 `request_id` / `job_id`；
- 任务使用 PostgreSQL `SKIP LOCKED`、租约、心跳和指数退避；
- 可重试错误最多自动重试 3 次；校验错误直接进入人工处理；
- Worker 崩溃后租约到期，任务可由新进程重新领取；
- 生成文件先写临时路径，校验成功后原子重命名；
- 批量导入中单文件失败不回滚其他文件；
- 未知客户和低置信度文件保留原文件并进入待核对状态。

## 11. 性能与资源策略

- Nginx 提供静态文件、HTTP/2、压缩和上传大小限制；
- API 数据库连接池初始不超过 10；
- Worker 并发初始为 1，可独立扩容；
- PO 列表、进度筛选和任务查询建立覆盖常用条件的组合索引；
- 只查询界面所需列，历史、图片和文件按需加载；
- 大文件使用流式上传、下载和 ZIP 输出；
- 管理网页采用路由和重型表格按需加载；
- 不在 API 进程中执行 OCR、PDF 解析或 Excel 生成；
- PostgreSQL 慢查询阈值和结构化日志用于持续优化。

## 12. 测试策略

- `packages/domain`：纯单元测试覆盖数量、解锁、版本和文档兼容规则；
- API：Fastify inject 测试认证、权限、校验和错误码；
- 数据库：真实 PostgreSQL 集成测试覆盖事务、锁、索引与迁移；
- 解析器：脱敏真实文件建立 golden fixtures，验证字段与置信度；
- 文档引擎：生成文件后重新读取并核对工作表、字段、公式和格式；
- 管理网页：组件测试与关键 Playwright 流程；
- 小程序：共享领域契约测试和关键页面自动化；
- 发布前：迁移演练、备份恢复、重启恢复和回滚验证；
- 性能基线：状态更新并发、进度筛选和大文件上传压力测试。

CI 必须通过格式、lint、类型检查、单元测试、集成测试、构建和迁移校验后才能合并。

## 13. GitHub 管理与发布

- `main` 始终保持可发布；
- 功能分支格式：`codex/<topic>`；
- 每个阶段使用小而可验证的提交；
- Pull Request 展示测试结果、迁移影响和部署说明；
- GitHub Actions 构建不可变应用镜像并推送 GHCR；
- 生产部署使用 GitHub Environment secrets，通过 SSH 拉取指定镜像摘要；
- 数据库迁移先执行兼容性检查，再部署应用；
- 每次部署记录提交 SHA、镜像摘要和迁移版本；
- 回滚使用上一镜像摘要，禁止在服务器直接编辑生产代码。

## 14. 服务器重置与部署

采用应用级重置方案：

1. 只读清点当前服务、Nginx 配置、应用目录、数据库和定时任务；
2. 保存清理清单和必要配置备份，不备份旧业务数据到新系统目录；
3. 停止并禁用旧 Spring Boot 服务；
4. 删除旧应用目录、旧 systemd 单元、旧 Nginx 站点和旧业务数据库；
5. 保留 Ubuntu、SSH、Swap、防火墙和系统网络配置；
6. 保持仅开放 `22/80/443`，禁止公网访问应用和数据库端口；
7. 安装 Docker Engine 与 Compose；
8. 创建 `/srv/po-flow/{releases,storage,backups}` 和 `/etc/po-flow`；
9. 部署 PostgreSQL、API、Worker 与管理员网页；
10. 验证健康检查、登录、重启恢复、备份和回滚。

正式清理前必须再次输出将被删除的服务和路径。清理命令不得使用模糊通配符或删除系统目录。

## 15. 第一阶段交付顺序

1. Monorepo、共享契约、CI 和本地开发环境；
2. 数据库基础、身份认证、客户主数据和审计；
3. PO 手工创建/导入骨架、文件存储、去重和版本；
4. 工作流、小状态、严格数量放行和角色任务；
5. 管理网页接入真实 API；
6. 文件生成中心和内部进度 Excel；
7. 客户解析器逐个接入；
8. Taro 小程序；
9. 服务器部署、备份、监控和回滚；
10. 发票、装箱单、清关发票等后续模板。

## 16. 明确不做

- 第一阶段不拆微服务；
- 不引入 Redis、Kafka、Elasticsearch 或 Kubernetes；
- 不在数据库保存文件二进制；
- 不允许直接修改或删除状态事件；
- 不在服务器手工维护未经 GitHub 记录的代码；
- 未获得真实模板前，不宣称客户解析器和业务单据已完成。
