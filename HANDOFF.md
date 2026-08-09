# 建意 PO 生产协同项目交接说明

更新日期：2026-08-10（UTC+8）

本文是新电脑、新维护人员、新 Codex 会话或后续开发人员接手项目的首要入口。

开始工作前依次阅读：

1. HANDOFF.md
2. AGENTS.md
3. README.md
4. docs/operations/production-readiness.md
5. docs/po-status-update-2026-08-06.md
6. docs/integration-hardening-roadmap.md

## 1. 状态口径

始终区分以下状态：

- **代码与 CI 已验证**：代码已经进入 GitHub，并通过自动测试和镜像验证。
- **本地已验证**：在指定 Mac/Docker 环境按记录运行过。
- **已部署验证**：有服务器发布、实际运行提交、数据库迁移和健康检查证据。
- **待外部条件**：依赖域名、AppID、微信权限、模板、密钥或生产账号。

不要把 CI 成功写成已部署，也不要仅根据 GitHub `main` 推断线上功能。

## 2. 当前基线

| 项目 | 当前值 | 说明 |
| --- | --- | --- |
| GitHub | `https://github.com/Ethan-Lee-Meta/po-production-collaboration` | 私有主仓库 |
| 默认分支 | `main` | 新工作必须从最新 `main` 建独立分支 |
| 当前 main 基线 | `edd49e451368be52a0ee8f0d50d7347034817bd4` | PR #43 合并提交 |
| 当前候选分支 | `codex/production-strong-gates` | 生产级强门禁，候选 PR #44 |
| 最近 main CI | PR #43 合并后通过 | 工作区、PostgreSQL/API、生产镜像和容器路由通过 |
| 线上部署状态 | 当前 main 没有最新生产服务器部署证据 | 不得把 CI 成功视为线上状态 |
| 最后一次有部署证据的提交 | `f5f23f4adcc445231c164aa69ef9bc1229c65b20` | 2026-08-04 部署记录 |
| 最后一次有部署证据的 Release | `/srv/po-flow/releases/f5f23f4adcc4` | 服务器发布目录 |
| 最后一次有部署证据的镜像 | `po-flow:f5f23f4adcc4` | API 与 Worker 镜像 |
| 最后一次有记录的生产备份 | `/srv/po-flow/backups/20260804T065749Z` | 数据库与存储校验记录 |
| Mac 项目目录 | `/Users/lee/Documents/New project/po-production-collaboration` | 当前本地工作目录 |

PR #43 已把综合安全加固合并进 main。当前开发工作位于 `codex/production-strong-gates`：增加迁移 `0020_production_operations`、环境身份、不可变迁移策略、显式参考同步、维护排空、备份 manifest/门禁报告/恢复凭证、`age` 加密可携导出、空环境导入、兼容回滚和管理员脱敏状态页。候选 PR #44 已创建；其实时 CI 状态以 GitHub 为准，尚未合并 main、未部署生产。

当前 `main` 包含最后一次生产部署之后的大量数据库和应用变更，包括分页、权限、工厂字段和款式图片迁移。因此不得跳过备份、迁移演练和版本核验直接部署。当前生产门禁见 docs/operations/production-readiness.md。

确认本地代码：

```bash
git fetch origin --prune
git switch main
git pull --ff-only origin main
git rev-parse HEAD
```

预期基线至少包含：

```bash
git merge-base --is-ancestor \
  edd49e451368be52a0ee8f0d50d7347034817bd4 \
  HEAD && echo "已包含当前交接基线"
```

## 3. 技术架构

- Node.js 22；
- TypeScript；
- pnpm 11.18.0 monorepo；
- PostgreSQL 17；
- Fastify API；
- 独立 Worker；
- 原生微信小程序；
- Docker、Docker Compose、Nginx；
- GitHub Actions。

| 目录 | 用途 |
| --- | --- |
| `apps/api` | Fastify API、认证、迁移和管理 CLI |
| `apps/web` | 网页客户端 |
| `apps/worker` | PostgreSQL 租约队列和后台任务 |
| `apps/miniapp` | 原生微信小程序 |
| `packages/contracts` | 跨端 Zod 合同和共享权限规则 |
| `packages/domain` | PO、生产流程和文件业务规则 |
| `packages/database` | schema、迁移、种子和 repositories |
| `packages/po-parsers` | 客户专用解析器 |
| `packages/document-engine` | Excel、业务文件和原始 PO ZIP |
| `packages/file-storage` | 文件限额、签名、哈希、原子落盘和清理 |
| `packages/file-security` | OOXML 结构限制、活跃内容拒绝和 ClamAV 扫描 |
| `infra/scripts` | 部署、备份、监控和恢复演练 |
| `infra/systemd` | 定时任务 service/timer |

## 4. 关键业务规则

