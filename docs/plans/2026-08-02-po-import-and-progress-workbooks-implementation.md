# PO 导入与进度工作簿实施计划

> **执行要求：** 按任务顺序实施，每个任务独立验证并提交；不得使用未复核的解析结果直接激活生产流程。

**目标：** 完成四类真实客户 PO 文件的解析、管理员复核、新建/修订入库，以及内部和客户进度 XLSX 的导出与 Comments 回导。

**架构：** 在现有 Fastify + PostgreSQL + Worker 模块化单体中扩展 `po-parsers`、`imports` 和 `document-engine`。解析器返回多 PO 草稿；复核提交使用单事务；所有生成文件以不可变批次快照为输入。

**技术栈：** TypeScript、Fastify、Drizzle/PostgreSQL、PDF.js、ExcelJS、React、Vitest、Playwright。

---

## 任务 1：解析内容读取器与多 PO 契约

**文件：**

- 修改：`packages/po-parsers/src/contracts.ts`
- 新建：`packages/po-parsers/src/readers/pdf-reader.ts`
- 新建：`packages/po-parsers/src/readers/xlsx-reader.ts`
- 新建：`packages/po-parsers/src/content-cache.ts`
- 测试：`packages/po-parsers/src/readers/readers.test.ts`

**步骤：**

1. 将解析结果从单个 `normalized` 改为 `drafts` 数组。
2. 为字段增加页码/单元格、原始值、规范化值、中文值和置信度。
3. 实现带硬限制的 PDF/XLSX 读取器和任务内缓存。
4. 使用最小结构化 fixture 验证坐标行、合并单元格和多工作表读取。
5. 运行 `pnpm --filter @po-flow/po-parsers test` 并提交。

## 任务 2：四类客户解析器

**文件：**

- 新建：`packages/po-parsers/src/parsers/boohoo-parser.ts`
- 新建：`packages/po-parsers/src/parsers/jaded-parser.ts`
- 新建：`packages/po-parsers/src/parsers/urban-outfitters-parser.ts`
- 新建：`packages/po-parsers/src/parsers/next-parser.ts`
- 新建：`packages/po-parsers/src/normalization.ts`
- 修改：`packages/po-parsers/src/index.ts`
- 测试：`packages/po-parsers/src/parsers/*.test.ts`
- 修改：`apps/worker/src/index.ts`

**步骤：**

1. 先写脱敏结构 fixture 和失败测试。
2. 实现客户检测、字段提取、日期/数量/运输/国家标准化。
3. 将 NEXT 每个 Item 区块转换为独立草稿，缺少年份标记为阻塞问题。
4. 注册真实解析器，未知格式继续使用人工解析降级器。
5. 对 `/Users/lee/Documents/文档` 的真实样例运行只读验证，不提交客户文件或全文。
6. 运行解析器测试、类型检查并提交。

## 任务 3：导入复核和 PO 版本事务

**文件：**

- 修改：`packages/database/src/schema/imports.ts`
- 修改：`packages/database/src/schema/purchase-orders.ts`
- 新建：`packages/database/drizzle/0006_import_review.sql`
- 修改：`packages/database/src/repositories/import-repository.ts`
- 修改：`packages/database/src/repositories/purchase-order-repository.ts`
- 修改：`packages/contracts/src/imports.ts`
- 测试：`packages/database/src/repositories/import-review.integration.test.ts`

**步骤：**

1. 允许同一来源文件关联多个 PO 版本，保存结构化解析草稿和复核修订。
2. 实现复核提交事务：解析客户别名、校验全部草稿、锁定批号计数、创建或修订 PO。
3. 新 PO 状态设为 `review`；修订 PO 保留工作流和批号。
4. 为取消 PO、重复 PO、并发版本和不完整中文字段返回明确错误。
5. 验证回滚、版本递增、批号连续和审计事件并提交。

## 任务 4：复核 API 与管理网页

**文件：**

- 修改：`apps/api/src/routes/imports.ts`
- 新建：`apps/api/src/modules/imports/import-review-service.ts`
- 修改：`apps/admin-web/src/pages/ImportsPage.tsx`
- 新建：`apps/admin-web/src/features/imports/ImportReviewDrawer.tsx`
- 修改：`apps/admin-web/src/api/client.ts`
- 测试：`apps/api/src/routes/imports.test.ts`
- 测试：`apps/admin-web/src/features/imports/ImportReviewDrawer.test.tsx`

**步骤：**

1. 增加导入详情、重新解析和复核提交 API。
2. 管理网页展示多 PO 草稿、来源、问题和可编辑字段。
3. 提交前执行客户端提示和服务端完整校验。
4. 提交后跳转到 PO 详情，管理员确认激活工作流。
5. 运行 API/Web 测试、构建和端到端导入流程并提交。

## 任务 5：内部完整进度 XLSX

**文件：**

- 修改：`packages/document-engine/src/contracts.ts`
- 新建：`packages/document-engine/src/templates/internal-progress.ts`
- 新建：`packages/database/src/repositories/document-repository.ts`
- 修改：`apps/api/src/routes/documents.ts`
- 修改：`apps/worker/src/index.ts`
- 修改：`apps/admin-web/src/pages/ExportsPage.tsx`
- 测试：`packages/document-engine/src/templates/internal-progress.test.ts`

**步骤：**

1. 冻结筛选、选中 PO、PO 版本和状态截止时间。
2. 按客户、日期、PO 状态和关键词执行服务端筛选。
3. 输出 PO 基础列和 53 个小状态的值、完成状态、更新时间、操作人。
4. 打开生成的 XLSX 反向校验表头、数量和关键单元格。
5. 在网页提供批次进度、下载和失败原因并提交。

## 任务 6：客户进度与 Comments 回导

**文件：**

- 新建：`packages/document-engine/src/templates/customer-progress.ts`
- 新建：`packages/document-engine/src/importers/customer-comments.ts`
- 修改：`packages/database/src/schema/documents.ts`
- 修改：`packages/database/src/repositories/document-repository.ts`
- 修改：`apps/api/src/routes/documents.ts`
- 修改：`apps/admin-web/src/pages/ExportsPage.tsx`
- 测试：`packages/document-engine/src/importers/customer-comments.test.ts`

**步骤：**

1. 按 V3 表二生成客户进度工作簿并写入隐藏匹配 ID。
2. 强制单客户选择，保留图片空位和空白 `New Comments`。
3. 实现 Comments 文件校验、幂等追加和不可变历史。
4. 再次导出并验证历史摘要存在且仍有新空白列。
5. 完成 UI、API、集成测试并提交。

## 任务 7：生产验证和发布

**文件：**

- 修改：`docs/operations/deployment.md`
- 修改：`docs/operations/production-readiness.md`
- 修改：`.github/workflows/ci.yml`

**步骤：**

1. 运行 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` 和端到端测试。
2. 检查迁移向前执行、备份和回滚路径。
3. 推送 `codex/production-foundation`，确认 GitHub CI 通过。
4. 部署 `47.120.61.170`，验证 API、Worker、网页和真实文件复核流程。
5. 记录发布提交、限制和后续文档模板需求。
