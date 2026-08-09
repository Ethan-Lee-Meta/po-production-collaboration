# 生产部署

> 当前状态（2026-08-10）：历史服务器记录只证明当时的 staging release；当前 main 和 `codex/production-strong-gates` 均没有最新生产部署证据。

上线前先完成 [生产就绪门禁](production-readiness.md) 和 [备份恢复手册](backup-monitoring-and-restore.md)。

## 目录与权限边界

| 路径 | 内容 | 建议所有者/权限 |
| --- | --- | --- |
| `/srv/po-flow/releases/<sha>` | 不可变代码与 Web 资源 | root，内容只读 |
| `/srv/po-flow/current` | 当前 release 符号链接 | root |
| `/srv/po-flow/postgres` | PostgreSQL 数据目录 | PostgreSQL 容器用户 |
| `/srv/po-flow/storage` | PO、图片、生成文件和环境身份 | runtime UID/GID，`0750` |
| `/srv/po-flow/control` | 维护标记、锁、脱敏目录、报告和恢复凭证 | root:runtime，`0750` |
| `/srv/po-flow/backups` | 不可变联合备份 | root，`0700` |
| `/srv/po-flow/exports` | age 加密可携备份 | root，`0700` |
| `/srv/po-flow/import-targets` | 干净恢复目标 | root，`0700` |
| `/srv/po-flow/clamav` | 病毒库 | ClamAV 容器用户 |
| `/etc/po-flow` | 环境、TLS、离线恢复密钥临时挂载点 | root，敏感文件 `0600` |

代码、数据库、业务文件、控制状态和备份必须物理分离。不得把数据库或存储放进 release 目录，也不得在发布时递归覆盖 `/srv/po-flow`。

## 首次初始化或旧环境采用

先安装 release、拉取带相同 OCI revision 的镜像，并创建 `/etc/po-flow/api.env`、`compose.env`。全新空环境执行：

```bash
bash /srv/po-flow/releases/<sha>/infra/scripts/prepare-environment.sh \
  initialize /srv/po-flow/releases/<sha> po-flow:<sha> \
  release-operator "Initialize empty verified production environment"
```

已有数据的旧环境必须先用原有可用方法联合备份数据库和存储、校验引用文件，然后执行：

```bash
CONFIRM_EXISTING_ENVIRONMENT_BACKUP=true \
bash /srv/po-flow/releases/<sha>/infra/scripts/prepare-environment.sh \
  adopt /srv/po-flow/releases/<sha> po-flow:<sha> \
  release-operator "Adopt backed up existing production environment"
```

缺文件、已有身份、环境不符或未知迁移都会失败关闭。环境身份创建后，API/Worker 的生产启动只执行身份与迁移验证。

## 显式参考数据与管理员

先 dry-run：

```bash
APP_IMAGE=po-flow:<sha> RELEASE_SHA=<sha> \
docker compose --env-file /etc/po-flow/compose.env \
  -f /srv/po-flow/releases/<sha>/infra/docker/compose.prod.yml \
  run --rm --no-deps -T api node dist/cli/sync-reference-data.js \
  --operator release-operator --reason "Review reference release changes"
```

审查输出后，只有确实需要本 release 的角色、权限或工作流更新时才增加 `--apply`。管理员维护的客户、模板和翻译现有值不会被覆盖；普通启动永不执行该同步。

首次管理员使用一次性 root 命令创建，并通过进程环境传入强密码。命令结束后清除 shell 历史中的敏感内容；密码不进入 Compose、Git 或日志。生产不使用短信验证码，普通会话 8 小时，“记住此设备”最长 30 天。

## 强门禁部署

```bash
PO_FLOW_DEPLOY_OPERATOR=release-operator \
PO_FLOW_DEPLOY_REASON="Approved production release with verified recovery" \
bash /srv/po-flow/releases/<sha>/infra/scripts/deploy.sh \
  /srv/po-flow/releases/<sha> po-flow:<sha>
```

脚本依次执行兼容性预检、维护排空、新备份、隔离恢复/凭证、显式迁移、API/Worker/Nginx/TLS/Web 健康和审计。不得用手工 `docker compose up` 代替。

生产数据库密码只存在 `/etc/po-flow/compose.env` 的 `POSTGRES_PASSWORD`，API/Worker 使用原始组件安全构造连接串，支持 `@ : / ? # %`。上传在晋升前必须通过结构检查和 ClamAV；扫描器不可用时失败关闭。

## 部署后验证

```bash
curl --fail https://<production-host>/api/v1/health/ready
docker compose --env-file /etc/po-flow/compose.env \
  -f /srv/po-flow/current/infra/docker/compose.prod.yml ps
docker compose --env-file /etc/po-flow/compose.env \
  -f /srv/po-flow/current/infra/docker/compose.prod.yml exec -T worker \
  node /opt/po-flow-worker/dist/healthcheck.js --operations
bash /srv/po-flow/current/infra/scripts/health-check.sh
nginx -t
ss -lntp
ufw status verbose
```

确认管理员“备份与恢复”显示就绪，`/srv/po-flow/control/maintenance.json` 不存在，最近 deployment gate 为 succeeded。该页面仅是状态摘要，原始备份仍由 root 管理。

## 回滚

脚本仅在旧 release 声明兼容当前数据库迁移链时尝试回滚应用/Web；迁移不会反向删除。若不兼容，API/Worker 停止且维护状态保留。此时应部署兼容修复版，或按恢复手册导入新环境，不得删除迁移记录、直接恢复旧 volume 或强行清除维护标记。

## 历史证据边界

2026-08-01 至 2026-08-04 的服务器部署记录保留在本目录的日期化验证文档，例如 [PO 导入与进度 UI 验证](2026-08-03-po-import-progress-ui-deployment-verification.md)。这些记录可用于理解旧服务器形态，但不能证明当前代码已上线，也不能替代本版身份、备份、恢复凭证和兼容回滚门禁。