以下规则已经被自动测试锁定，后续修改必须明确评估：

- V3 当前为 13 个顺序节点、8 类责任人和 58 个状态字段。
- 管理员始终保留特殊工序决定权，同时可以指定其他负责人。
- 选择任一特殊工序需要时，启用前段、埋夹 02、后段完整三段链路。
- 生产岗位只能更新本人被分配、已经放行且 PO 仍有效的节点。
- 管理员、营业和只读账号拥有全局进度读取范围；只读不能写入。
- 前整按 K 批号奇偶分配。
- 下游放行数量不能超过直接上游放行数量。
- 最终交货数量达到订单数量后 PO 自动进入 `completed`；部分交货仍保持 `active`。
- 正式 PO 只能取消；只有明确标记的测试 PO 可以由管理员永久删除。
- 工厂名称与数量必须使用独立字段，不再塞入备注。
- 网页和小程序共用相同 API、数据库、权限和审计记录。
- 客户资料包含账单主体、收货方和通知方；每个客户/角色最多一条启用默认资料，所有更新要求原因并采用乐观版本校验。
- PO 导入只提出带来源证据的客户资料候选，不自动修改正式资料；客户资料禁止吸收供应商银行字段。
- 文件生成排队时冻结所选客户角色资料及版本，之后的资料更新只影响未来文件。

## 5. 已完成功能

### 网页

- 登录、RBAC 和只读范围说明；
- 生产总览、PO 管理、完整进度、PO 导入、文件中心和后台管理；
- 多文件 PDF/XLSX 上传、客户识别、可编辑预览和异常复核；
- PO 创建、修改、取消、版本和货期管理；
- 13 个节点和 58 个字段的完整进度；
- 任务、PO、导入和生成记录全量游标读取；
- 服务器聚合总览；
- 按服务器筛选条件生成完整进度表；
- 文件中心“选择本页 / 选择全部筛选结果 / 清空选择”；
- 中英文词库、测试 PO、特殊工序授权和主体资料后台入口；
- 完整客户资料工作台：基础资料、账单、收货/通知、贸易设置、待审核候选和修改历史。

### 小程序

- 本地账号登录和开发角色预览；
- 我的任务、全部任务范围、PO 查询和完整进度；
- 文本、数字、确认、日期、日期时间等通用字段编辑；
- 13 个节点筛选和三段特殊工序筛选；
- 继续加载及“已加载 / 总数”；
- Bearer Token 会话。

正式登录代码路径已具备；真实微信凭据、合法域名、绑定运营流程和真机验收仍是外部上线门禁。

### 文件与导出

- 内部进度表、客户进度表；
- Comments 多轮导出和幂等回导；
- 商业发票、装箱单、清关发票、毛料计算表；
- 原始 PO 去重 ZIP 和 `manifest.xlsx`；
- 内部表 5 个工厂名字段；
- 客户表英文 `Factory Summary`；
- 按工厂名关键词筛选和导出。

### 款式图片后端

- JPG、PNG、WebP 内容签名校验；
- 单张最大 8 MB；
- SHA-256 内容寻址和物理文件去重；
- 不可变图片版本、历史和审计；
- multipart 上传/替换 API；
- 受控历史和图片内容读取；
- 上传前任务、权限、PO 状态和字段版本预检；
- 事务内并发二次校验；
- 被拒绝请求不会增加持久图片文件。

网页、小程序缩略图和上传界面尚未接入。

## 6. 本地环境

历史 Windows/WSL 验证记录仍保留；当前推荐在 macOS 使用 Docker Desktop、Node.js 22 和 pnpm 11.18.0。

当前一键启动约定：

| 服务 | 地址 |
| --- | --- |
| PostgreSQL | `127.0.0.1:5432` |
| API | `127.0.0.1:8080` |
| 网页 | `127.0.0.1:4173` |

`ROLE_PREVIEW_ENABLED=true` 只能用于本机开发。生产配置会强制关闭开发角色预览。

## 7. 本地启动与验证

```bash
cd <local-repository>
git fetch origin --prune
git status --short --branch
corepack pnpm local:up
```

`local:up` 会完成依赖、PostgreSQL、迁移、参考数据、本地管理员、API、Worker 和网页代理的完整启动，并等待 API 与 Worker 心跳都健康。首次生成的管理员密码会显示一次，并保存到 Git 忽略的 `.data/local/admin-password`。Mac 需要先启动 Docker Desktop。本地文件使用结构检查；生产必须使用 ClamAV，扫描器不可用时失败关闭。

Mac Finder 中选中文件或文件夹后按 `Option + Command + C` 复制完整路径；按 `Command + Shift + G` 可粘贴路径前往。路径含空格或中文时在终端中使用双引号。客户资料的管理员流程和文件快照规则见 `docs/operations/customer-master-data.md`。

