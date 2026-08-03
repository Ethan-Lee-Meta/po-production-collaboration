# 批量 PO 预览与直接导入部署验证

## 发布信息

- 日期：2026-08-03
- 服务器：`47.120.61.170`
- Git 分支：`codex/global-po-import`
- Git 提交：`0fb565d0849bfe31e8d5e11ac502f8cbe8b4b9ad`
- Draft PR：`https://github.com/Ethan-Lee-Meta/po-production-collaboration/pull/2`
- Release：`/srv/po-flow/releases/0fb565d0849b`
- 镜像：`po-flow:0fb565d0849b`
- 镜像 ID：`sha256:0e79e1aeedf34b16fc5828e6868f4415a92e3e694d742d4b89bfed85c9ecce64`
- 正式网页：`http://47.120.61.170/`
- 部署前备份：`/srv/po-flow/backups/20260803T041803Z`

部署前数据库 dump 和文件存储归档均已生成，`SHA256SUMS` 中的两个条目全部校验通过。部署没有传入管理员密码，也没有读取生产环境文件、数据库备份、SSH 私钥内容或客户原始 PO。

## 本次范围

- PO 导入支持一次选择或拖入多个 PDF/XLSX 文件。
- 每个文件独立显示上传、解析、待复核、可导入、已导入或失败状态；单个失败不会阻塞其余文件。
- 解析完成后直接预览客户、PO 号、款式/描述、颜色、数量、日期、目的地和价格等原始 PO 内容。
- 支持逐个导入，也支持“一键导入全部可导入 PO”。
- 客户继续由解析结果自动识别，不要求操作人员预先选择客户。
- 中文款式和中文颜色不再是导入前置条件；未提供时使用原始款式/描述和颜色入库。
- 只有真正缺少 PO 号、款式标识、数量等核心数据时才进入人工修正。

## 自动与浏览器验证

完整质量门禁通过：

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

- 149 个自动化测试通过；format、Biome lint、全部 TypeScript typecheck 和生产 build 通过。
- GitHub push CI 与 Draft PR CI 的 `verify` 均通过，对应运行 `30783914671` 和 `30783917748`。
- 本地真实浏览器使用两个合成 PDF 同时上传；两者均自动识别为 Wallis，逐文件展示解析状态和 PO 明细，并可直接批量导入。
- 导入后通过只读数据库查询确认两条 PO 记录、客户归属、原始描述/颜色回退和数量字段均正确。
- 浏览器控制台只有登录前预期的 `401`，登录后的批量导入流程无新增控制台错误。

## 镜像构建与一致性

- 服务器和本机的完整 Docker 构建都在 Corepack 下载 `pnpm` 时发生外网超时，失败发生在生产切换前，旧 Release 始终保持在线。
- 当前提交相对上一已验证镜像 `po-flow:69a632499c99` 没有任何 package manifest 或 `pnpm-lock.yaml` 变化。
- 因依赖完全未变，使用上一已验证镜像作为只读基础，只替换本次完整质量门禁生成的 contracts、database、po-parsers 和 Web 编译产物，构建 `linux/amd64` 增量生产镜像。
- 新镜像运行用户仍为 `node`；本机与服务器镜像 ID 完全一致。
- contracts imports、database import repository、po-parsers parser utils、Web main.js 和 styles.css 的 SHA-256 与本地编译产物逐项一致。
- Release 代码由提交 `0fb565d0849bfe31e8d5e11ac502f8cbe8b4b9ad` 的 Git archive 生成，与镜像标签和部署记录一一对应。

## 线上验证

- 项目部署脚本返回 `Deployment healthy: po-flow:0fb565d0849b`。
- `/srv/po-flow/current` 指向 `/srv/po-flow/releases/0fb565d0849b`。
- API 和 Worker 均运行镜像 `po-flow:0fb565d0849b`；API healthy，Worker 正常运行。
- PostgreSQL 17 容器保持 healthy，部署没有重建或清空持久数据。
- 直连 API 与公网 `GET /api/v1/health/ready` 均返回 `ready`，database 与 storage 为 `ready`。
- API 仅监听 `127.0.0.1:8080`，PostgreSQL 没有映射宿主机端口，公网由 Nginx 的 80 端口提供访问。
- Nginx 配置语法检查成功；公网首页返回 `200`。
- 公网 `assets/main.js` 长度为 108142 字节，并同时包含“批量导入原始 PO”和“导入全部可导入 PO”，确认新版网页资源已发布。

## 外部前提

- 当前 IP 地址仍使用 HTTP，只适合作为内部验收环境；正式录入客户数据前应配置已备案域名、HTTPS 和生产模式安全 Cookie。
- 自动客户识别依赖已支持客户格式中的稳定客户代码；新增客户或版式必须先补充脱敏样本与解析器测试。
- 生产备份目前仍保存在服务器本机，需要配置加密异地备份、保留策略和恢复演练。
- 微信小程序正式发布仍需要 AppID、已备案 HTTPS 域名、合法域名配置和开发者权限。
