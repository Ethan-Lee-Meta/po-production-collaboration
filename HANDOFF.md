# 织序 PO 生产协同项目交接说明

更新日期：2026-08-03 21:04（UTC+8）

本文是新电脑、新维护人员、新 Codex 会话或后续开发人员接手本项目的首要入口。开始工作前，依次阅读：

1. `HANDOFF.md`（本文）
2. `AGENTS.md`
3. `README.md`
4. 本文末尾列出的设计和运维文档

本文只记录已经有代码、提交、CI、部署记录或本地实际验证支持的状态。尚未部署、尚未在真机验证、缺少外部资质或需要人工提供资料的内容，会明确标注。

---

## 1. 项目入口与当前状态

| 项目 | 当前值 | 状态说明 |
| --- | --- | --- |
| GitHub 仓库 | `https://github.com/Ethan-Lee-Meta/po-production-collaboration` | 当前主仓库 |
| 当前继续开发分支 | `codex/po-readability` | PR #4 头分支 |
| 当前最新提交 | `83a9f2584b28b37a09bb80ac8191831328f4c023` | 已通过 CI Run #140 |
| 当前线上地址 | `http://47.120.61.170/` | 仅 HTTP/IP，暂作内部验收 |
| 服务器 | `root@47.120.61.170` | 需要维护人员自己的 SSH 密钥 |
| 最后一次有部署证据的线上应用提交 | `581b517d6313a054202fa2460e0f6391df778136` | 来自 PR #2；本次交接未重新 SSH 核验 |
| 最后一次有部署证据的 Release | `/srv/po-flow/releases/581b517d6313` | 来自既有部署记录 |
| 最后一次有部署证据的镜像 | `po-flow:581b517d6313` | 来自既有部署记录 |
| 最后一次有记录的生产备份 | `/srv/po-flow/backups/20260803T074406Z` | 已记录 SHA256 校验 |
| 本地代码目录（当前电脑） | `E:\Jianyi\po-flow-local` | Windows 保存代码，WSL2 运行服务 |
| 完整质量门禁 | `pnpm check` | format、lint、typecheck、tests、build |

### 状态结论

- PR #1、#2、#3、#4 均为 **Open Draft PR**，尚未合并到 `main`。
- 生产服务器最后一次有明确部署证据的是 PR #2 的应用提交 `581b517d6313...`。
- PR #3 的备份、监控、恢复演练和本机小程序配置脚本已完成代码与 CI，但尚未确认安装到生产服务器。
- PR #4 的网页可读性、完整进度悬浮横向滚动条和小程序启动修复已完成代码与 CI，但尚未部署生产服务器。
- 当前电脑上的本地 PostgreSQL、API 和网页已实际启动，API 健康检查返回 `ready`。
- 小程序真实 AppID 和本机 API 配置已经生成；小程序空白启动问题已修复并通过 CI，但最终修复仍需在当前电脑拉取最新提交后重新编译确认。

不要把“代码已通过 CI”误写为“已经部署生产”，也不要把“本地开发者工具已能打开工程”误写为“真机或正式体验版已完成”。

---

## 2. 分支与 PR 链

当前采用堆叠 PR，依赖顺序如下：

```text
main
└─ PR #1  codex/production-foundation
   └─ PR #2  codex/global-po-import
      └─ PR #3  codex/operations-and-miniapp-local
         └─ PR #4  codex/po-readability
```

### PR #1：生产基础平台

- 标题：`feat: establish the V3 PO production workflow platform`
- 分支：`codex/production-foundation` → `main`
- 当前头提交：`a12c1e13f765bef314db02407257d63931530883`
- 内容：API、Worker、PostgreSQL、认证、审计、客户解析器、V3 工作流、网页、小程序、文件生成和基础发布体系。

### PR #2：全局自动 PO 导入

- 标题：`Add global automatic PO import`
- 分支：`codex/global-po-import` → `codex/production-foundation`
- 当前头提交：`9fddd23e3c2f0c56563c15c174273a2628644203`
- 应用部署提交：`581b517d6313a054202fa2460e0f6391df778136`
- 内容：全局导入入口、多文件上传、自动客户识别、可编辑预览、自动激活流程、PO 编辑、完整进度矩阵和 Excel 改进。

### PR #3：运维加固与小程序本机配置

