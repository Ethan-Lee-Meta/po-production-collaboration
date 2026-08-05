# 建意 PO 生产协同项目交接说明

更新日期：2026-08-05（UTC+8）

本文是新电脑、新维护人员、新 Codex 会话或后续开发人员接手项目的入口。开始工作前依次阅读：

1. `HANDOFF.md`（本文）
2. `AGENTS.md`
3. `README.md`
4. 本文末尾的设计与运维文档

本文区分四类状态：

- **已部署验证**：有生产发布记录和健康检查证据；
- **代码与 CI 已验证**：代码已进入分支并通过 GitHub Actions，但未必部署；
- **本地已验证**：已在当前 Windows/WSL2 环境实际运行；
- **待外部条件**：需要域名、账号、模板、密钥或其他外部资料。

不要把“CI 成功”写成“已部署”，也不要把“开发者工具可打开”写成“真机或正式发布完成”。

---

## 1. 当前基线

| 项目 | 当前值 | 说明 |
| --- | --- | --- |
| GitHub | `https://github.com/Ethan-Lee-Meta/po-production-collaboration` | 当前主仓库 |
| 当前继续开发分支 | `codex/integration-hardening-phase-1` | PR #9：生产打包与部署可验证性完善 |
| 当前 GitHub `main` 基线 | `6b0693c7b5313bc6dfbc0ac1065c881c323d0b4e` | 已包含翻译词库、统一内部进度导出、建意品牌和管理员删除测试 PO；尚无生产部署证据 |
| 当前阶段候选分支 | `codex/integration-hardening-phase-1` | 以 PR #9 最新提交为准；不得描述为已部署 |
| 线上地址 | `http://47.120.61.170/` | 仅 HTTP/IP，暂作内部验收 |
| 服务器 | `root@47.120.61.170` | 使用维护人员自己的 SSH 密钥 |
| 最后一次有部署证据的应用提交 | `f5f23f4adcc445231c164aa69ef9bc1229c65b20` | 2026-08-04 已 SSH 部署并核验 |
| 最后一次有部署证据的 Release | `/srv/po-flow/releases/f5f23f4adcc4` | 2026-08-04 覆盖部署成功 |
| 最后一次有部署证据的镜像 | `po-flow:f5f23f4adcc4` | API 与 Worker 均使用此镜像 |
| 最后一次有记录的生产备份 | `/srv/po-flow/backups/20260804T065749Z` | 数据库与存储 SHA256 均已验证 |
| 当前电脑本地代码 | `E:\Jianyi\po-flow-local` | Windows 保存代码、WSL2 运行服务 |
| 完整质量门禁 | `pnpm check` + 生产 Docker 构建与容器冒烟测试 | CI 同时验证 API、Worker、主网页、翻译页面、静态资源 404 和镜像提交标识 |

确认本地分支至少包含应用基线：

```bash
git merge-base --is-ancestor \
  6b0693c7b5313bc6dfbc0ac1065c881c323d0b4e \
  HEAD && echo "已包含当前 GitHub main 基线"
```

### 当前结论

- GitHub `main` 当前代码基线为 `6b0693c7b5313bc6dfbc0ac1065c881c323d0b4e`；该提交之后的阶段 1 修改在 PR #9 中验证，尚未合并，也未部署生产。
- 最后一次有明确服务器部署证据的应用仍是 `f5f23f4adcc445231c164aa69ef9bc1229c65b20`，release 为 `/srv/po-flow/releases/f5f23f4adcc4`，镜像为 `po-flow:f5f23f4adcc4`。
- 线上 `http://47.120.61.170/` 的实际功能必须按服务器运行提交判断，不能仅根据 GitHub `main` 推断。
- PR #9 修复生产 Docker 构建遗漏的网页源文件，并新增主网页、翻译页面、资源清单、镜像提交 SHA、API、Worker 和 PostgreSQL 的容器级验证。
- 管理员继续保留特殊工序决定权，同时指定负责人也可决定；后续阶段不得删除该权限。
- 生产部署前必须生成并校验数据库与文件备份；阶段 1 只完善代码与验证，不自动部署公网。

---

## 2. 分支与 PR 链

```text
main
└─ PR #1  codex/production-foundation
   └─ PR #2  codex/global-po-import
      └─ PR #3  codex/operations-and-miniapp-local
         └─ PR #4  codex/po-readability
```

