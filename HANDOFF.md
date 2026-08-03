# 织序项目交接说明

更新日期：2026-08-03

本文是新电脑、新维护人员或新 Codex 账号接手本项目的入口。先阅读本文和根目录 `AGENTS.md`，再执行任何修改或部署。

## 1. 当前基线

| 项目 | 当前值 |
| --- | --- |
| GitHub | `https://github.com/Ethan-Lee-Meta/po-production-collaboration` |
| 工作分支 | `codex/global-po-import` |
| Draft PR | `https://github.com/Ethan-Lee-Meta/po-production-collaboration/pull/2` |
| 线上地址 | `http://47.120.61.170/` |
| 服务器 | `root@47.120.61.170` |
| 线上应用代码 | `581b517d6313a054202fa2460e0f6391df778136` |
| 线上 Release | `/srv/po-flow/releases/581b517d6313` |
| 线上镜像 | `po-flow:581b517d6313` |
| 最近部署前备份 | `/srv/po-flow/backups/20260803T074406Z` |
| 完整质量门禁 | `pnpm check`（format、lint、typecheck、tests、build） |

工作分支可能比线上应用代码多交接和部署记录等 Markdown 文档。先检查提交差异，不要把仅包含文档的提交误判为线上漏发程序代码。

## 2. 已完成功能

- 正式网页：登录、总览、PO 管理、完整进度、导入复核和文件中心。
- 原生微信小程序工程：同一工程服务全部角色，账号决定任务和字段权限。
- 客户隔离：Wallis、Burton、Debenhams、Jaded London、Urban Outfitters 和 NEXT UK 等客户使用独立客户主数据。
- PO 导入：各主页面全局入口、PDF/XLSX 批量选择与拖放、自动客户识别、可编辑表格预览、单个或批量直接入库并默认激活生产；中文款式、颜色、订单日期和出厂日期不是导入前置条件。
- PO 生命周期：K 批号、版本、修改、取消、出货日期修改和审计日志。
- V3 工作流：12 个顺序节点、8 位责任人、53 个小状态、严格上游放行、部分数量、超量确认、手动完成、单双号前整分配和特殊工序分支。
- 进度文件：内部完整进度 XLSX、单客户进度 XLSX、全部小状态、Comments 分轮导出与幂等回导；客户表格按内容适配列宽、居中、加边框并冻结 `F2`。
- 业务文件：商业发票、装箱单、清关发票、毛料计算表的资料预检、版本冻结、异步生成和下载。
- 原始 PO 归档：按客户分目录、物理源文件去重、ZIP 流式生成和 `manifest.xlsx` 追溯。

最新部署证据见 `docs/operations/2026-08-03-po-import-progress-ui-deployment-verification.md`。

## 3. 技术架构

- Node.js 22、TypeScript、pnpm 11.18 monorepo。
- `apps/api`：Fastify API、Cookie/Bearer 会话、RBAC、迁移和管理 CLI。
- `apps/web`：轻量网页客户端，生产构建由 Nginx 提供。
- `apps/worker`：PostgreSQL 租约队列，处理解析和文件生成。
- `apps/miniapp`：无需 npm 构建的原生微信小程序。
- `packages/contracts`：跨端 Zod 合同。
- `packages/domain`：PO、工作流和业务文件规则。
- `packages/database`：Drizzle schema、10 个迁移、种子和 repositories。
- `packages/po-parsers`：客户专用 PDF/XLSX 解析器。
- `packages/document-engine`：进度及业务工作簿、原始 PO ZIP。
- `packages/file-storage`：限额流式存储、SHA-256、原子落盘和清理。
- 线上运行：Nginx + Docker Compose + PostgreSQL 17 + API + Worker。
- 持久数据：`/srv/po-flow/postgres`、`/srv/po-flow/storage`。
- root-only 配置：`/etc/po-flow/api.env`、`/etc/po-flow/compose.env`。

## 4. 新电脑准备

### GitHub 权限

1. 仓库所有者在 GitHub 为新维护人员添加 collaborator 权限。
2. 新电脑安装 Git 和 GitHub CLI，执行 `gh auth login`。
3. 克隆并切换当前分支：

```bash
git clone https://github.com/Ethan-Lee-Meta/po-production-collaboration.git
cd po-production-collaboration
git switch codex/global-po-import
git status
```

不要从旧电脑复制包含未提交内容的整个工作目录，也不要把 `.data`、客户 PO、环境文件或密钥提交到 Git。

### 开发环境

需要安装：

- Node.js 22 或更新的兼容版本；
- Corepack 与 pnpm 11.18.0；
- Docker Desktop；
- 微信开发者工具，仅在继续小程序时需要。