- 标题：`Add verified backups, monitoring, restore drills, and local miniapp setup`
- 分支：`codex/operations-and-miniapp-local` → `codex/global-po-import`
- 当前头提交：`1866b36eb37ef943b9078d372a2f881bfaf55fb3`
- CI：Run #113 已通过。
- 内容：
  - 备份完整性校验；
  - rclone crypt 异地同步边界；
  - API、容器、磁盘、重启次数和备份时效检查；
  - 临时 PostgreSQL 容器恢复演练；
  - systemd service/timer；
  - Windows 小程序本地配置和微信开发者工具启动脚本。

### PR #4：网页可读性、横向滚动和小程序启动修复

- 标题：`Improve PO data readability across overview and progress views`
- 分支：`codex/po-readability` → `codex/operations-and-miniapp-local`
- 当前头提交：`83a9f2584b28b37a09bb80ac8191831328f4c023`
- CI：Run #140 已通过。
- 内容：
  - 生产总览“近期货期 / 客户分布”桌面端等宽；
  - 提高 PO 管理、完整进度、导入预览、文件选择和详情页字体、行高与对比度；
  - 完整进度表扩大为横向宽表；
  - 固定表头、图片列和 PO 身份列；
  - 新增始终可用的视口底部悬浮横向滚动条；
  - 滚动条与真实表格双向同步，筛选重绘后自动重新绑定；
  - 左右翻页按钮，详情弹窗打开时自动隐藏；
  - 小程序改为登录页优先启动；
  - 任务页增加完整登录态保护，避免空用户对象导致页面内容树为空。

### 合并顺序

需要合并时，必须按以下顺序，并在每一步重新确认 CI 和冲突：

1. 合并 PR #1 到 `main`；
2. 把 PR #2 的 base 改为 `main`，重新验证并合并；
3. 把 PR #3 的 base 改为 `main`，重新验证并合并；
4. 把 PR #4 的 base 改为 `main`，重新验证并合并。

未经项目负责人明确授权，不要直接合并，也不要一次性强推覆盖堆叠分支。

---

## 3. 已完成功能范围

### 正式网页

- 管理员登录和 RBAC；
- 生产总览；
- PO 管理；
- 完整进度矩阵；
- 多文件 PO 导入和复核；
- 文件中心；
- 单个 PO 的 12 个节点和 53 个状态字段；
- 客户、PO 状态、日期、节点和负责人筛选；
- 内部完整进度和客户进度 XLSX；
- Comments 轮次导出与幂等回导；
- 商业发票、装箱单、清关发票和毛料计算表；
- 原始 PO 去重 ZIP 和 `manifest.xlsx`。

### 原生微信小程序

- 同一工程服务全部角色；
- 账号决定角色、任务和可编辑字段；
- 登录；
- 我的任务；
- PO 查询；
- PO 完整进度；
- 文本、数字、确认、日期、日期时间和图片字段更新；
- 特殊工序决定；
- Bearer Token 会话。

### PO 与生产工作流

- 客户主数据隔离；
- K 批号、PO 版本、修改、取消和审计；
- 12 个严格顺序节点；
- 8 位责任人；
- 53 个状态字段；
- 上游放行数量约束；
- 部分完成和累计更新；
- 超量确认；
- 前整单双号分配；
- 刘良特殊工序分支。

### PO 解析

已实现并用样本验证的客户解析器包括：

- Boohoo 集团；
- Jaded London；
- Urban Outfitters；
- NEXT；
- Wallis / Burton / Debenhams 相关格式。

真实客户文件不进入 Git，解析器新增或调整必须保留脱敏测试样本或等价结构化测试。

---

## 4. 技术架构

- Node.js 22（CI 固定版本；本地 Node.js 24.14.0 已能安装和构建，但排障时优先对齐 Node.js 22）；
- TypeScript；
- pnpm 11.18.0 monorepo；
- PostgreSQL 17；
- Fastify API；
- 独立 Worker；
- 原生微信小程序；
- Docker Compose；
- Nginx；
- GitHub Actions。

主要目录：

