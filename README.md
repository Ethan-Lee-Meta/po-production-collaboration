# 建意 PO 生产协同

面向服装外贸生产团队的 PO 导入、生产进度协作、文件生成和追溯平台。

## 当前代码状态

正式主线基线：

```text
main@edd49e451368be52a0ee8f0d50d7347034817bd4
```

PR #43 已合并到该基线，合并后 CI 已通过全工作区检查、真实 PostgreSQL/API 集成测试、正式小程序发布包、生产 Docker 镜像构建、镜像资源检查和容器路由冒烟测试。当前候选分支为 `codex/production-strong-gates`，在 main 之上增加生产身份、迁移、维护、备份、恢复和回滚强门禁；候选 PR #44 已创建，尚未合并 main，也没有部署生产。PR 的实时 CI 状态以 GitHub 检查结果为准。

**代码与 CI 已验证不等于已经部署。** 当前 main 没有对应的最新生产服务器部署证据，也不得据此推断线上状态。

## 已实现能力

### PO 与导入

- 客户主数据隔离 Wallis、Burton、Debenhams、NEXT UK、Jaded London、Urban Outfitters、Boohoo 等客户数据。
- 流式接收 PDF/XLSX，按 SHA-256 拦截完全重复文件。
- 多文件识别、客户格式判断、可编辑导入预览和异常复核。
- 同合同号的新文件可生成新 PO 版本，并保留批号和生产进度。
- 支持 Boohoo 集团、Jaded London、Urban Outfitters、NEXT 及 Wallis/Burton/Debenhams 相关格式解析。
- 中文颜色与款式使用可维护词库自动匹配；未命中项进入待补充列表。

### 生产流程

- V3 固化 13 个顺序节点、8 类责任人和 58 个状态字段。
- 网页和小程序共用同一套 API、权限、PostgreSQL 数据库和审计记录。
- 下游数量受直接上游放行数量限制，支持部分完成、累计更新、手动完成和超量确认。
- 前整按 K 批号奇偶分配。
- 特殊工序包含前段、埋夹 02 和后段；选择任一需要时启用完整三段链路。
- 管理员始终保留特殊工序决定权，同时可以指定负责人。
- 工厂名称与数量字段已经拆分，支持织片、缝挑和洗水工厂名录入、查询和导出。

### 列表、总览与权限

- PO、任务、导入记录和文件生成记录均使用稳定游标分页并返回精确总数。
- 网页自动读取全部匹配页，避免固定条数造成静默截断。
- 小程序支持继续加载并显示“已加载 X / 共 Y”。
- 生产总览由数据库一次聚合，不依赖浏览器已加载记录。
- 管理员、营业和只读账号可以查看全部授权进度；生产岗位默认只看本人任务。
- 节点详情返回真实 `canEdit` 和无权限、未分配、未放行、PO 已结束等禁止原因。
- 只读账号可以查看 PO 和进度，但不能执行写入、文件生成或后台管理操作。

### 文件与导出

- 内部完整进度表和客户进度表 XLSX。
- 完整进度导出由后端按当前筛选条件查询全部匹配 PO，不依赖浏览器缓存。
- 文件中心明确区分“选择本页”和“选择全部筛选结果”。
- 客户进度表支持 Comments 轮次导出、版本校验、幂等回导和完全重复文件拦截。
- 客户进度表包含英文 `Factory Summary`；内部进度表包含 5 个独立工厂字段。
- 商业发票、装箱单、清关发票和毛料计算表。
- 原始 PO 去重 ZIP 和可追溯 `manifest.xlsx`。

### 款式图片后端

- JPG、PNG、WebP 内容签名校验，单张最大 8 MB。
- SHA-256 内容寻址和相同字节物理去重。
- 不可变版本历史、上传/替换状态事件和审计事件。
- 独立 multipart 上传接口和受控图片内容读取接口。
- 上传前检查任务归属、PO 状态和字段版本，拒绝请求不会写入持久图片文件。

网页和小程序的图片选择、上传、缩略图与历史查看界面尚未接入；原始 PO 内嵌图片自动提取也尚未实现。

### 后台管理与运维

- 管理员专属后台管理入口。
- 中英文词库、测试 PO 管理、特殊工序授权和主体资料管理。
- 客户资料工作台维护基础资料、账单主体、收货方、通知方、默认项、待审核导入候选和修改历史；所有修改均带版本校验与原因。
- PO 导入只生成带来源证据的客户资料候选，不自动覆盖主数据；供应商银行字段不会进入客户资料。
- 只有明确标记的测试 PO 可以永久删除；正式 PO 只能取消。
- 独立 Worker 使用 PostgreSQL 租约队列处理后台任务。
- 生产镜像包含完整提交号和 `release.json`。
- CI 验证主网页、翻译页面、静态资源 404、API、Worker、PostgreSQL 和容器路由。
- 提供备份、部署、监控和恢复演练脚本。
- 生产 API/Worker 只允许在数据库、存储身份和迁移链一致时启动；普通启动不会迁移数据库或同步参考资料。
- 部署前强制进入只读维护、等待 API/Worker/数据库排空、创建新备份、完成隔离恢复并验证七天内凭证；不兼容版本不会自动回滚。
- 手工可携备份使用离线 `age` 公钥加密，只能导入完全空白的隔离数据库和存储目标；会话、限流、队列、Worker 心跳和幂等运行态不会迁移。
- 管理员网页只显示脱敏的备份/恢复门禁摘要，不提供服务器路径、密钥、dump 或下载入口。

