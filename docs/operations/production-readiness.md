# 生产就绪与上线门禁

更新日期：2026-08-10（UTC+8）

本文是当前生产上线的唯一状态口径。历史服务器验证记录保留在
[deployment.md](deployment.md)，但不能据此推断当前 main 或候选分支已上线。

## 当前事实

- GitHub main 为 `edd49e451368be52a0ee8f0d50d7347034817bd4`，即 PR #43 合并提交；合并后 CI 已通过。
- 当前候选分支为 `codex/production-strong-gates`，候选 PR #44 已创建；其实时 CI 状态以 GitHub 为准，尚未合并 main、未部署生产。
- 候选分支的本机证据包括全仓检查、迁移策略、Drizzle 元数据、安全审计、生产镜像、真实 PostgreSQL 备份恢复往返和 7 个 Playwright 流程。详见 [本地验证记录](2026-08-10-production-strong-gates-local-verification.md)。
- CI/本机通过只证明提交可构建、可测试；不代表生产服务器、DNS、TLS、微信后台、异地备份或告警已经配置。
- 本轮操作没有连接或修改生产服务器。

## 强制门禁顺序

生产部署只能由 `infra/scripts/deploy.sh` 执行，顺序固定为：

1. 校验 release 目录、镜像 OCI revision、HTTPS 域名、TLS 证书/私钥和 Nginx 模板。
2. 校验数据库已应用迁移与目标 release 的不可变迁移策略和兼容范围。
3. 写入只读维护标记；API 拒绝新写入，Worker 完成当前任务后不再领取任务。
4. 等待 API 活跃写入、Worker 当前任务和数据库事务全部排空。
5. 创建新的数据库/存储联合备份，校验 manifest、门禁报告、SHA-256、dump、归档路径和数据库引用文件。
6. 在隔离 PostgreSQL 和临时存储中恢复该备份，核对持久表、用户、审计、文件引用并签发七天恢复凭证。
7. 显式执行向前迁移；生产 API/Worker 本身只验证迁移，不自动迁移。
8. 验证 API、Worker、PostgreSQL、存储、Web、Nginx、TLS 和 release 版本。
9. 写入数据库审计与脱敏门禁状态，最后才清除维护标记。

任一步失败即停止。若旧 release 与迁移后的数据库仍兼容，脚本尝试恢复旧 API/Worker/Web，数据库迁移保留；若不兼容、元数据缺失或回滚健康检查失败，服务停止且维护标记保留，等待人工恢复。

仓库没有“跳过备份”“跳过恢复演练”或“强制清除维护”的紧急绕过开关。紧急处理仍必须保留数据，选择兼容 release 或从已验证备份恢复到干净环境。

## 上线前外部条件

1. 正式域名已配置 DNS、备案和防火墙；公网只开放 SSH、HTTP、HTTPS，API 8080 与 PostgreSQL 不暴露。
2. `/etc/po-flow/tls/fullchain.pem` 和 `privkey.pem` 匹配正式域名、剩余有效期超过七天，并建立续期/reload 流程。
3. `/etc/po-flow/api.env` 与 `/etc/po-flow/compose.env` 均为 root 所有、`0600`。数据库密码只放 `POSTGRES_PASSWORD`，可包含 `@ : / ? # %`。
4. Linux X64 服务器已安装 Docker Engine、Compose v2、Nginx、OpenSSL、curl、GNU coreutils、`flock`、`age`、systemd；ClamAV 至少可用 1 GiB 内存。
5. `/srv/po-flow/postgres`、`storage`、`control`、`backups`、`exports`、`clamav` 与 `releases` 已按 [部署文档](deployment.md) 分开并限制权限。
6. 已配置离线保管的 age 私钥、加密异地备份、定时健康检查和实际告警接收渠道。
7. 正式小程序 AppID、合法 HTTPS 域名、服务端 AppSecret、人员绑定流程和真机验收完成；秘密不进入 Git。
8. 在生产副本上演练迁移、登录、上传、Worker、文件下载、兼容回滚和干净环境导入。
9. GitHub main 启用禁止直接推送、审查、必须 CI 成功等保护；若当前计划不支持，保留书面人工合并控制。

## 首次环境与旧环境采用

首次全新安装必须确认 PostgreSQL 和存储都为空，再执行：

```bash
bash /srv/po-flow/releases/<sha>/infra/scripts/prepare-environment.sh \
  initialize /srv/po-flow/releases/<sha> po-flow:<sha> \
  release-operator "Initialize empty verified production environment"
```

旧生产环境升级到身份门禁前，先用旧流程分别备份数据库和文件存储并校验。确认数据库引用文件无缺失后执行：

```bash
CONFIRM_EXISTING_ENVIRONMENT_BACKUP=true \
bash /srv/po-flow/releases/<sha>/infra/scripts/prepare-environment.sh \
  adopt /srv/po-flow/releases/<sha> po-flow:<sha> \
  release-operator "Adopt backed up existing production environment"
```

`initialize` 只接受完全空白目标；`adopt` 会显式迁移旧数据库并拒绝缺失存储文件、已有身份或环境不一致。两者都不会同步参考数据或创建管理员。

环境准备完成后，先执行参考数据 dry-run；确认差异后再 `--apply`。管理员只通过一次性 root 命令创建，密码不得写入环境示例、Compose、日志或 Git。详见 [部署文档](deployment.md)。

## 发布、回滚与灾难恢复判断

- 正常发布：运行完整 `deploy.sh`，不得手工 `docker compose up api worker` 代替。
- 发布前失败：若尚未迁移/激活，旧 release 保持运行，脚本清除本次维护标记。
- 迁移后失败且旧版兼容：尝试兼容回滚，保留向前迁移与审计。
- 迁移后失败且旧版不兼容：停止 API/Worker、保留维护状态；部署修复版，或把加密备份导入全新隔离环境后切换。
- 数据损坏/服务器重建：不要覆盖原目录；在 `/srv/po-flow/import-targets/<environment>` 和全新 PostgreSQL 容器中执行干净导入，验收后再安排切换。

## 管理员页面解释

“后台管理 → 备份与恢复”只显示脱敏摘要：

- `就绪`：最近备份未超过配置时效，文件数量一致，恢复凭证匹配最近备份且未过期。
- `需要留意`：恢复证据有效，但系统处于维护等非阻断状态。
- `已阻止/不可用`：备份缺失/过期/不一致、恢复凭证无效、环境身份不符或最近门禁失败。

页面不会显示服务器路径、dump、密钥、原始门禁报告，也不提供下载/导入/导出按钮。真正的备份操作只允许 root 在服务器执行。

## 明确未完成

- 候选 PR #44 的 GitHub 完整 CI、人工审查与 main 合并；
- 正式服务器发布及强门禁首次采用；
- 域名/TLS 证书签发与续期；
- 真实微信凭据、人员绑定和真机验收；
- 加密异地备份远端与实际告警渠道；
- main 分支保护或等效治理。