| 目录 | 用途 |
| --- | --- |
| `apps/api` | Fastify API、认证、迁移、管理 CLI |
| `apps/web` | 网页客户端和构建脚本 |
| `apps/worker` | PostgreSQL 租约队列和后台任务 |
| `apps/miniapp` | 原生微信小程序 |
| `packages/contracts` | 跨端 Zod 合同 |
| `packages/domain` | PO、工作流和业务规则 |
| `packages/database` | Drizzle schema、迁移、种子、repositories |
| `packages/po-parsers` | 客户专用 PDF/XLSX 解析器 |
| `packages/document-engine` | Excel、业务文件和原始 PO ZIP |
| `packages/file-storage` | 文件限额、SHA-256、原子落盘和清理 |
| `infra/docker` | 开发/生产 Compose 和 Dockerfile |
| `infra/scripts` | 部署、备份、检查和恢复演练脚本 |
| `infra/systemd` | 定时任务 service/timer |
| `docs/operations` | 部署和运维记录 |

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
/etc/po-flow/operations.env       # PR #3，部署后才存在
/etc/po-flow/rclone.conf          # 仅配置云端加密异地备份时需要
```

---

## 5. 当前电脑本地开发环境

当前验证环境：

- Windows 11；
- PowerShell 7.6.3；
- WSL2 Ubuntu 24.04；
- Docker Desktop 4.54.0；
- Docker Engine 29.1.x；
- Docker Compose 2.40.x；
- Node.js 24.14.0；
- pnpm 11.18.0；
- 代码目录：`E:\Jianyi\po-flow-local`。

由于本机端口冲突，当前本地约定为：

| 服务 | 本地端口 |
| --- | --- |
| PostgreSQL | `127.0.0.1:55432` |
| API | `127.0.0.1:18081` |
| 网页 | `127.0.0.1:4173` |

`.env.local` 当前核心配置应为：

```bash
export NODE_ENV=development
export LOG_LEVEL=debug
export HOST=0.0.0.0
export PORT=18081
export DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:55432/po_flow
export STORAGE_ROOT="/mnt/e/Jianyi/po-flow-local/.data/storage"
export PUBLIC_ORIGIN=http://127.0.0.1:4173
export SESSION_COOKIE_SECURE=false
```

本地私有文件不得提交：

```text
.env.local
.data/
compose.local.yml
apps/miniapp/config.local.js
apps/miniapp/project.private.config.json
```

---

## 6. 本地从零启动网页

### 6.1 拉取当前代码

Windows PowerShell：

```powershell
cd E:\Jianyi\po-flow-local
git switch codex/po-readability
git pull --ff-only
git rev-parse HEAD
```

应看到：

```text
83a9f2584b28b37a09bb80ac8191831328f4c023
```

### 6.2 PostgreSQL 端口覆盖

本机 `5432` 已被占用，使用 `55432`：

```powershell
@'
services:
  postgres:
    ports: !override
      - "127.0.0.1:55432:5432"
'@ | Set-Content -Encoding utf8 compose.local.yml
```

启动数据库：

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

必须看到 PostgreSQL 为 `healthy`。

### 6.3 安装与完整构建

进入 WSL：

```powershell
wsl -d Ubuntu-24.04
```

执行：

```bash
cd /mnt/e/Jianyi/po-flow-local
corepack enable
corepack prepare pnpm@11.18.0 --activate
pnpm install --frozen-lockfile
source .env.local
pnpm build
```

不要只构建网页后直接执行 API 源码。曾出现：

```text
Cannot find module ... packages/database/dist/index.js
```

原因是工作区依赖未完整构建或开发条件未启用。当前最稳定的本地启动方式是先执行 `pnpm build`，再启动构建后的 JavaScript。

### 6.4 创建或重置本地管理员

当前 WSL Shell 是 zsh，不能使用 Bash 的 `read -p`。使用：

```bash
read -s "LOCAL_ADMIN_PASSWORD?请输入本地管理员密码（至少12位）: "
echo
ADMIN_USERNAME=admin ADMIN_DISPLAY_NAME="本地管理员" ADMIN_PASSWORD="$LOCAL_ADMIN_PASSWORD" pnpm --filter @po-flow/api admin:create
unset LOCAL_ADMIN_PASSWORD
```

成功提示：

```text
Administrator 'admin' is ready.
```

不要把密码写入交接文档、Git 或聊天记录。

### 6.5 启动 API

单独 WSL 窗口：

```bash
cd /mnt/e/Jianyi/po-flow-local
source .env.local
NODE_OPTIONS=--enable-source-maps node apps/api/dist/server.js
```

首次启动会执行迁移和初始化，可能需要一段时间。验证：

```powershell
curl.exe http://127.0.0.1:18081/api/v1/health/ready
```

成功响应：

```json
{"status":"ready","dependencies":[{"name":"database","status":"ready"},{"name":"storage","status":"ready"}]}
```

### 6.6 启动 Worker

单独 WSL 窗口：

```bash
cd /mnt/e/Jianyi/po-flow-local
source .env.local
node apps/worker/dist/index.js
```

Worker 不影响登录，但 PDF/XLSX 解析和异步文件生成需要它。

### 6.7 启动网页

单独 WSL 窗口：

```bash
cd /mnt/e/Jianyi/po-flow-local
pnpm dlx http-server@14.1.1 \
  apps/web/dist \
  -a 0.0.0.0 \
  -p 4173 \
  -c-1 \
  -P http://127.0.0.1:18081
