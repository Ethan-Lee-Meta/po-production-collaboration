# PO 导入、生产节点总览与进度表导出部署验证

## 发布信息

- 日期：2026-08-03
- 服务器：`47.120.61.170`
- Git 分支：`codex/global-po-import`
- 应用提交：`581b517d6313a054202fa2460e0f6391df778136`
- Draft PR：`https://github.com/Ethan-Lee-Meta/po-production-collaboration/pull/2`
- Release：`/srv/po-flow/releases/581b517d6313`
- 镜像：`po-flow:581b517d6313`
- 镜像 ID：`sha256:1e8c44d532144deb70ca682e07407e222f743cadf69ae30cbd20fcd50a1284d8`
- 正式网页：`http://47.120.61.170/`
- 部署前备份：`/srv/po-flow/backups/20260803T074406Z`

备份中的数据库 dump 和文件存储归档均通过 `SHA256SUMS` 校验。部署未传入管理员密码，也未读取生产环境文件、数据库备份、SSH 私钥内容或客户原始 PO。

## 本次范围

- `orderDate` 和 `exFactoryDate` 不再阻止 PO 导入，可在导入后补填。
- NEXT 的月日型出厂日期按上传年份推断；11、12 月上传且日期落在次年 1、2 月时自动使用下一年，其余使用当年。
- 导入成功后默认激活生产流程，不再停留在等待人工核对状态。
- 批量导入预览以可编辑表格展示识别到的 PO 字段，并展示只读附加信息和图片预留位。
- PO 详情可修改日期、币种、单价等完整信息，所有 PO 展示位置保留图片区域。
- 生产总览修复长客户代码重叠，并新增 12 个生产节点的表格总览。
- 客户进度工作簿除款式描述和备注外居中，非空单元格带边框，列宽按内容适配，并在 `F2` 冻结窗格。
- Web 和 Worker 清理脚本支持 Windows 与 Linux，保证本地和 CI 构建一致。

## 自动验证与 GitHub CI

- 完整 `pnpm check` 通过，包括 format、Biome lint、TypeScript typecheck、自动化测试和生产 build。
- API 导入数据库集成测试 7 项通过。
- 本地浏览器验证批量 PO 可编辑预览、缺失日期仍可导入、生产总览无重叠、12 节点表格和图片预留位，控制台无错误。
- 客户与内部进度工作簿均完成真实生成、读取和三张工作表渲染检查。
- GitHub push CI 与 Draft PR CI 均通过，对应运行 `30794570104` 和 `30794568157`。

## 镜像构建与一致性

- 服务器完整 Docker 构建在访问 Docker Hub 固定 Node 基础镜像元数据时超时，失败发生在生产切换前，旧 Release 始终保持在线。
- 使用上一已验证镜像 `po-flow:0fb565d0849b` 作为只读基础，只替换本次质量门禁生成的 API、Worker、Web、contracts、database、document-engine 和 po-parsers 产物。
- 新镜像保持 `USER=node`、空 `ENTRYPOINT` 和 `CMD=["node","dist/server.js"]`；Worker 继续由 Compose 覆盖为自己的入口命令。
- API、Worker、Web、迁移、文档引擎和 NEXT 解析器等 8 组关键产物的 SHA-256 与本地构建完全一致。

## 线上验证

- 部署脚本返回 `Deployment healthy: po-flow:581b517d6313`，数据库迁移随 API 启动完成。
- `/srv/po-flow/current` 指向 `/srv/po-flow/releases/581b517d6313`。
- API 与 Worker 均运行 `po-flow:581b517d6313`，API 为 healthy，两个容器重启计数均为 0。
- PostgreSQL 17 保持 healthy，重启计数为 0，持久数据未重建或清空。
- 数据库确认 `purchase_orders.order_date` 与 `purchase_orders.ex_factory_date` 均为可空字段。
- 直连和公网 `GET /api/v1/health/ready` 均返回 ready，database 与 storage 均为 ready；公网首页返回 200。
- API 仅监听 `127.0.0.1:8080`，PostgreSQL 未映射宿主端口，公网由 Nginx 80 端口提供访问。
- Nginx 配置检查成功；线上 `assets/main.js` SHA-256 与本地生产构建一致。

## 外部前提

- 当前 IP 地址仍使用 HTTP，只适合作为内部验收环境；正式录入客户数据前应配置已备案域名、HTTPS 和生产模式安全 Cookie。
- 新客户或 PO 版式仍需要脱敏样本和解析器测试后才能加入自动识别。
- 生产备份目前仍保存在服务器本机，需要配置加密异地备份、保留策略和恢复演练。
- 微信小程序正式发布仍需要 AppID、已备案 HTTPS 域名、合法域名配置和开发者权限。
