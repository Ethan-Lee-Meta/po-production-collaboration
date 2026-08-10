# 运行故障查看与处理

正式或预览环境出现问题时，按以下顺序检查：

1. 管理员登录网页端，进入“后台管理 → 统一操作日志”。
2. 将“操作类型”筛选为“客户端故障”，可再按“来源”选择网页或小程序。
3. 记录故障行中的请求编号、时间、账号、页面和错误摘要。
4. 在服务器上按请求编号检索 API 日志；Worker 任务失败则同时检查 Worker 日志。

```bash
cd /etc/po-flow
docker compose --env-file compose.env -f compose.yml logs --since=2h api worker
```

API 的未处理异常会写入结构化容器日志。网页和小程序在用户已登录时会上报运行异常、未处理 Promise 异常和网络失败，并写入 `audit_events`，操作类型为 `runtime.client_error`。上报接口要求有效会话、CSRF（Cookie 会话）并限制为每分钟 10 次。

客户端上报只接受限长的错误类型、摘要、堆栈、页面、版本和发生时间；密码、令牌、Cookie、Authorization 等凭据样式会在客户端脱敏，服务端也不会把请求凭据写入审计记录。

生产 Compose 对 PostgreSQL、API、Worker 和 ClamAV 使用 Docker `json-file` 日志轮转：单文件 10 MB，最多 3 个文件。客户端故障审计属于数据库持久数据，随正式备份与恢复流程保留。

如果故障持续发生：

- 先用请求编号关联客户端记录与 API 日志。
- 确认 API、数据库和 Worker 健康检查。
- 对可复现问题记录账号角色、页面、操作步骤和发生时间，不要提交密码或访问令牌。
- 修复必须经过 `verify`、`production-image` 和 `recovery-evidence` 后再部署。