```

网页地址：

```text
http://127.0.0.1:4173
```

必须使用带代理的静态服务器。仅用 `python3 -m http.server` 会导致 `/api/v1` 无法转发。

### 6.8 停止本地环境

API、Worker、网页窗口分别按 `Ctrl+C`。

停止数据库但保留数据：

```powershell
cd E:\Jianyi\po-flow-local
docker compose `
  -f infra/docker/compose.dev.yml `
  -f compose.local.yml `
  down
```

不要加 `-v`，否则会删除本地数据库、管理员和测试数据。

---

## 7. 微信小程序本机配置与验证

### 7.1 安全边界

- 已取得真实 AppID，但 **不写入 Git 和交接文档**；
- AppID 通过脚本参数或本机环境变量传入；
- AppSecret、上传私钥、SSH 私钥和生产密码不得进入仓库；
- 本地 HTTP 只用于开发者工具；体验版、真机正式网络请求和发布仍需要备案 HTTPS 域名。

### 7.2 生成本机配置

Windows PowerShell：

```powershell
cd E:\Jianyi\po-flow-local\apps\miniapp

powershell -ExecutionPolicy Bypass `
  -File .\scripts\open-local-devtools.ps1 `
  -AppId "<真实AppID>" `
  -ApiBaseUrl "http://127.0.0.1:18081/api/v1" `
  -ConfigureOnly
```

会生成：

```text
apps/miniapp/project.private.config.json
apps/miniapp/config.local.js
```

`config.local.js` 应为：

```javascript
module.exports = {
  API_BASE_URL: "http://127.0.0.1:18081/api/v1",
};
```

微信开发者工具可能自动向 `project.private.config.json` 添加本机选项，这是正常现象。该文件已忽略，不要提交。

### 7.3 导入项目

微信开发者工具导入目录：

```text
E:\Jianyi\po-flow-local\apps\miniapp
```

本地设置中启用：

```text
不校验合法域名、web-view（业务域名）、TLS版本以及HTTPS证书
```

开发排障期间建议临时关闭“代码自动热重载”，清除全部缓存后重新编译。

### 7.4 当前小程序启动修复

旧逻辑以 `pages/tasks/index` 为首页，再异步跳转登录页。热重载或残留会话异常时，页面可能只显示原生导航栏和 TabBar，内容区空白。

最新代码已改为：

- `pages/login/index` 为第一个页面；
- 只有 Token 和用户资料都存在时才进入任务页；
- 任务页不再直接读取 `null` 用户；
- 会话不完整时清理本地状态并重新打开登录页；
- 无任务时显示明确空状态，而不是空白页面。

本地验证步骤：

1. 完全关闭微信开发者工具项目；
2. 拉取 `83a9f258...`；
3. 重新生成本机配置；
4. 清除全部缓存和 Storage；
5. 重新导入项目；
6. 使用“普通编译”或明确设置启动页面 `pages/login/index`；
7. 登录后再进入任务页。

### 7.5 已知开发者工具提示

以下警告通常可以忽略：

```text
SharedArrayBuffer will require cross-origin isolation
```

以下异常来自在渲染层 `top` Console 中直接调用 `wx.*`，不是业务 API：

```text
Cannot read property 'enableUpdateWxAppCode' of undefined
```

不要在显示 `top` 的渲染层 Console 中执行：

```javascript
wx.clearStorageSync();
wx.reLaunch(...);
```

使用开发者工具“清除缓存”菜单，或切换到正确的小程序逻辑层上下文。

---

## 8. 网页 UI 最新改动

PR #4 已完成：

- “近期货期”和“客户分布”桌面端 1:1 等宽；
- PO 相关数据字体、行高和对比度提高；
- 完整进度表改为可横向浏览的宽表；
- 表头固定；
- 图片列和 PO 身份列固定；
- 页面底部增加悬浮横向滑动条；
- 悬浮条和真实表格双向同步；
- 筛选重绘后自动重新绑定；
- 滑到最右侧时准确显示第 12 节点和出厂日期；
- 左右按钮支持按页移动；
- 详情弹窗打开时隐藏悬浮条。

网页构建产物应包括：

