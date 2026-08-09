# 备份、监控与恢复

更新日期：2026-08-10（UTC+8）

所有生产命令在 Linux 服务器以 root 执行。真实数据库密码、age 私钥、rclone 配置、对象存储凭据不得进入 Git、日志或聊天。数据库 dump 单独存在并不构成可恢复备份；必须同时包含文件存储、manifest、门禁报告和校验和。

## 工具与文件

服务器需要 Docker/Compose、GNU `sha256sum`/`readlink`/`stat`、`flock`、tar、gzip、OpenSSL、curl、`age`，异地同步另需 rclone。

| 脚本 | 作用 |
| --- | --- |
| `backup.sh` | 维护排空后生成数据库/存储联合备份并原子发布 |
| `verify-backup.sh` | 校验必需文件、SHA-256、dump、归档安全、manifest 与门禁报告 |
| `restore-rehearsal.sh` | 在隔离 PostgreSQL/临时存储恢复并签发七天凭证 |
| `export-backup.sh` | 流式生成 age 加密可携备份，不落地明文 tar |
| `import-backup.sh` | 只导入完全空白的隔离数据库/存储目标并清除运行态 |
| `health-check.sh` | 检查服务、Worker、队列、磁盘、备份时效和 release |
| `offsite-backup.sh` | 同步至 rclone crypt remote 并执行 cryptcheck |

每个正式备份目录必须包含：

```text
database.dump
storage.tar.gz
manifest.json
gate-report.json
SHA256SUMS
```

manifest 记录环境/实例身份、release、迁移链、持久表计数、用户、审计、引用文件键和归档文件数。`sessions`、登录限流、jobs、Worker 心跳、幂等记录只属于运行态，备份保留表结构但排除其数据。

## 配置

```bash
install -m 0600 \
  /srv/po-flow/current/infra/systemd/operations.env.example \
  /etc/po-flow/operations.env
```

至少设置并复核：

```text
PO_FLOW_BACKUP_MAX_AGE_HOURS=36
PO_FLOW_BACKUP_RETENTION_DAYS=14
PO_FLOW_DRAIN_TIMEOUT_SECONDS=180
PO_FLOW_AGE_RECIPIENT=age1...
PO_FLOW_OFFSITE_REMOTE=po-flow-crypt:production-backups
```

age 私钥离线保管。`PO_FLOW_AGE_IDENTITY_FILE` 只在批准的恢复窗口临时挂载，权限必须为 `0400` 或 `0600`；日常备份/导出只需要公钥 recipient。

## 手工备份与验证

```bash
set -a
source /etc/po-flow/operations.env
set +a

bash /srv/po-flow/current/infra/scripts/backup.sh
latest=$(find /srv/po-flow/backups -mindepth 1 -maxdepth 1 -type d \
  -name '????????T??????Z-????????' -printf '%T@ %p\n' \
  | sort -n | tail -n 1 | cut -d' ' -f2-)
bash /srv/po-flow/current/infra/scripts/verify-backup.sh "$latest"
```

脚本只在全部验证通过后把隐藏临时目录原子改名为正式 backup ID。失败的临时集合不会成为“最近备份”，保留期清理也不会在未验证备份后执行。

## 隔离恢复演练与凭证

```bash
bash /srv/po-flow/current/infra/scripts/restore-rehearsal.sh "$latest"
```

演练使用无网络、有限资源的一次性 PostgreSQL，不挂载生产数据库目录。它恢复 dump/存储，核对 manifest 中每个持久表和引用文件，证明运行态为零，再清理临时目标。成功后在 `/srv/po-flow/control/receipts` 写入与 manifest hash、门禁报告 hash、环境、实例、schema 和 backup ID 绑定的凭证，七天后自动失效。

缺文件、计数不同、身份不同、schema 不同、报告篡改或凭证过期都会阻止部署。

## age 加密手工导出

```bash
PO_FLOW_AGE_RECIPIENT='age1...' \
bash /srv/po-flow/current/infra/scripts/export-backup.sh "$latest"
```

输出位于 `/srv/po-flow/exports/<backup-id>.tar.age`，并带独立 SHA-256 文件。导出先重新验证源备份，使用 `tar stdout | age` 流式加密，磁盘上不会生成明文 `.tar`。同一 backup ID 的导出不可覆盖。

把 `.tar.age`、其 SHA-256 文件和离线私钥分开保管；至少一个副本位于服务器故障域之外。

## 干净环境导入

导入不是原地恢复。先创建全新的 PostgreSQL 容器和 `/srv/po-flow/import-targets/<name>` 空目录，确认目标不是生产 PostgreSQL：

```bash
PO_FLOW_AGE_IDENTITY_FILE=/run/po-flow-recovery/recovery.agekey \
PO_FLOW_IMPORT_TARGET_ROOT=/srv/po-flow/import-targets/recovery-20260810 \
PO_FLOW_IMPORT_POSTGRES_CONTAINER=po-flow-import-postgres-1 \
PO_FLOW_IMPORT_POSTGRES_PASSWORD='<target-password>' \
bash /srv/po-flow/current/infra/scripts/import-backup.sh \
  --artifact /srv/po-flow/exports/<backup-id>.tar.age \
  --target-environment production \
  --operator recovery-operator \
  --reason "Approved clean environment disaster recovery" \
  --confirm-empty
```

导入会拒绝以下情况：目标目录非空、目标数据库已有任何业务表、目标就是生产容器、错误 age 密钥、错误 SHA-256、异常 tar 路径/链接、环境不匹配、dump 损坏、引用文件缺失或身份验证失败。

成功后：

- 持久业务数据、用户、密码哈希、审计日志、PO、客户资料与文件保留；
- sessions、登录限流、队列、租约、Worker 心跳与幂等运行态清除，所有用户需要重新登录；
- 写入 `system.backup_imported` 审计和 `import-ready.json`；
- 只有维护标记正确清除且 `verify-environment` 通过，目标才可进入后续切换验收。

切换前再次比较源 manifest 与目标持久计数/文件，启动 API/Worker 并验证 readiness、管理员登录、文件读取和审计查询。原环境保持只读，不立即删除。

## 定时任务与异地备份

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

默认健康检查每 15 分钟、备份每天 UTC 03:15、恢复演练每月第一个星期日 UTC 04:30。生产部署仍会在每次变更前额外创建新备份和恢复凭证，不能只依赖定时任务。

rclone 必须指向 `crypt` remote，配置文件为 root `0600`。首次运行 `offsite-backup.sh` 后，只有出现 `Encrypted offsite backup verified` 才算成功。仓库不自带邮件/短信/webhook 接收方，生产必须另行配置真实告警。

## 故障处理

- 备份失败：保持旧 release，不迁移；调查数据库/磁盘/引用文件。
- 恢复演练失败：该备份不可作为发布依据；不要手工伪造凭证。
- 部署或回滚失败且维护保留：不要删除 `maintenance.json`；修复兼容 release 或执行干净恢复。
- 服务器空间不足：先转移已验证且超过保留策略的备份；不得删除当前唯一可恢复集合。
- 私钥疑似泄露：轮换 age 密钥对，用新 recipient 重新导出并撤销旧私钥；数据库密码/会话也按事故流程轮换。

管理员 Web 页面只用于判断门禁是否就绪，不具备原始备份访问权。