| PR | 分支关系 | 主要内容 | 当前代码提交 |
| --- | --- | --- | --- |
| #1 | `codex/production-foundation` → `main` | API、Worker、数据库、认证、V3 工作流、网页、小程序和文件生成基础 | `a12c1e13f765...` |
| #2 | `codex/global-po-import` → PR #1 | 全局 PO 导入、多文件识别、可编辑预览、自动激活和完整进度 | `9fddd23e3c2f...` |
| #3 | `codex/operations-and-miniapp-local` → PR #2 | 备份校验、监控、恢复演练、systemd、本机小程序脚本 | `1866b36eb37e...` |
| #4 | `codex/po-readability` → PR #3 | 网页可读性、小程序角色流程、特殊工序、状态更新及工作流重排兼容 | `f5f23f4adcc...`（已部署） |

合并必须按顺序：PR #1 → PR #2 → PR #3 → PR #4。每次重定向 base 后重新确认冲突、审查和 CI。未经明确授权不要合并或强推。

---

## 3. 已完成功能

### 网页

- 管理员登录和 RBAC；
- 生产总览、PO 管理、完整进度、PO 导入和文件中心；
- 多文件 PDF/XLSX 上传、自动客户识别和可编辑导入预览；
- PO 修改、取消、版本、货期和审计；
- 13 个生产节点和 53 个状态字段；
- 内部完整进度和客户进度 XLSX；
- Comments 轮次导出与幂等回导；
- 商业发票、装箱单、清关发票和毛料计算表；
- 原始 PO 去重 ZIP 和 `manifest.xlsx`。

### 小程序

- 同一原生小程序工程服务所有角色；
- 账号决定任务和字段权限；
- 登录、我的任务、PO 查询、完整进度和特殊工序；
- 文本、数字、确认、日期、日期时间和图片字段；
- Bearer Token 会话。

### 工作流

- 13 个严格顺序节点；
- 8 位责任人；
- 53 个状态字段；
- 上游放行数量约束；
- 部分完成、累计更新和超量确认；
- 前整单双号分配；
- 特殊工序由明确授权人员处理，默认刘良；管理员始终保留权限，并可改派；
- 最后交货节点已完成且放行数量达到订单数量时，PO 自动进入 `completed`；部分数量到交货仍保持 `active`；
- 本机开发环境可由管理员切换真实测试身份，操作仍按选中人员写入任务和审计记录。

### 已实现解析器

- Boohoo 集团；
- Jaded London；
- Urban Outfitters；
- NEXT；
- Wallis / Burton / Debenhams 相关格式。

真实客户文件不进入 Git。新增或调整解析器必须有脱敏结构化测试或等价回归测试。

---

## 4. 技术架构

- Node.js 22（CI 固定；本地 Node.js 24.14.0 已能安装和构建，排障时优先对齐 Node.js 22）；
- TypeScript；
- pnpm 11.18.0 monorepo；
- PostgreSQL 17；
- Fastify API；
- 独立 Worker；
- 原生微信小程序；
- Docker Compose、Nginx、GitHub Actions。