按 `Ctrl+C` 停止本地应用进程，但保留 PostgreSQL。需要停止 PostgreSQL 时运行：

```bash
corepack pnpm local:down
```

`local:down` 不删除命名数据卷。只有明确需要重置测试数据时才应另行执行带 `--volumes` 的 Docker Compose 操作。

如需手工分步调试，可使用：

```bash
docker compose -f infra/docker/compose.dev.yml up -d --wait
pnpm --filter @po-flow/api reference-data:sync
ADMIN_PASSWORD='replace-with-a-strong-password' \
  pnpm --filter @po-flow/api admin:create
pnpm --filter @po-flow/api dev
pnpm --filter @po-flow/worker dev
```

完整质量门禁：

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow \
  pnpm check
```

CI 还会额外执行：

- 运维 Shell 和 PowerShell 语法；
- 小程序正式发布安全门；
- 干净生产镜像构建；
- 镜像提交号和网页资源检查；
- API、Worker、PostgreSQL 和路由冒烟测试。
- 隔离 PostgreSQL 的 Playwright 登录、客户编辑和恶意上传回归测试；
- TLS Nginx 安全响应头、ClamAV 就绪和 Worker 数据库心跳冒烟。

## 8. 小程序

工程目录：

```text
apps/miniapp
```

本地配置和打开微信开发者工具：

```powershell
cd E:\Jianyi\po-flow-local\apps\miniapp
powershell -ExecutionPolicy Bypass `
  -File .\scripts\open-local-devtools.ps1 `
  -AppId "<本机测试 AppID>" `
  -ApiBaseUrl "http://127.0.0.1:8080/api/v1"
```

正式配置必须满足：

- 正式 `wx...` AppID；
- HTTPS 已备案域名；
- 开启微信合法域名校验；
- 关闭测试角色切换；
- AppID、域名和密钥只写入 Git 忽略的本机配置。

正式 wx.login → 服务端身份交换代码已具备；真实 AppID/AppSecret、微信用户绑定与管理员人员分配运营流程、合法域名和真机正式验收仍是外部上线门禁。

## 9. 生产部署边界

生产持久数据：

```text
/srv/po-flow/postgres
/srv/po-flow/storage
/srv/po-flow/backups
```

生产 root-only 配置：

```text
/etc/po-flow/api.env
/etc/po-flow/compose.env
/etc/po-flow/operations.env
/etc/po-flow/rclone.conf
```

部署当前 `main` 前必须：

1. 确认目标完整提交号。
2. 生成数据库和整个存储目录备份并校验 SHA-256。
3. 在副本环境执行全部数据库迁移。
4. 验证旧数据、旧工作流快照、工厂字段和图片迁移兼容性。
5. 构建带目标提交号的生产镜像。
6. 部署后核对 `release.json`、镜像 revision、API ready、Worker 和网页资源。
7. 验证关键业务流程和文件下载。
8. 记录回滚目标并执行一次恢复演练。

当前请求未授权生产部署，不要修改 `http://47.120.61.170/`。

## 10. 开发与 PR 规则

- 每个独立问题使用新的 `codex/...` 分支。
- 默认创建 Draft PR。
- 改动必须有针对性测试。
- `pnpm check`、生产镜像和容器冒烟全部通过后才可转为 Ready。
- 合并使用 squash，并提供预期 head SHA，防止分支漂移。
- 合并后确认 `main` 指针和 post-merge CI。
- 不在正式分支保留一次性补丁工作流。
- 不把真实客户文件、生产配置、密钥、AppID 或备份提交 Git。

阶段 3 的旧草稿 PR #11 已关闭，其功能已由 PR #12–#21 独立合并。后续不得再次尝试合并该旧分支。

## 11. 当前未完成项

优先级由高到低：

1. 网页款式图片上传、缩略图、替换和历史查看。
2. 小程序图片选择、上传、预览和历史查看。
3. 图片接入内部进度导出，并评估客户表可见性。
4. 原始 PDF/XLSX 内嵌图片提取与 `import` 来源关联。
5. PO 操作记录、版本历史和关联文件页签。
6. 微信正式登录、用户绑定和人员分配。
7. 小程序真机全流程 E2E。
8. 网页显式加载更多交互和大数据量验收数据集。
9. 主页面进一步模块化、Biome CSS specificity 等警告清理。
10. 当前 `main` 的生产备份、迁移 `0017` 演练、ClamAV 首次病毒库同步、部署和回滚验收。
11. 仓库管理员人工确认 `main` 分支保护、必需状态检查和禁止直接推送；当前 GitHub 计划也限制通过 API 为私有仓库创建该保护；详见 docs/operations/production-readiness.md。

详细状态见 `docs/po-status-update-2026-08-06.md` 和 `docs/integration-hardening-roadmap.md`。
