# 备份、监控与恢复演练

本文覆盖不依赖备案域名的生产加固：本机备份完整性校验、加密异地备份、运行状态检查和隔离恢复演练。所有命令均在服务器以 root 执行；任何密码、rclone 配置和远端存储凭据都不得提交到 Git。

## 1. 提供的脚本

- `infra/scripts/backup.sh`：生成 PostgreSQL custom dump 和文件存储归档，写入 `SHA256SUMS`，校验成功后才执行保留期清理；配置异地远端后会继续同步。
- verify-backup.sh：校验 SHA-256、gzip/tar 可读性，拒绝脱离 storage/、绝对或回退路径的归档条目，并运行 pg_restore --list。
- `infra/scripts/offsite-backup.sh`：使用 root-only 的 rclone 配置同步到加密 `crypt` remote，并在上传后执行 `rclone cryptcheck`。
- `infra/scripts/health-check.sh`：检查 API readiness、PostgreSQL、API、Worker、ClamAV 容器、重启计数、Worker 心跳、队列积压、过期任务、死信、当前 release、磁盘使用率和备份时效。
- restore-rehearsal.sh：启动无网络、有限资源的临时 PostgreSQL 容器恢复备份，检查 public schema，并在临时目录验证数据库引用的每个存储对象均存在；不会连接生产数据库，也不会挂载生产 PostgreSQL 数据目录。

## 2. 服务器配置文件

复制示例配置并限制权限：

```bash
install -m 0600 \
  /srv/po-flow/current/infra/systemd/operations.env.example \
  /etc/po-flow/operations.env
```

默认建议：

```text
PO_FLOW_BACKUP_MAX_AGE_HOURS=36
PO_FLOW_DISK_USAGE_LIMIT=85
PO_FLOW_VERIFY_LATEST_BACKUP=0
QUEUE_DEPTH_LIMIT=100
DEAD_LETTER_LIMIT=0
```

`PO_FLOW_VERIFY_LATEST_BACKUP=0` 避免每 15 分钟重复读取整个备份；每日 `backup.sh` 已执行完整校验。需要临时深度检查时可设置为 `1` 后手动运行 health service。

## 3. 配置加密异地备份

安装 rclone 后，使用 `/etc/po-flow/rclone.conf` 创建两层 remote：

1. 底层对象存储 remote，例如 S3、阿里云 OSS 或其他兼容存储。
2. 位于底层 remote 之上的 `crypt` remote，启用文件名和文件内容加密。

配置文件只允许 root 读取：

```bash
chown root:root /etc/po-flow/rclone.conf
chmod 0600 /etc/po-flow/rclone.conf
```

在 `/etc/po-flow/operations.env` 中只写 crypt remote：

```text
PO_FLOW_OFFSITE_REMOTE=po-flow-crypt:production-backups
PO_FLOW_RCLONE_CONFIG=/etc/po-flow/rclone.conf
```

脚本会读取经过脱敏的 remote 配置并确认其 `type = crypt`；未加密的底层 remote 会被拒绝。rclone 的配置密码、对象存储密钥和 crypt 密码不得写入仓库、部署记录或聊天。

首次验证：

```bash
set -a
source /etc/po-flow/operations.env
set +a
bash /srv/po-flow/current/infra/scripts/offsite-backup.sh
```

只有出现 `Encrypted offsite backup verified` 才视为完成。

## 4. 安装 systemd 定时任务

```bash
install -m 0644 /srv/po-flow/current/infra/systemd/po-flow-*.service /etc/systemd/system/
install -m 0644 /srv/po-flow/current/infra/systemd/po-flow-*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now \
  po-flow-backup.timer \
  po-flow-health.timer \
  po-flow-restore-rehearsal.timer
systemctl list-timers 'po-flow-*'
```

默认时间：

- 健康检查：启动 5 分钟后开始，每 15 分钟一次。
- 备份：每天 UTC 03:15，另加最多 10 分钟随机延迟。
- 恢复演练：每月第一个星期日 UTC 04:30，另加最多 20 分钟随机延迟。

## 5. 手动验收

```bash
systemctl start po-flow-health.service
systemctl status --no-pager po-flow-health.service

systemctl start po-flow-backup.service
systemctl status --no-pager po-flow-backup.service

systemctl start po-flow-restore-rehearsal.service
systemctl status --no-pager po-flow-restore-rehearsal.service

journalctl -u po-flow-health.service -u po-flow-backup.service \
  -u po-flow-restore-rehearsal.service --since today --no-pager
```

还要确认：

```bash
latest=$(find /srv/po-flow/backups -mindepth 1 -maxdepth 1 -type d \
  -printf '%T@ %p\n' | sort -n | tail -n 1 | cut -d' ' -f2-)
bash /srv/po-flow/current/infra/scripts/verify-backup.sh "$latest"
```

## 6. 告警边界

健康检查失败时 systemd service 会进入 failed 状态并写入 journal，但仓库目前没有绑定邮件、短信或即时通讯告警渠道。正式告警需要用户选择接收渠道并通过 root-only 环境文件配置 webhook/token；这些凭据不得进入 Git。

在告警渠道完成前，至少每天检查：

```bash
systemctl --failed
systemctl list-timers 'po-flow-*'
journalctl -p warning --since yesterday --no-pager
```

## 7. 安全约束

- 恢复演练只使用临时容器，不得把生产 `/srv/po-flow/postgres` 挂载到演练容器。
- 恢复演练会拒绝 storage 归档中的异常路径、符号链接和其他非普通文件，不能只以数据库恢复成功作为备份可用的结论。
- 异地备份必须加密；远端配置文件权限必须为 `0600`。
- Worker 每 10 秒写入独立运行心跳；容器健康检查在 45 秒内未看到新心跳即失败。死信默认不自动删除，必须先调查并人工处理。
- 定期维护只分批删除已失效超过 30 天的会话、已过期幂等键和超过 90 天的 completed 任务；审计、正式业务记录和 dead-letter 任务不会自动删除。各存储命名空间的孤立文件保留至少 24 小时后才分批清理。
- 部署和备份不得传入或输出管理员密码、数据库密码、AppSecret、微信代码上传私钥或 SSH 私钥。
