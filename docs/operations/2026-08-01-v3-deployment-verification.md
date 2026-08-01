# V3 全角色工作流部署验证

## 发布信息

- 日期：2026-08-01
- 服务器：`47.120.61.170`
- Release：`f5334e74d63f`
- 镜像：`po-flow:f5334e74d63f`
- 页面：`http://47.120.61.170/#mini`
- 部署前备份：`/srv/po-flow/backups/20260801T163240Z`

服务器访问 Docker Hub 超时，因此镜像在本地按 `linux/amd64` 构建后通过 SSH 加载；服务器只执行固定镜像部署，不改变 release 内容。

## 自动验证

本地完整命令通过：

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

覆盖结果：

- 格式和 Biome lint 通过。
- 所有 TypeScript 包 typecheck 和 build 通过。
- Database：19 个测试通过。
- API：30 个测试通过。
- Contracts、domain、storage、parser、worker 和 miniapp 测试全部通过。
- GitHub Draft PR #1 的 CI verify 通过。

## 生产验证

- `users=8`：Jeven 管理员加 7 位流程责任人。
- `assignments=7`：刘良、薛旺革、彭加伟、柯小君、洪总、唐德兵、Lisa 已绑定。
- `v3_fields=53`：数据库发布模板与工作簿字段数一致。
- 特殊工序 `front_required`、`back_required` 两列已迁移。
- 刘良和 Lisa 的小程序 Bearer 登录在线验证为 HTTP 200，角色分别为 `sales`、`shipping`。
- API 仅发布在 `127.0.0.1:8080`，公网经 Nginx 的 80 端口访问。

## 重启恢复

执行了服务器整机重启。恢复后：

- `/api/v1/health/ready` 返回 ready，数据库和文件存储均 ready。
- PostgreSQL、API、worker 容器自动运行，API health 为 healthy。
- Nginx 为 active，`current` 仍指向 `f5334e74d63f`。
- 线上 `#mini` 页面重新加载成功。

## 外部前提

原生微信小程序工程已在 `apps/miniapp`，但正式提交微信审核仍需要 AppID、已备案 HTTPS 域名、微信后台 request 合法域名和开发者授权。当前服务器仅有 IP/HTTP，因此只能用于开发者工具调试和网页预览，不能宣称已发布微信小程序。
