# 正式业务数据导入

该命令把经确认的订单写入正式 PostgreSQL 数据库，并可同时激活正式 V3 生产流程。它不创建体验会话、内存数据或测试 PO；网页和小程序随后都通过同一套正式 API 读取这些记录。

## 数据文件

数据文件必须存放在服务器受控目录中，不提交到 Git。文件使用以下 JSON 结构：

```json
{
  "version": 1,
  "purchaseOrders": [
    {
      "customerCode": "WALLIS",
      "poNumber": "正式订单号",
      "customerStyle": "客户款号",
      "descriptionZh": "中文品名",
      "colorZh": "中文颜色",
      "destinationCountry": "GB",
      "currency": "USD",
      "unitPrice": 12.34,
      "orderedQuantity": 1000,
      "orderDate": "2026-08-29",
      "exFactoryDate": "2026-10-15",
      "activateWorkflow": true
    }
  ]
}
```

客户代码必须已存在且处于启用状态。`activateWorkflow` 默认是 `true`。可以提供正式业务所需的其他订单字段，但 `extraData.isTest` 和 `extraData.localWorkflowDemo` 会被拒绝。

## 操作顺序

先执行只读预检：

```bash
pnpm business-data:import -- \
  --file /etc/po-flow/initial-business-data.json \
  --operator admin
```

确认输出中 `conflict` 为 0 后，再明确写入：

```bash
pnpm business-data:import -- \
  --file /etc/po-flow/initial-business-data.json \
  --operator admin \
  --reason "经负责人确认的首批正式业务数据" \
  --apply
```

`--operator` 必须是启用状态的管理员账号。生产环境还会执行既有环境身份校验，防止命令误连其他数据库。

## 重复执行与冲突

- 不存在的客户+PO 会创建正式订单，并按配置激活生产流程。
- 内容完全相同的记录返回 `unchanged`，不会重复写入。
- 已有订单尚未激活且输入要求激活时返回 `activate`，只补建正式工作流。
- 同一客户+PO 已存在但内容不同会返回 `conflict`；应用模式会在任何写入前停止，不覆盖线上记录。
- 正式记录不自动清理。取消、修改和历史追踪继续使用正式网页功能与审计链路。

每次实际创建或激活都会写入订单/工作流原有审计事件，并增加 `business_data.imported` 事件记录操作人、原因和数据文件版本。
