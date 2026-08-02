# PO 导入与进度工作簿部署验证

## 发布信息

- 日期：2026-08-02
- 服务器：`47.120.61.170`
- Git 分支：`codex/production-foundation`
- Release：`0938e112c086`
- 镜像：`po-flow:0938e112c086`
- 正式网页：`http://47.120.61.170/`
- 部署前备份：`/srv/po-flow/backups/20260802T041213Z`

部署使用服务器现有 Node 22 运行时作为缓存基础镜像，构建前会显式清理旧应用目录。Dockerfile 默认仍固定使用官方 Node 镜像摘要。新镜像完成编译后，由部署脚本依次验证 PostgreSQL、API、Worker 和 Nginx，全部健康后再切换 `current` 软链接。

## 本次范围

- Boohoo 集团、Jaded London、Urban Outfitters 和 NEXT PDF/XLSX 解析器。
- 单文件多 PO 解析、人工复核、中文字段确认、原子入库和文件 SHA-256 重复拦截。
- 同客户同合同号再次导入创建 PO 新版本，同时保留 K 批号、生产状态和取消状态。
- 内部完整进度 XLSX：PO 基础字段、12 个节点、53 个 V3 小状态和状态明细。
- 单客户进度 XLSX：固定客户沟通列、进度摘要、历史 Comments 和新的空白 Comments 列。
- Comments 回导：导出批次/客户/PO/版本校验、追加轮次和相同文件幂等拦截。
- 文件中心筛选、异步生成、生成历史、下载和 Comments 回导界面。

## 自动验证

以下完整检查通过：

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

- 119 个自动化测试通过：Web 5、Contracts 5、Domain 28、Storage 7、Parser 10、Document Engine 2、Database 19、API 34、Worker 4、Miniapp 5。
- 格式检查、Biome lint、全部 TypeScript typecheck 和生产 build 通过。
- GitHub push CI 和 Draft PR CI 通过。
- 真实客户样本完成只读解析验证；样本文件未提交 Git。

## 线上验证

- `GET /api/v1/health/ready` 返回 `ready`，database 与 storage 均为 `ready`。
- API 容器为 `healthy`，Worker 和 PostgreSQL 正常运行，日志无启动错误。
- API 端口继续只映射到 `127.0.0.1:8080`，公网通过 Nginx 访问。
- `/srv/po-flow/current` 指向 `/srv/po-flow/releases/0938e112c086`。
- 数据库共应用 9 个迁移，`internal-progress-v1` 和 `customer-progress-v1` 模板已激活。
- 未修改任何生产账号密码；浏览器完成公开登录页加载检查，登录后功能由 API 集成测试和既有正式账号验收覆盖。

## 未完成范围

- 商业发票、装箱单、清关发票、毛料计算表和原始 PO ZIP 仅有扩展入口，正式模板与生成器未实现。
- 中文描述和颜色当前要求管理员在导入复核时确认，未接入自动翻译供应商。
- 微信小程序代码已覆盖全部角色，但公开发布仍需要正式 AppID、已备案 HTTPS 域名、微信 request 合法域名和开发者权限。