初始化并验证：

```bash
corepack enable
corepack prepare pnpm@11.18.0 --activate
pnpm install --frozen-lockfile
docker compose -f infra/docker/compose.dev.yml up -d --wait
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

全部检查通过后才开始改代码。不要因为本机没有 PostgreSQL 而跳过数据库/API 集成测试。

### 客户样本

真实 PO 和 `订单生产进度表V3.xlsx` 没有进入 Git。旧电脑上的原始资料位于 `/Users/lee/Documents/文档`。通过加密磁盘、企业网盘或其他受控渠道单独传递，并在新电脑设置仅本人可读权限。

不得把未脱敏客户文件、生成结果或生产数据库 dump 提交到 GitHub，也不要直接粘贴到 Codex 对话中。

## 5. 服务器 SSH 交接

不要共享或提交旧电脑的 SSH 私钥。每位维护人员应创建自己的密钥：

```bash
ssh-keygen -t ed25519 -f ~/.ssh/po_flow_deploy_ed25519 -C 'po-flow-new-maintainer'
cat ~/.ssh/po_flow_deploy_ed25519.pub
```

由现有服务器管理员把新公钥追加到 `/root/.ssh/authorized_keys`，或通过阿里云控制台完成密钥绑定。随后验证：

```bash
ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  'curl --fail http://127.0.0.1:8080/api/v1/health/ready'
```

交接完成并确认新密钥可用后，再移除不再使用的旧公钥。不要在同一步骤中先删除旧密钥，以免锁死服务器访问。

## 6. 账号与敏感信息

- 网页管理员用户名为 `admin`。
- 管理员密码、GitHub 凭据、SSH 私钥、阿里云控制台凭据和未来的微信 AppSecret 不写入本文或 Git。
- 管理员密码应通过密码管理器或其他端到端加密渠道单独交接，并在接手后立即轮换。
- 服务器只保存 Argon2 密码哈希，无法读取原密码。重置时使用管理 CLI，不直接改数据库：

```bash
printf '%s\n' '<new-strong-password>' | ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  'export APP_IMAGE=$(docker inspect po-flow-api-1 --format "{{.Config.Image}}"); \
   docker compose --env-file /etc/po-flow/compose.env \
   -f /srv/po-flow/current/infra/docker/compose.prod.yml run --rm -T \
   -e ADMIN_USERNAME=admin api node dist/cli/create-admin.js'
```

八个现有账号为：`admin`、`liu-liang`、`xue-wangge`、`peng-jiawei`、`ke-xiaojun`、`hong`、`tang-debing`、`lisa`。不要给所有账号设置相同密码。

## 7. 日常开发与 Git 规则

1. 开始前执行 `git status`、`git pull --ff-only`，确认没有他人的未提交修改。
2. 新工作默认从当前分支创建 `codex/<topic>` 分支；不要直接覆盖 `main`。
3. 先理解现有 contracts、domain 和 repository，再改 API 或界面，避免把同一业务规则复制到多端。
4. 数据库变更必须新增前向迁移；不要修改已经部署的迁移文件。
5. 客户、PO、生成批次和文件路径必须保持显式客户隔离。
6. 任何导入、状态更正、取消和文件生成都要保留版本与审计。
7. 提交前运行完整 `pnpm check`，推送后等待 push CI 和 PR CI 均成功。
8. 不回滚或覆盖不了解的用户修改，不执行 `git reset --hard` 等破坏性命令。

## 8. 发布流程

发布前必须完成：代码审查、完整质量门禁、GitHub CI、生产备份。

```bash
ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  '/srv/po-flow/current/infra/scripts/backup.sh'
```

确认新备份目录中的 `SHA256SUMS` 通过，再把 Git 提交作为新的不可变 release 上传，构建 `po-flow:<12-char-sha>` 镜像，并执行：

```bash
RELEASE=$(git rev-parse --short=12 HEAD)
git archive --format=tar HEAD | \
  ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  "install -d -m 0750 /srv/po-flow/releases/$RELEASE && \
   tar -xf - -C /srv/po-flow/releases/$RELEASE"

ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  "docker build \
   -f /srv/po-flow/releases/$RELEASE/infra/docker/Dockerfile \
   -t po-flow:$RELEASE \
   /srv/po-flow/releases/$RELEASE"

ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  "/srv/po-flow/releases/$RELEASE/infra/scripts/deploy.sh \
   /srv/po-flow/releases/$RELEASE po-flow:$RELEASE"
```

服务器无法拉取 Docker Hub 时，在新电脑改用固定的 `linux/amd64` 构建并传输镜像：

```bash
docker buildx build --platform linux/amd64 --load \
  -f infra/docker/Dockerfile -t po-flow:$RELEASE .