### 安全与可靠性

- 普通登录会话 8 小时；用户可选择“记住此设备”获得 30 天 HttpOnly Cookie，退出、改密、停用或撤销会话后立即失效。
- PostgreSQL 持久化登录限流同时约束 IP、用户名及其组合；失败响应不暴露账号是否存在。
- 新建或重置账号首次登录必须改密，管理员可停用/启用账号、重置密码和撤销会话，并保护最后一个有效管理员。
- XLSX 在 ExcelJS 读取前执行 ZIP 规模、压缩比和活跃内容检查；生产上传还必须通过 ClamAV，扫描异常时失败关闭。
- Worker 使用执行令牌和租约 fencing，失去租约的旧进程不能提交业务结果或遗留正式文件；独立心跳暴露卡死、积压和死信。
- 已失效会话保留 30 天、completed 任务保留 90 天；dead-letter、审计和正式业务记录不自动删除。
- CI 执行依赖漏洞门禁、隔离 PostgreSQL 浏览器 E2E、生产镜像、TLS Nginx 响应头、ClamAV 和 Worker 心跳冒烟。

## 本地运行

建议使用 Node.js 22 和 pnpm 11.18.0。

```bash
corepack pnpm local:up
```

该命令会检查 Docker、启动 PostgreSQL、验证环境身份和迁移状态、构建网页，同时运行 API、Worker 和本地网页代理；只有 API readiness 与 Worker 数据库心跳都通过后才显示就绪。仅当数据库与存储都真正为空时，它才执行首次初始化、显式参考数据同步并创建管理员。已有旧数据但尚无环境身份时，先完成备份，再运行 `pnpm local:migrate` 和带操作人/原因的 `pnpm local:adopt --operator ... --reason ...`。普通重启不会迁移数据库、重置管理员或同步参考资料。

首次运行生成的强管理员密码只显示一次；后续可在 Git 忽略的 `.data/local/admin-password` 查看。也可在首次初始化前设置 `ADMIN_PASSWORD`、`ADMIN_USERNAME` 和 `ADMIN_DISPLAY_NAME`。

本地上传显式使用结构安全检查，不要求安装 ClamAV；这适合受控开发文件，不等同于生产病毒扫描。生产配置强制使用 ClamAV，扫描器不可用时上传失败。

按 `Ctrl+C` 停止 API、Worker 和网页进程；PostgreSQL 与数据卷会保留。需要停止 PostgreSQL 时运行：

```bash
corepack pnpm local:down
```

`local:down` 不会删除命名数据卷。Mac 需要先启动 Docker Desktop；ARM Mac 的本地镜像不能替代 GitHub CI 的 Linux X64 生产镜像验证。

Mac Finder 中选中文件或文件夹后按 `Option + Command + C` 可复制完整路径；也可以将项目直接拖入终端。含中文或空格的路径在命令中应放入双引号。

API 默认地址：

```text
http://127.0.0.1:8080
```

健康检查：

```text
/api/v1/health/ready
```

高级调试时可单独构建网页：

```bash
pnpm --filter @po-flow/web build
python3 -m http.server 4173 --directory apps/web/dist
```

原生微信小程序位于 `apps/miniapp`。本地开发、角色预览和正式发布安全配置见 `apps/miniapp/README.md`。

## 完整验证

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow \
  pnpm check
pnpm migration:check
pnpm test:operations
```

隔离浏览器流程使用单独的 `E2E_DATABASE_URL`，数据库名必须包含独立的 `e2e` 段。CI 还会构建生产镜像并在两个一次性 PostgreSQL 之间执行真实备份恢复往返，证明持久数据/日志/文件保留且会话和队列运行态清除。

## 主要未完成项

- 网页显式加载更多交互。
- 网页和小程序款式图片界面及导出图片。
- 原始 PO 内嵌图片提取与关联。
- PO 操作记录、版本历史和关联文件页签。
- 正式微信凭据、合法域名、身份绑定运营流程和真机验收。
- 小程序端到端真机联动测试。
- 当前 `main` 的生产备份、迁移演练和部署验收。

## 文档入口

- docs/operations/production-readiness.md：当前生产门禁、外部依赖和未完成事项。
- docs/operations/customer-master-data.md：客户资料、候选审核、文件快照和 Mac 本地操作说明。
- docs/operations/backup-monitoring-and-restore.md：备份、恢复演练、加密导出和空环境导入。
- docs/operations/2026-08-10-production-strong-gates-local-verification.md：本次 Mac 升级与恢复证据。

- `HANDOFF.md`：接手项目、环境、运维和安全边界。
- docs/po-status-update-2026-08-06.md：历史整体审查快照，不代表当前部署状态。
- `docs/integration-hardening-roadmap.md`：后续开发路线。
- `docs/plans/`：设计与实施文档。
- `docs/operations/`：部署、备份和恢复说明。