```text
apps/web/dist/assets/styles.css
apps/web/dist/assets/readability.css
apps/web/dist/assets/progress-scrollbar.js
```

修改网页后重新执行：

```bash
pnpm --filter @po-flow/web build
```

浏览器使用 `Ctrl+F5` 强制刷新。

---

## 9. 备份、监控与恢复状态

### 9.1 生产服务器本机备份

现有生产记录显示备份保存在：

```text
/srv/po-flow/backups
```

最后一次有记录的备份：

```text
/srv/po-flow/backups/20260803T074406Z
```

PR #3 已增加：

- 数据库 dump；
- 文件存储归档；
- `SHA256SUMS`；
- gzip/tar 可读性检查；
- `pg_restore --list`；
- 失败时不执行保留期清理；
- 备份时效和磁盘检查；
- 临时数据库恢复演练。

这些代码通过 CI，但当前交接没有实际 SSH 证据证明 systemd timer 已在生产安装和启用。

### 9.2 当前电脑作为异地备份节点

可采用：

```text
生产服务器生成备份
→ Windows 电脑通过 SFTP/SSH 主动拉取
→ 本地再次校验
→ BitLocker 磁盘保存
```

推荐使用“电脑拉取”，不要让服务器主动连接家庭电脑。优点：

- 不需要路由器开放端口；
- 不依赖家庭公网固定 IP；
- 电脑关机不影响服务器先生成备份；
- 下次开机可以补拉缺失备份；
- 使用 `copy` 语义可保留服务器已过期删除的历史副本。

当前 PR #3 的 offsite 脚本侧重服务器向加密 rclone remote 推送。Windows 主动拉取脚本尚未正式加入仓库，不能写成已经完成。

在 Windows 拉取方案正式完成前：

```text
PO_FLOW_OFFSITE_REMOTE=
```

保持为空，避免误认为已配置云端异地备份。

---

## 10. 生产部署流程

### 10.1 发布前条件

- 明确要发布的提交；
- `pnpm check` 通过；
- GitHub CI 通过；
- PR 审查通过；
- 先生成并验证生产备份；
- 不在普通发布中重置管理员密码。

### 10.2 当前建议发布提交

如要部署 PR #4 的全部内容，目标提交为：

```text
83a9f2584b28b37a09bb80ac8191831328f4c023
```

因为是堆叠分支，该提交同时包含 PR #3、#2 和 #1 的依赖代码。

### 10.3 不可变 Release 发布

示例：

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

部署前备份：

```bash
ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  '/srv/po-flow/current/infra/scripts/backup.sh'
```

部署后验证：

```bash
curl --fail http://47.120.61.170/api/v1/health/ready

ssh -i ~/.ssh/po_flow_deploy_ed25519 root@47.120.61.170 \
  'readlink -f /srv/po-flow/current; \
   docker ps --format "{{.Names}} {{.Image}} {{.Status}}"; \
   ss -lntp'
```

安全要求：

- API 只监听 `127.0.0.1:8080`；
- PostgreSQL 不映射宿主端口；
- 不把 `/etc/po-flow/*.env` 输出到聊天或日志；
- 不传 `ADMIN_PASSWORD`，除非明确执行管理员密码轮换；
- 每次部署在 `docs/operations` 新增验证记录。

当前会话没有可用 SSH 执行通道，不能声称 PR #3/#4 已经部署到生产。

---

## 11. 账号、密钥和敏感数据

- 网页管理员用户名：`admin`；
- 现有角色账号包括：`admin`、`liu-liang`、`xue-wangge`、`peng-jiawei`、`ke-xiaojun`、`hong`、`tang-debing`、`lisa`；
- 不给所有账号设置相同密码；
- 密码、SSH 私钥、GitHub Token、阿里云凭据、AppSecret、上传私钥不得进入 Git；
- 服务器只保存密码哈希，无法读取原密码；
- 真实客户 PDF/XLSX、生产数据库 dump 和生成文件不得提交 GitHub；
- AppID 不是密码，但仍按本机配置管理，避免在公共提交中硬编码环境绑定。

每位维护人员应使用自己的 SSH 密钥：

```bash
ssh-keygen -t ed25519 \
  -f ~/.ssh/po_flow_deploy_ed25519 \
  -C 'po-flow-maintainer'
```

先添加新公钥并验证成功，再移除旧公钥。

---

## 12. 当前外部限制

以下事项需要外部账号、资质或文件，不能仅靠代码完成：

