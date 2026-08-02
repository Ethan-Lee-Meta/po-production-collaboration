# 正式网页与微信小程序部署验证

## 发布信息

- 日期：2026-08-02
- 服务器：`47.120.61.170`
- Release：`9a36044adfd9`
- 镜像：`po-flow:9a36044adfd9`
- 正式网页：`http://47.120.61.170/`
- 完整进度：`http://47.120.61.170/#progress`
- 部署前备份：`/srv/po-flow/backups/20260802T012752Z`

镜像在本地按 `linux/amd64` 构建后通过 SSH 加载。部署脚本从同一镜像提取网页产物，并在 API、Worker 和 Nginx 验证全部通过后切换 release。

## 自动验证

完整检查通过：

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

- 格式检查、Biome lint、全部 TypeScript typecheck 和 build 通过。
- Database：19 个测试通过。
- API：30 个测试通过。
- Web：5 个测试通过。
- Miniapp：5 个测试通过。
- Contracts、domain、storage、parser 和 worker 测试全部通过。
- 微信开发者工具实际导入并编译，Errors 为 0，Issues 为 0。

## 网页验收

- 使用正式流程角色账号完成线上登录。
- 总览、PO 管理、完整进度、PO 导入和文件中心均从真实 API 读取。
- 完整进度提供客户、PO 状态、节点状态、出货日期和关键词筛选。
- 单个 PO 可查看 12 个节点与原 V3 表全部 53 个状态字段。
- 内部进度 CSV 按筛选范围导出，一张 PO 一行，包含 12 个节点状态、放行数量和 53 个明细状态。
- 1440px 桌面布局和 390px 手机布局完成浏览器验收，手机宽度无横向溢出。
- 浏览器控制台无 error 或 warning。

## 服务验收

- `/api/v1/health/ready` 返回 ready，数据库和文件存储均 ready。
- PostgreSQL、API 和 Worker 容器运行正常，API health 为 healthy。
- API 继续只绑定 `127.0.0.1:8080`，公网只能通过 Nginx 访问。
- Nginx 配置验证通过，`current` 指向 `9a36044adfd9`。
- 部署前数据库与文件备份均通过 SHA-256 校验。

## 微信发布前提

原生工程位于 `apps/miniapp`，已完成登录、本人任务、全角色动态字段更新、PO 查询、12 节点/53 字段完整进度和特殊工序决定。当前仍使用 `touristappid` 和 HTTP 调试地址；提交微信审核前必须配置正式 AppID、已备案 HTTPS 域名、微信后台 request 合法域名和开发者权限。

## 后续业务范围

客户专用 PDF/XLSX 解析器、客户进度 Excel 的 Comments 轮次、商业发票、装箱单、清关发票、毛料计算表和原始 PO ZIP 仍是后续生成器工作，不应标记为已完成。
