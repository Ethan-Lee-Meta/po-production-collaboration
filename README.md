# 织序 PO 生产协同

面向服装外贸生产团队的 PO 导入、生产进度协作和文件生成交互原型。

## 当前能力

- 展示 Wallis、Burton、Debenhams、NEXT UK、Jaded London、Urban Outfitters 等客户 PO。
- 以客户代码和客户主数据区分所有 PO、状态和导出记录。
- 网页端提供 PO 管理、完整生产进度、状态历史和文件生成工作区。
- 小程序端按角色更新文本、数量、确认、日期和图片等小状态。
- 下游数量严格受直接上游放行数量限制，支持部分完成和累计更新。
- 内部进度表预览包含“完整进度”和“更新明细”两个工作表。
- 文件生成支持客户、日期类型/范围、PO 状态、节点、负责人等筛选。
- 已预留商业发票、装箱单、清关发票、毛料计算表和原始 PO 打包入口。

## 本地运行

```bash
python3 -m http.server 4173 --directory prototype
```

访问：

- 管理员网页：`http://127.0.0.1:4173/`
- 小程序原型：`http://127.0.0.1:4173/#mini`
- 文件生成：`http://127.0.0.1:4173/#exports`

## 验证

```bash
node --test prototype/domain.test.js
node --check prototype/data.js
node --check prototype/domain.js
node --check prototype/app.js
git diff --check
```

## 项目状态

当前版本是无后端依赖的交互原型，用于确认功能、流程和界面。真实 PO 文件解析、数据库、登录权限、对象存储、Excel/PDF/ZIP 文件生成以及微信小程序发布尚未接入。

正式状态字段仍需根据《订单生产进度表V3.xlsx》逐列映射；客户解析规则和业务单据模板需要使用真实 PDF、Excel 及发票/装箱单模板验证。

## 文档

- `docs/plans/2026-08-01-po-production-management-design.md`
- `docs/plans/2026-08-01-po-status-and-document-generation-design.md`
- `docs/plans/2026-08-01-po-status-and-document-generation-implementation.md`
- `prototype/verification.md`