docker save po-flow:$RELEASE | \
  ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 'docker load'
```

不要在普通发布时传 `ADMIN_PASSWORD`，否则会改管理员密码。不要临时改 Dockerfile 的固定基础镜像摘要。部署脚本的底层调用形式是：

```bash
/srv/po-flow/releases/<12-char-sha>/infra/scripts/deploy.sh \
  /srv/po-flow/releases/<12-char-sha> \
  po-flow:<12-char-sha>
```

发布后验证：

```bash
curl --fail http://47.120.61.170/api/v1/health/ready
ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  'readlink -f /srv/po-flow/current; \
   docker ps --format "{{.Names}} {{.Image}} {{.Status}}"; \
   ss -lntp'
```

API 必须只监听 `127.0.0.1:8080`，PostgreSQL 不得映射宿主端口。每次发布都在 `docs/operations` 新增验证记录。

## 9. 当前外部限制与下一步

以下不是可以假装完成的代码项，必须取得相应账号、文件或资质：

1. 配置已备案域名、HTTPS、生产安全 Cookie 和微信 request 合法域名。在此之前当前 HTTP/IP 只能作为内部验收环境，不应导入真实客户文件。
2. 配置加密异地备份、自动备份监控和实际恢复演练；当前备份只保存在服务器本机并保留 14 天。
3. 取得公司现行商业发票、装箱单、清关发票和毛料计算表，替换系统标准模板并用脱敏案例验收。
4. 取得正式微信小程序 AppID、开发者权限和已备案 HTTPS 域名，完成开发者工具真机、体验版和审核发布。
5. 如需要自动中文翻译，选择供应商并增加人工确认、费用限额、失败回退和敏感数据条款；当前由导入复核人员确认中文。
6. 正式上线前增加日志告警、磁盘/备份监控、依赖与应用安全审计。

## 10. 关键文档阅读顺序

1. `AGENTS.md`
2. `README.md`
3. `docs/plans/2026-08-01-production-architecture-design.md`
4. `docs/plans/2026-08-01-workflow-v3-role-client-design.md`
5. `docs/plans/2026-08-02-po-import-and-progress-workbooks-design.md`
6. `docs/plans/2026-08-02-business-documents-and-source-archive-design.md`
7. `docs/operations/deployment.md`
8. `docs/operations/2026-08-02-global-po-import-deployment-verification.md`
9. `docs/operations/2026-08-03-batch-po-import-deployment-verification.md`
10. `docs/operations/2026-08-03-po-import-progress-ui-deployment-verification.md`
11. `apps/miniapp/README.md`

早期 operations 文档记录的是当时状态，可能写着某功能“尚未完成”。判断当前能力时以 README、本文和最新部署验证为准。

## 11. 新 Codex 启动提示词

把下面内容连同仓库工作目录提供给新 Codex：

```text
请接手“织序 PO 生产协同”项目。先不要改代码。

1. 阅读根目录 AGENTS.md、HANDOFF.md、README.md。
2. 阅读 HANDOFF.md 第 10 节列出的架构、业务和部署文档。
3. 检查 git status、当前分支、HEAD、远端和 Draft PR #2，不得覆盖未提交修改。
4. 确认当前线上程序 release 是 /srv/po-flow/releases/581b517d6313；工作分支可能有更新的纯文档提交，先检查差异再判断是否需要发布。
5. 使用 TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check 建立可复现基线。
6. 汇报你确认的已完成能力、外部阻塞和下一步建议，得到具体任务后再实施。

架构是 Node.js 22 + TypeScript + pnpm monorepo，包含 Fastify API、轻量网页、PostgreSQL Worker、原生微信小程序、客户 PO 解析器和版本化文档引擎。所有改动必须保持客户隔离、PO/状态版本、严格工作流放行、审计、异步生成和低资源部署约束。

不要读取或提交生产密码、SSH 私钥、/etc/po-flow 环境文件、客户原始 PO、数据库 dump 或未脱敏样本。需要服务器或第三方账号权限时明确说明需要用户在本机完成的授权，不要绕过安全边界。
```

## 12. 交接验收清单

- 新维护人员能访问 GitHub 仓库和 Draft PR。
- 新电脑完整 `pnpm check` 通过。
- 新个人 SSH 密钥能登录服务器，旧私钥未被复制或提交。
- 新维护人员能读取线上健康检查、容器状态和当前 release。
- 管理员密码通过安全渠道交接并完成轮换登录测试。
- 客户样本通过受控渠道传递，Git 工作区不包含这些文件。
- 双方确认 HTTPS、异地备份、公司模板和微信资质仍是下一阶段外部前提。