| 目录 | 用途 |
| --- | --- |
| `apps/api` | Fastify API、认证、迁移和管理 CLI |
| `apps/web` | 网页客户端 |
| `apps/worker` | PostgreSQL 租约队列和后台任务 |
| `apps/miniapp` | 原生微信小程序 |
| `packages/contracts` | 跨端 Zod 合同 |
| `packages/domain` | PO、工作流和文件规则 |
| `packages/database` | schema、迁移、种子和 repositories |
| `packages/po-parsers` | 客户专用解析器 |
| `packages/document-engine` | Excel、业务文件和原始 PO ZIP |
| `packages/file-storage` | 文件限额、哈希、原子落盘和清理 |
| `infra/scripts` | 部署、备份、监控和恢复演练 |
| `infra/systemd` | 定时任务 service/timer |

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
/etc/po-flow/operations.env       # PR #3 部署后才应存在
/etc/po-flow/rclone.conf          # 配置云端加密备份时需要
```

---

## 5. 当前电脑本地环境

- Windows 11；
- PowerShell 7.6.3；
- WSL2 Ubuntu 24.04；
- Docker Desktop 4.54.0；
- Docker Compose 2.40.x；
- Node.js 24.14.0；
- pnpm 11.18.0；
- 项目目录：`E:\Jianyi\po-flow-local`。

由于端口冲突，当前本地约定：

| 服务 | 地址 |
| --- | --- |
| PostgreSQL | `127.0.0.1:55432` |
| API | `127.0.0.1:18081` |
| 网页 | `127.0.0.1:4173` |

`.env.local`：

```bash
export NODE_ENV=development
export LOG_LEVEL=debug
export HOST=0.0.0.0
export PORT=18081
export DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:55432/po_flow
export STORAGE_ROOT="/mnt/e/Jianyi/po-flow-local/.data/storage"
export PUBLIC_ORIGIN=http://127.0.0.1:4173
export SESSION_COOKIE_SECURE=false
export ROLE_PREVIEW_ENABLED=true  # 仅本机开发角色测试
```

### 5.1 2026-08-04 本机角色流程测试

本机开发数据库已执行一次受保护的流程演练。所有账号均为本机测试身份，CLI 不输出密码；生产环境不得运行该演练。

| 场景 | 本地 PO | 批号 | 结果 |
| --- | --- | --- | --- |
| 全流程完成 | `LOCAL-DEMO-FULL-20260804005349` | `K22` | 1000/1000 到交货，PO 状态为 `completed` |
| 中间节点部分完成 | `LOCAL-DEMO-MID-20260804005349` | `K23` | 前整 300/800，后整前段已可处理，PO 保持 `active` |
| 部分数量到交货 | `LOCAL-DEMO-PARTIAL-FINAL-20260804005349` | `K24` | 300/1000 到交货，PO 保持 `active` |

相关命令：

```bash
cd /mnt/e/Jianyi/po-flow-local
source .env.local
CONFIRM_LOCAL_WORKFLOW_DEMO=true pnpm --filter @po-flow/api workflow:demo
```

该命令同时补齐本机角色用户、责任人分配和“特殊工序决定”默认授权。它硬性要求 `NODE_ENV=development`、数据库主机为 `localhost` / `127.0.0.1` / `::1`，以及显式确认变量；仍不得在生产服务器运行。

权限规则：

- 管理员可决定特殊工序并可改派责任人；
- 非管理员只有被单独分配到 `special_process_decision/default` 的用户可决定；
- 默认人员是营业部刘良（`liu-liang`），迁移 `0011_special_process_delegate.sql` 仅在该账号已存在时写入；`create-workflow-users` 和本机演练会补齐缺失的默认分配；
- 不再因“营业部”角色或某个销售节点被分配，就自动拥有特殊工序决定权限。

质量记录（2026-08-04）：

- `pnpm typecheck`：全工作区通过；
- 小程序 `node --test test/*.test.js`：5/5 通过；
- 三类本机真实流程：已完成并记录实际节点负责人；
- `pnpm lint`：退出码 0，但保留既有网页 CSS specificity 警告；
- `pnpm check`：format 阶段被当前 Windows 工作树中大量未改文件的 CRLF 行尾阻断，不能据此声称完整门禁通过；
- `pnpm --filter @po-flow/api test`：当前 WSL 环境超过 5 分钟未完成而主动停止，未取得完整 API suite 结果。后续应在干净 Linux/CI 环境复核。
不得提交：

```text
.env.local
.data/
apps/miniapp/config.local.js
apps/miniapp/project.private.config.json
```

---

## 6. 本地启动网页

### 6.1 更新代码

```powershell
cd E:\Jianyi\po-flow-local
git switch codex/po-readability
git pull --ff-only
git log -3 --oneline
```

再执行祖先检查：

```powershell
wsl -d Ubuntu-24.04 -- bash -lc "cd /mnt/e/Jianyi/po-flow-local && git merge-base --is-ancestor f5f23f4adcc445231c164aa69ef9bc1229c65b20 HEAD"
```

退出码为 0 表示已包含当前应用基线。

### 6.2 启动 PostgreSQL

本机 `5432` 已被占用，`compose.local.yml` 使用 `55432`：

```yaml
services:
  postgres:
    ports: !override
      - "127.0.0.1:55432:5432"
```

```powershell
docker compose `
  -f infra/docker/compose.dev.yml `
  -f compose.local.yml `
  up -d --wait

docker compose `
  -f infra/docker/compose.dev.yml `
  -f compose.local.yml `
  ps
```

PostgreSQL 必须为 `healthy`。

### 6.3 安装并完整构建

```bash
cd /mnt/e/Jianyi/po-flow-local
corepack enable
corepack prepare pnpm@11.18.0 --activate
pnpm install --frozen-lockfile
source .env.local
pnpm build
```

不要只构建网页后直接启动 API 源码。曾因工作区依赖未构建出现 `packages/database/dist/index.js` 缺失。稳定方式是先 `pnpm build`，再运行 `dist`。

### 6.4 创建本地管理员

当前 WSL Shell 为 zsh，使用：

```bash
read -s "LOCAL_ADMIN_PASSWORD?请输入本地管理员密码（至少12位）: "
echo
ADMIN_USERNAME=admin ADMIN_DISPLAY_NAME="本地管理员" ADMIN_PASSWORD="$LOCAL_ADMIN_PASSWORD" pnpm --filter @po-flow/api admin:create
unset LOCAL_ADMIN_PASSWORD
```

不要记录或提交密码。

### 6.5 启动 API

单独 WSL 窗口：

```bash
cd /mnt/e/Jianyi/po-flow-local
source .env.local
NODE_OPTIONS=--enable-source-maps node apps/api/dist/server.js
```

首次初始化可能需要一段时间。验证：

```powershell
curl.exe http://127.0.0.1:18081/api/v1/health/ready
```

期望响应：

```json
{"status":"ready","dependencies":[{"name":"database","status":"ready"},{"name":"storage","status":"ready"}]}
```

> 使用已构建的 `dist` 启动 API 时，不要设置 `NODE_OPTIONS=--conditions=development`。该条件会让工作区依赖解析到 TypeScript 源文件，并可能报 `packages/database/src/client.js` 缺失。先完整构建，再用普通 `node apps/api/dist/server.js` 启动。
>
> Windows 微信开发者工具访问 WSL API 时，`HOST` 应为 `0.0.0.0`；首次启动可能需要约一分钟完成迁移和依赖初始化，等 `health/ready` 返回 `200` 后再打开小程序。
### 6.6 启动 Worker

```bash
cd /mnt/e/Jianyi/po-flow-local
source .env.local
node apps/worker/dist/index.js
```

登录不依赖 Worker，但解析和文件生成依赖它。

### 6.7 启动网页

```bash
cd /mnt/e/Jianyi/po-flow-local
pnpm dlx http-server@14.1.1 \
  apps/web/dist \
  -a 0.0.0.0 \
  -p 4173 \
  -c-1 \
  -P http://127.0.0.1:18081
```

访问：`http://127.0.0.1:4173`。

必须使用带 API 代理的静态服务器。普通 Python 静态服务器不能转发 `/api/v1`。

### 6.8 停止

API、Worker、网页窗口分别按 `Ctrl+C`。停止数据库但保留数据：

```powershell
docker compose `
  -f infra/docker/compose.dev.yml `
  -f compose.local.yml `
  down
```

不要加 `-v`。

---

## 7. 微信小程序本机验证

### 7.1 安全边界

- 已取得真实 AppID，但只保留在本机私有配置中，不写入 Git 和本文；
- AppID 通过参数或本机环境变量传入；
- AppSecret、上传私钥、SSH 私钥和生产密码不得进入仓库；
- 本地 HTTP 只用于开发者工具；正式体验版、真机网络和发布仍需要备案 HTTPS 域名。

### 7.2 生成本机配置

```powershell
cd E:\Jianyi\po-flow-local\apps\miniapp

powershell -ExecutionPolicy Bypass `
  -File .\scripts\open-local-devtools.ps1 `
  -AppId "<真实AppID>" `
  -ApiBaseUrl "http://127.0.0.1:18081/api/v1" `
  -ConfigureOnly
```

生成：

```text
project.private.config.json
config.local.js
```

`config.local.js`：

```javascript
module.exports = {
  API_BASE_URL: "http://127.0.0.1:18081/api/v1",
  ROLE_PREVIEW_ENABLED: true, // 仅本机开发测试
};
```

开发者工具可能自动扩展 `project.private.config.json`，属正常本机配置，不提交。

### 7.3 导入与设置

导入目录：

```text
E:\Jianyi\po-flow-local\apps\miniapp
```

本地设置开启“不校验合法域名、web-view、TLS 版本及 HTTPS 证书”。排障时建议关闭自动热重载，清除全部缓存和 Storage 后重新编译。

### 7.4 真实角色流程测试

`ROLE_PREVIEW_ENABLED` 仅是本机小程序入口开关；API 还会同时要求 `NODE_ENV=development` 和 `ROLE_PREVIEW_ENABLED=true`。生产环境无论小程序配置如何都不会注册测试会话接口。

管理员进入“我的”后可见：

- “选择测试身份”：领取目标人员的本机测试会话；任务更新、状态事件和审计记录均以目标人员身份写入；
- “特殊工序授权”：选择拥有 `progress.write` 的人员，设置唯一的非管理员特殊工序决定人。

切换身份后任务列表不再做前端伪过滤，全部以后端实际 session 和 RBAC 决定可见任务及写入权限。使用“返回管理员身份”恢复原管理员会话。

`apps/miniapp/scripts/open-local-devtools.ps1` 默认指向 `http://127.0.0.1:18081/api/v1` 并会保留角色测试开关；仍需通过参数或环境变量提供真实 AppID。若私有项目配置已存在，可直接执行开发者工具 CLI 的 `open --project`，避免在终端显示 AppID。
### 7.5 空白首页修复

旧逻辑以任务页启动，再异步跳转登录页。热重载或残留会话异常时可能只显示原生导航栏和 TabBar，内容区为空。

应用基线 `f5f23f4...` 已改为：

- 登录页为第一个页面；
- Token 和用户资料都存在时才进入任务页；
- 任务页不再读取空用户对象；
- 会话不完整时清理并返回登录页；
- 无任务时显示明确空状态。

验证步骤：

1. 完全关闭当前微信开发者工具项目；
2. 拉取最新 `codex/po-readability`；
3. 确认分支包含 `f5f23f4...`；
4. 重新生成本机配置；
5. 清除全部缓存和 Storage；
6. 重新导入项目；
7. 使用普通编译，必要时指定 `pages/login/index`；
8. 登录后验证任务、PO 查询和完整进度。

### 7.6 开发者工具提示

以下警告通常与业务代码无关：

```text
SharedArrayBuffer will require cross-origin isolation
```

以下异常来自在渲染层 `top` Console 调用 `wx.*`：

```text
Cannot read property 'enableUpdateWxAppCode' of undefined
```

不要在显示 `top` 的 Console 中运行 `wx.clearStorageSync()` 或 `wx.reLaunch()`。使用开发者工具菜单清缓存，或切换到正确的小程序逻辑层上下文。

---

## 8. PR #4 网页界面改动

- “近期货期”和“客户分布”桌面端 1:1 等宽；
- PO 相关数据字体、行高和对比度提高；
- 完整进度改为横向宽表；
- 表头、图片列和 PO 身份列固定；
- 视口底部增加悬浮横向滚动条；
- 悬浮条与真实表格双向同步；
- 筛选重绘后自动重新绑定；
- 最右侧准确显示第 13 节点和出厂日期；
- 左右按钮支持按页移动；
- 详情弹窗打开时隐藏悬浮条。

构建产物：

```text
apps/web/dist/assets/styles.css
apps/web/dist/assets/readability.css
apps/web/dist/assets/progress-scrollbar.js
```

修改网页后运行：

```bash
pnpm --filter @po-flow/web build
```

浏览器使用 `Ctrl+F5` 强制刷新。

---

## 9. 备份、监控与恢复

### 9.1 服务器本机备份

既有记录：

```text
/srv/po-flow/backups/20260803T074406Z
```

PR #3 已增加：

- 数据库 dump 和文件存储归档；
- SHA256、gzip/tar 和 `pg_restore --list` 校验；
- 校验失败时不执行保留期清理；
- API、容器、磁盘、重启次数和备份时效检查；
- 隔离的临时 PostgreSQL 恢复演练；
- systemd service/timer。

代码和 CI 已通过，但本次交接没有 SSH 证据证明定时任务已经在生产安装。

### 9.2 当前电脑作为异地备份节点

推荐架构：

```text
生产服务器生成并校验备份
→ Windows 电脑通过 SFTP/SSH 主动拉取
→ 本地再次校验
→ BitLocker 磁盘保存
```

采用电脑主动拉取，不让服务器主动连接家庭电脑。当前 PR #3 侧重服务器向加密 rclone remote 推送；Windows 拉取脚本尚未正式加入仓库，不能写成已完成。

Windows 拉取方案完成前保持：

```text
PO_FLOW_OFFSITE_REMOTE=
```

---

## 10. 生产部署

### 发布前

- 明确发布提交；
- `pnpm check` 通过；
- GitHub CI 通过；
- 代码审查完成；
- 生产备份生成并验证；
- 不在普通发布中重置管理员密码。

如发布 PR #4 全部应用代码，确认目标提交包含：

```text
f5f23f4adcc445231c164aa69ef9bc1229c65b20
```

不可变 Release 示例：

```bash
FULL_SHA=$(git rev-parse HEAD)
RELEASE=${FULL_SHA:0:12}

git archive --format=tar HEAD | \
  ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  "install -d -m 0750 /srv/po-flow/releases/$RELEASE && \
   tar -xf - -C /srv/po-flow/releases/$RELEASE"

ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  "docker build \
   --build-arg APP_COMMIT_SHA=$FULL_SHA \
   -f /srv/po-flow/releases/$RELEASE/infra/docker/Dockerfile \
   -t po-flow:$RELEASE \
   /srv/po-flow/releases/$RELEASE"

ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  "/srv/po-flow/releases/$RELEASE/infra/scripts/deploy.sh \
   /srv/po-flow/releases/$RELEASE po-flow:$RELEASE"
```

部署前备份：

```bash
ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  '/srv/po-flow/current/infra/scripts/backup.sh'
```

部署后验证：

```bash
curl --fail http://47.120.61.170/api/v1/health/ready
curl --fail http://47.120.61.170/translations.html | grep -F 'id="translation-app"'
curl --fail http://47.120.61.170/release.json
curl --silent --output /dev/null --write-out '%{http_code}\n' \
  http://47.120.61.170/assets/definitely-missing.js  # 必须为 404

ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  'readlink -f /srv/po-flow/current; \
   docker ps --format "{{.Names}} {{.Image}} {{.Status}}"; \
   ss -lntp'
```

安全要求：API 只监听 `127.0.0.1:8080`，PostgreSQL 不映射宿主端口，不输出环境文件，不传 `ADMIN_PASSWORD`，每次发布新增 `docs/operations` 验证记录。

当前会话没有可用 SSH 执行通道，不能声称 PR #3/#4 已部署生产。

---

## 11. 账号与敏感信息

- 管理员用户名：`admin`；
- 现有账号包括：`admin`、`liu-liang`、`xue-wangge`、`peng-jiawei`、`ke-xiaojun`、`hong`、`tang-debing`、`lisa`；
- 不给所有账号设置相同密码；
- 密码、SSH 私钥、GitHub Token、云平台凭据、AppSecret、上传私钥不得进入 Git；
- 真实客户 PDF/XLSX、生产 dump 和生成文件不得提交；
- AppID 不是密码，但按本机配置管理，不在公共提交中硬编码。

每位维护人员使用自己的 SSH 密钥：

```bash
ssh-keygen -t ed25519 \
  -f ~/.ssh/po_flow_deploy_ed25519 \
  -C 'po-flow-maintainer'
```

先验证新密钥成功，再移除旧公钥。

---

## 12. 外部限制

仍需外部账号、资质或资料：

1. 备案域名和 HTTPS；
2. 生产安全 Cookie；
3. 微信 request 合法域名；
4. 微信真机、体验版和审核发布权限；
5. 公司现行商业发票、装箱单、清关发票和毛料计算表模板；
6. 最终异地备份目的地或 Windows 拉取实现；
7. 正式告警接收渠道；
8. 自动翻译供应商、费用限制、人工复核和数据条款。

域名已明确可以后续处理，因此当前可继续内部 HTTP/IP 验收、本地网页、小程序开发者工具测试和功能开发，但不能描述为满足正式互联网生产和微信发布要求。

---

## 13. 当前验证矩阵

| 项目 | 状态 | 下一步 |
| --- | --- | --- |
| 本地 PostgreSQL 55432 | 已验证 healthy | `compose.local.yml` 已纳入版本控制；真实凭据仍只放 `.env.local` |
| 本地 API 18081 | 已验证：Windows `health/ready` 为 HTTP 200 | `HOST=0.0.0.0`，等启动完成后再开小程序 |
| 本地网页 4173 | 已验证可打开 | `Ctrl+F5` 查看最新 UI |
| 小程序本机配置 | 已生成且项目已重新打开 | 不提交 AppID、私有配置或 `config.local.js` |
| 小程序真实角色测试 | 代码、本机 API 路由和三种流程数据已验证 | 管理员人工切换刘良、前整、后整、船务验收 UI |
| 特殊工序授权 | 默认刘良，管理员可改派 | 生产首次迁移后确认 `liu-liang` 账号及默认分配 |
| PO 完成状态 | 本机全量交货已变为 `completed`；部分交货仍 `active` | 在干净 CI/Linux 环境复核 API integration suite |
| 全仓 typecheck | 2026-08-04 已通过 | 保持 |
| 全仓 format/check | 当前 Windows 工作树受既有 CRLF 阻断 | 在 LF/CI 工作树执行 `pnpm check` |
| 全仓 API test | 本机 WSL 超时，未取得完整结果 | CI 或干净 Linux 环境重跑 |
| PR #3 运维脚本 | 既有代码与 CI 记录 | 生产安装前 SSH 核验 |
| PR #4 / `f5f23f4` 生产部署 | 已部署并验证 | 继续进行人工网页与小程序流程验收 |
| 域名/HTTPS | 延后 | 正式发布前完成 |
---

## 14. 建议下一步

1. 本机拉取最新 `codex/po-readability`，确认应用提交至少包含 `f5f23f4...`；
2. 启动 PostgreSQL、完整构建 contracts/database/API，确认 API `health/ready` 返回 200；
3. 微信开发者工具清除缓存并重新编译；管理员验证“选择测试身份”和“特殊工序授权”；
4. 依次用刘良、毛仓、前整、后整、辅料、船务身份查看任务及更新权限；
5. 在浏览器验收 PO 总览、完整进度与悬浮横向滚动条；
6. 在 CI 或干净 Linux/LF 工作树执行 `pnpm check` 和完整 API test，避免当前 Windows CRLF/WSL 超时干扰；
7. 检查 GitHub PR #4 的最新 CI、审查和基线关系；
8. 决定 Windows 异地备份拉取脚本放入 PR #4 还是新 PR；
9. 进行真实网页与小程序流程验收；后续发布前先运行完整 `pnpm check`、检查 CI，并保留备份与回滚记录；
10. 后续处理域名、HTTPS 和微信正式发布。
---

## 15. 开发规则

1. 开始前运行 `git status`、`git pull --ff-only`；
2. 新功能从正确基线创建 `codex/<topic>`；
3. 数据库变化新增前向迁移，不改已部署迁移；
4. 业务规则放在 contracts/domain/repository，不在多端复制；
5. 客户、PO、文件和生成批次显式隔离；
6. 导入、取消、修改、回导和生成保留审计；
7. 修改后运行 `pnpm check` 并等待 CI；
8. 不使用 `git reset --hard` 覆盖未知修改；
9. 先确认错误发生在渲染层、逻辑层、网络层还是 API，再修改代码。

---

## 16. 关键文档

1. `AGENTS.md`
2. `README.md`
3. `HANDOFF.md`
4. `docs/plans/2026-08-01-production-architecture-design.md`
5. `docs/plans/2026-08-01-workflow-v3-role-client-design.md`
6. `docs/plans/2026-08-02-po-import-and-progress-workbooks-design.md`
7. `docs/plans/2026-08-02-business-documents-and-source-archive-design.md`
8. `docs/operations/deployment.md`
9. `docs/operations/backup-monitoring-and-restore.md`
10. `docs/operations/2026-08-03-po-import-progress-ui-deployment-verification.md`
11. `apps/miniapp/README.md`
12. `prototype/verification.md`

---

## 17. 交接检查表

- [ ] 能访问仓库并拉取 `codex/po-readability`；
- [ ] 应用提交至少包含 `f5f23f4...`；
- [ ] PostgreSQL healthy；
- [ ] `pnpm build` 成功；在 LF/CI 工作树通过完整 `pnpm check`；
- [ ] API 健康检查 `ready`；
- [ ] Worker 启动；
- [ ] 网页可登录；
- [ ] 完整进度横向滚动条可用；
- [ ] 小程序进入登录页；
- [ ] 小程序可登录并显示任务或明确空态；
- [ ] 管理员可选择真实测试身份，并验证各角色仅能更新其任务；
- [ ] 特殊工序默认刘良可处理，管理员改派后权限立即生效；
- [ ] 拥有自己的服务器 SSH 密钥；
- [ ] 理解本地、CI 和生产部署的区别；
- [ ] 理解 PR 堆叠顺序；
- [ ] 知道 `f5f23f4` 已部署，后续提交未必已随之发布；
- [ ] 敏感信息通过安全渠道单独交接；
- [ ] 不提交真实客户文件和数据库备份。
