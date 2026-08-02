# 业务文件与原始 PO 归档部署验证

## 发布信息

- 日期：2026-08-02
- 服务器：`47.120.61.170`
- Git 分支：`codex/production-foundation`
- Git 提交：`77b26ba`
- Release：`/srv/po-flow/releases/77b26ba2ff8c`
- 镜像：`po-flow:77b26ba2ff8c`
- 镜像 ID：`sha256:7bed10f89efefa869f10b675bd5a4041464f511726b5f89dc7465fcbf9484b7a`
- 正式网页：`http://47.120.61.170/`
- 部署前备份：`/srv/po-flow/backups/20260802T051555Z`

部署前数据库 dump、文件存储归档及 SHA-256 清单均已生成并校验。新镜像完成构建后，发布脚本依次检查 PostgreSQL、API、Worker 和 Nginx，全部健康后更新 `current` 软链接；未修改生产管理员密码。

## 本次范围

- 文件中心支持按客户、PO 状态、订单/出货日期及关键词筛选，再逐项勾选需要生成的 PO。
- 内部完整进度表导出 PO 基础字段、12 个节点和全部 53 个 V3 小状态；客户进度表保留 Comments 轮次与回导。
- 商业发票、装箱单、清关发票和毛料计算表支持生成前预检、主体资料、PO 补充资料、版本冻结及审计。
- 装箱资料和毛料资料支持每个 PO 的多行明细；定点十进制规则避免金额与用量累计浮点误差。
- 原始 PO ZIP 按客户分目录，同一物理源文件只写入一次，并生成包含 PO、客户、文件名与 SHA-256 的 `manifest.xlsx`。
- 文件生成由持久化 Worker 异步完成，输出使用限额、临时文件清理和原子落盘，下载同时支持 XLSX 与 ZIP。

## 自动与端到端验证

完整质量门禁通过：

```bash
TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check
```

- 139 个自动化测试通过：Web 5、Contracts 5、Domain 35、File Storage 9、Parsers 10、Document Engine 9、Database 23、API 38、Worker 5。
- 格式检查、Biome lint、全部 TypeScript typecheck 和生产 build 通过。
- GitHub push CI 与 Draft PR CI 均通过。
- 真实本地 PostgreSQL、API 和 Worker 已生成并复查 `内部完整进度-2026-08-02.xlsx`、`Commercial-Invoice-WALLIS-2026-08-02.xlsx`。
- 原始 PO 端到端生成 `Original-PO-Archive-2026-08-02-318cda2e.zip`；归档包含 `manifest.xlsx` 和去重后的客户目录文件，`unzip -t` 无错误。
- 文件中心桌面端与 390 px 移动端完成浏览器验收；移动端页面无横向溢出，勾选汇总和缺失资料预检状态正确。

## 线上验证

- `/srv/po-flow/current` 指向 `/srv/po-flow/releases/77b26ba2ff8c`，API 和 Worker 均运行镜像 `po-flow:77b26ba2ff8c`。
- `GET /api/v1/health/ready` 在本机和公网均返回 `200`，database 与 storage 为 `ready`。
- PostgreSQL 共应用 10 个迁移；内部进度、客户进度、商业发票、装箱单、清关发票、毛料计算和原始 PO 归档共 7 个模板均为 `available` 且已激活。
- 新增主体资料和批量 PO 资料接口在未登录状态返回 `401`，确认路由已经上线且仍受权限保护。
- API 端口仅监听 `127.0.0.1:8080`，PostgreSQL 没有宿主机映射；公网仅由 Nginx 提供 80 端口。
- API 和 Worker 启动日志无错误，Worker 已进入任务轮询；公网登录页已通过真实浏览器加载验收。

## 外部前提

- 当前 IP 地址仍使用 HTTP，只适合作为内部验收环境；导入真实客户文件前应配置已备案域名、HTTPS 和生产模式安全 Cookie。
- 当前四种业务文件使用系统标准 XLSX 模板。取得公司现行发票、装箱单、清关发票和毛料表后，可替换版本化模板层而不修改业务数据模型。
- 中文款式描述和颜色由导入复核人员确认，尚未连接外部翻译供应商。
- 微信小程序代码已覆盖全部角色，但公开发布仍需要正式 AppID、已备案 HTTPS 域名、微信合法域名配置和开发者权限。
- 服务器备份当前保存在本机，仍需配置加密的异地备份与恢复演练。
