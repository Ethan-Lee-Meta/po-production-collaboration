# 生产就绪与上线门禁

更新日期：2026-08-09（UTC+8）

本文是当前生产上线的唯一状态口径。历史服务器验证记录保留在
docs/operations/deployment.md，但不能据此推断当前 main 已上线。

## 当前事实

- 正式主线是 main@3767eba9151e1c79e57803574e9384b948cc1a87。
- 合并后的 CI Run #1154 已通过代码质量、真实 PostgreSQL 集成、正式小程序发布包、生产镜像和容器冒烟验证。
- CI 通过只证明仓库提交可构建、可测试；它不代表生产服务器、DNS、TLS、微信后台或异地备份已经配置。
- 本仓库的部署脚本现在要求 HTTPS 公网域名、匹配且七天内不过期的证书、/etc/po-flow/api.env 和 /etc/po-flow/compose.env。缺少任一项会在切流前失败。
- 本次代码审查和加固没有执行生产部署，也没有修改生产服务器数据。
- `codex/production-hardening` 分支已新增客户资料工作台、导入候选审核和文件生成资料快照；截至本文更新仍未创建 PR、未合并 main、未部署生产。
- 同一分支现已加入迁移 `0017_security_runtime`、持久登录限流、8 小时/30 天会话、密码和账号生命周期、上传隔离与 ClamAV、异步批注导入、Worker fencing/心跳、保留期维护、依赖审计及隔离浏览器 E2E。它们仍需 PR 完整 CI 和生产副本演练，不能按本地测试推断已上线。

## 上线前必须完成的外部条件

1. 为正式域名配置 DNS、备案和防火墙；仅开放 SSH、HTTP 与 HTTPS，API 8080 和 PostgreSQL 不对公网暴露。
2. 将完整链证书和私钥以 root 可读权限放到：

       /etc/po-flow/tls/fullchain.pem
       /etc/po-flow/tls/privkey.pem

   证书 SAN 必须覆盖 PUBLIC_ORIGIN 的主机名，并建立续期与续期后 reload 的运维流程。
3. 从 infra/docker/api.env.production.example 创建 /etc/po-flow/api.env，并设置为 0600。真实数据库密码仅写入 /etc/po-flow/compose.env 的 POSTGRES_PASSWORD，同样为 0600；密码可使用 URI 保留字符（例如 at 符号、冒号、斜杠、井号和百分号），无需手工 URL 编码。
4. 在目标服务器确认 CPU 架构为 Linux X64，并确认 Docker Engine、Docker Compose v2（docker compose）、Nginx、OpenSSL、curl 和 systemd 可用；生产镜像、固定摘要的 ClamAV 镜像和部署脚本依赖这些条件。
   同时确认至少可为 ClamAV 分配 1 GiB 内存，并允许其获取和更新病毒库；`/srv/po-flow/clamav` 必须可持久写入。
5. 在目标服务器先执行备份完整性校验和隔离恢复演练；恢复演练必须同时验证数据库引用的文件存储对象。
6. 配置加密异地备份、定时 health check 和实际告警渠道。仓库不能替代 webhook、邮箱或短信接收方的选择。
7. 为正式小程序配置真实 AppID、合法 HTTPS 域名、服务器端 AppSecret 和微信后台验收；这些秘密不得进入 Git。
8. 在与生产同版本的副本环境演练迁移、登录、上传、Worker、文件下载和回滚。
9. 对 `0016_customer_master_data.sql` 和 `0017_security_runtime.sql` 演练向前迁移，并验收客户资料、旧文件快照、原有账号/会话、任务和审计历史不丢失。
10. 验收普通会话 8 小时、记住设备 30 天、首次改密、停用/启用、重置密码、撤销会话和最后管理员保护；本方案不使用短信验证码。

## 首次部署与常规部署

发布目录必须是不可变的提交目录，镜像必须包含相同的 OCI revision 标签。部署脚本会比对镜像、release SHA、证书、Nginx、API、Worker 和网页资源。

首次部署需要显式同步参考数据并按需创建管理员：

    PO_FLOW_INITIALIZE_REFERENCE_DATA=true ADMIN_PASSWORD=replace-with-a-strong-secret /srv/po-flow/releases/commit-sha/infra/scripts/deploy.sh /srv/po-flow/releases/commit-sha po-flow:commit-sha

API 正常启动始终只执行迁移。后续发布只有在发布说明明确包含系统管理的角色、权限或工作流定义更新时，才应在完成备份后设置 `PO_FLOW_INITIALIZE_REFERENCE_DATA=true`。客户、文档模板和受支持的翻译词条属于管理员管理数据，同步只补缺失记录，不覆盖现有编辑；角色权限和工作流结构属于系统管理数据，可在显式同步时按版本推进。

部署脚本会先等待 PostgreSQL 和 ClamAV 健康，再启动 API；只有 API readiness 和 Worker 数据库心跳都通过后才切换 Nginx 与 current 链接。它会把已经验证的 `PUBLIC_ORIGIN` 主机名渲染进 Nginx 配置。未知 HTTP Host 和 TLS SNI 会被拒绝，HTTP 只重定向到固定正式域名。HSTS 当前不包含 `includeSubDomains`；只有完成全部子域名 HTTPS 清点后才能另行启用。

部署后至少核对：

    curl --fail https://<production-host>/api/v1/health/ready
    docker compose --env-file /etc/po-flow/compose.env -f /srv/po-flow/current/infra/docker/compose.prod.yml ps
    docker compose --env-file /etc/po-flow/compose.env -f /srv/po-flow/current/infra/docker/compose.prod.yml exec -T worker node /opt/po-flow-worker/dist/healthcheck.js --operations
    systemctl --failed

## 回滚边界

部署失败时脚本会尝试恢复上一版 API、Worker、Nginx 配置和 /srv/po-flow/current 链接。数据库迁移不会自动反向执行，因此所有迁移必须保持向前兼容；需要数据库回退时，按恢复演练流程从已验证备份恢复，而不是直接删除迁移或数据目录。

客户资料的业务回滚采用停用错误资料、恢复正确默认项并记录原因，不删除审计历史。已经排队的发票、装箱单和清关文件使用冻结快照，不受后续客户资料变更影响。详细流程见 [customer-master-data.md](customer-master-data.md)。

## GitHub 变更治理

- 日常开发分支创建 PR 后只执行一次完整 CI；codex/** 分支 push 不再重复占用唯一 Runner。
- 自托管 Runner 仅执行仓库内 PR 或受信任 push，fork PR 会被跳过，避免未受信任代码进入持久 Runner。
- 当前 GitHub 计划不允许为该私有仓库通过 API 启用 branch protection（返回升级计划或公开仓库的限制）。仓库管理员需要在可用计划下人工启用：禁止直接推送 main、至少一名审查者、要求 CI 成功和线性历史；在此之前以人工合并政策作为临时控制。

## 明确未完成事项

下列事项需要真实外部权限或操作，不能因仓库代码完成而标记为已完成：

- 正式服务器部署与运行验收；
- 域名、TLS 证书签发及续期；
- 生产微信凭据、合法域名和真机验收；
- 加密异地备份的远端账户与告警接收渠道；
- GitHub 计划升级或等效的主分支保护措施。