1. 备案域名和 HTTPS；
2. 生产安全 Cookie；
3. 微信 request 合法域名；
4. 微信真机、体验版和审核发布权限；
5. 公司现行商业发票、装箱单、清关发票和毛料计算表模板；
6. 最终异地备份目的地或 Windows 拉取策略；
7. 正式告警接收渠道；
8. 如启用自动翻译，需要供应商、费用限制、人工复核和数据条款。

用户已明确域名可以后续处理。因此当前可继续：

- 内部 HTTP/IP 验收；
- 本地网页和开发者工具测试；
- 界面和业务功能开发；
- 生产备份和监控代码准备。

但不能把当前 HTTP/IP 环境描述为满足正式微信发布或互联网生产安全要求。

---

## 13. 当前已知问题与验证状态

| 项目 | 当前状态 | 下一步 |
| --- | --- | --- |
| 本地 PostgreSQL | 已验证 healthy，使用 55432 | 保留 `compose.local.yml` |
| 本地 API | 已验证 `ready`，使用 18081 | 启动窗口保持运行 |
| 本地网页 | 已验证可打开，使用 4173 | 强制刷新查看最新 UI |
| 网页悬浮横向滚动条 | 代码和 CI 已通过 | 本地拉取最新提交后人工验收 |
| 小程序本机配置 | 已生成并验证 API 地址 | 不提交私有配置 |
| 小程序空白首页 | 已修复代码并通过 CI | 拉取 83a9f258 后清缓存重编译 |
| 微信开发者工具内部错误 | 错误发生于渲染层 Console 调用 `wx.*` | 使用菜单清缓存，不在 `top` Console 调用 |
| PR #3 运维脚本 | 代码和 CI 已通过 | 生产安装 systemd 前需 SSH 验证 |
| 异地备份到当前电脑 | 架构可行 | Windows 拉取脚本尚未入库 |
| PR #4 生产部署 | 尚未完成 | 明确授权后按不可变 Release 发布 |
| 域名/HTTPS | 延后 | 正式发布前必须完成 |

---

## 14. 建议的下一步顺序

1. 当前电脑拉取 `83a9f258...`；
2. 微信开发者工具完全关闭后重新导入；
3. 清除全部缓存并从 `pages/login/index` 编译；
4. 验证登录、任务空态、PO 查询和完整进度；
5. 浏览器验证完整进度悬浮横向滚动条；
6. 修复本地发现的问题并再次运行 `pnpm check`；
7. 决定是否把当前电脑拉取备份脚本加入 PR #4 或新建 PR #5；
8. 明确生产部署授权；
9. 部署前生成并验证备份；
10. 发布 `83a9f258...` 或后续经过验证的提交；
11. 安装并启用 PR #3 的 systemd 定时任务；
12. 形成新的生产部署验证记录；
13. 后续再处理域名、HTTPS、微信体验版和正式发布。

---

## 15. 日常开发规则

1. 开始前运行 `git status`、`git pull --ff-only`；
2. 新功能从最新正确基线创建 `codex/<topic>`；
3. 不直接修改已部署迁移，数据库变化新增前向迁移；
4. 业务规则优先放在 contracts/domain/repository，不在网页和小程序重复实现；
5. 客户、PO、文件和生成批次保持显式隔离；
6. 导入、取消、修改、回导和文件生成保留审计；
7. 修改后运行完整 `pnpm check`；
8. 等待 GitHub CI 成功；
9. 不使用 `git reset --hard`、不覆盖未知修改；
10. 不把“工具内部警告”直接当成业务代码错误，先确认错误层、请求地址和 API 日志。

---

## 16. 关键文档阅读顺序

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

## 17. 交接完成检查表

- [ ] 能访问 GitHub 仓库；
- [ ] 能拉取 `codex/po-readability`；
- [ ] 当前提交与本文一致；
- [ ] `pnpm install --frozen-lockfile` 成功；
- [ ] PostgreSQL healthy；
- [ ] `pnpm build` 成功；
- [ ] API 健康检查为 `ready`；
- [ ] Worker 启动成功；
- [ ] 网页可以登录；
- [ ] 完整进度横向滚动条可用；
- [ ] 小程序进入登录页；
- [ ] 小程序可登录并读取任务/空态；
- [ ] 拥有自己的服务器 SSH 密钥；
- [ ] 知道生产与本地环境的区别；
- [ ] 知道 PR 堆叠顺序；
- [ ] 知道 PR #3/#4 尚未确认生产部署；
- [ ] 敏感信息通过安全渠道单独交接；
- [ ] 不把真实客户文件和数据库备份提交到 Git。
