# Business Documents And Source Archive Implementation Plan

**Goal:** 管理员可在文件中心补齐业务资料，并从筛选出的 PO 生成经过预检、版本冻结和审计的商业发票、装箱单、清关发票、毛料计算表 XLSX 及原始 PO ZIP。

**Source design:** `docs/plans/2026-08-02-business-documents-and-source-archive-design.md`

**Architecture:** 在现有文档批次架构上增加版本化主体资料和 PO 业务补充资料；API 创建任务时运行与 Worker 共用的模板预检并冻结全部输入；`@po-flow/document-engine` 按模板 key 分派 XLSX/ZIP 生成器；网页文件中心提供统一的选择、补资料、预检和生成工作面板。

**Technology:** TypeScript 7、Fastify、Zod、PostgreSQL 17、Drizzle ORM、ExcelJS、Node streams、Archiver、原生 SPA、Vitest、Docker Compose。

**Assumptions:** 本机没有公司现用的业务文件样表，因此第一版使用带打印设置的系统标准 XLSX；金额以十进制定点字符串保存和计算；管理员确认中文字段；同一业务文件不允许混合客户，原始 PO ZIP 除外；微信正式发布资质不属于本计划可自行完成的代码范围。

## Task 1: 固化业务资料合同和预检规则

**Depends on:** None

**Files:**
- Create: `packages/contracts/src/business-documents.ts`
- Modify: `packages/contracts/src/documents.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/domain/src/documents/business-rules.ts`
- Create: `packages/domain/src/documents/business-rules.test.ts`
- Modify: `packages/domain/src/index.ts`

**Steps:**
1. 先写失败测试，覆盖十进制金额、发票兼容分组、装箱数量/重量、清关必填、毛料公式、单位冲突和 ZIP 文件名清理。
2. 运行 `pnpm --filter @po-flow/domain test`; expect 新测试因实现缺失而失败。
3. 定义主体资料、PO 补充资料、尺码行、箱规行、毛料行、预检错误和五种模板 key 的 Zod 合同。
4. 实现金额定点运算、模板必填字段、客户/币种/收货方/贸易条款兼容性和安全文件名规则。
5. 运行 `pnpm --filter @po-flow/contracts typecheck && pnpm --filter @po-flow/domain test`; expect 全部通过。
6. Commit with `feat: define business document rules`.

**Acceptance:** 同一规则函数能对模板和 PO 快照返回稳定的 `ready/errors/groups` 结果，金额与毛料计算不使用 JavaScript 浮点累计。

## Task 2: 持久化主体资料和 PO 补充资料

**Depends on:** Task 1

**Files:**
- Create: `packages/database/src/schema/business-documents.ts`
- Modify: `packages/database/src/schema/index.ts`
- Create: `packages/database/src/repositories/document-data-repository.ts`
- Create: `packages/database/src/repositories/document-data-repository.integration.test.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `packages/database/src/schema/schema.integration.test.ts`
- Create: `packages/database/drizzle/0009_business_documents.sql`
- Modify: `packages/database/drizzle/meta/_journal.json`
- Create: `packages/database/drizzle/meta/0009_snapshot.json`

**Steps:**
1. 先写数据库集成测试，覆盖默认公司主体、客户主体、PO 补充资料创建/更新、乐观锁冲突、客户隔离和审计事件。
2. 运行 `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm --filter @po-flow/database test`; expect 新测试失败。
3. 增加 `trade_profiles` 和 `purchase_order_document_data`，使用 UUID、版本号、JSONB 明细、创建/更新人、时间戳和约束。
4. 实现批量读取、单 PO 更新和批量公共值更新；写入前运行合同校验并用 `expectedVersion` 防覆盖。
5. 使用 Drizzle custom migration 生成 `0009_business_documents.sql`，人工检查迁移仅新增表、索引和外键，不修改历史 PO。
6. 运行数据库测试；expect 全部通过。
7. Commit with `feat: persist PO document data`.

**Acceptance:** 多人编辑冲突返回明确版本错误；任何资料更新都有 actor、旧值摘要和新值摘要审计记录；迁移可在现有生产库无损执行。

## Task 3: 提供资料编辑和模板预检 API

**Depends on:** Tasks 1-2

**Files:**
- Create: `apps/api/src/routes/document-data.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/src/plugins/error-handler.ts`
- Create: `apps/api/src/document-data.integration.test.ts`
- Modify: `apps/web/src/api.ts`
- Modify: `apps/web/src/types.ts`

**Steps:**
1. 先写 API 集成测试，覆盖读取资料、更新、批量默认值、CSRF、权限、跨客户拒绝、版本冲突和五类模板预检。
2. 运行 `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm --filter @po-flow/api test`; expect 新用例失败。
3. 增加 `GET/PUT /api/v1/purchase-orders/:id/document-data`、`POST /api/v1/documents/data/bulk` 和 `POST /api/v1/documents/preflight`。
4. 复用 `document.generate` 权限和 CSRF；服务端重新加载 PO/客户并验证输入归属，不能信任前端 customerId。
5. 返回按 PO 和字段分组的中文错误、当前资料版本和可用模板分组。
6. 运行 API 测试与 typecheck；expect 全部通过。
7. Commit with `feat: add document data preflight API`.

**Acceptance:** 管理员可安全补资料；普通无权限账号不能读写；预检结果可直接驱动网页且与后续生成规则一致。

## Task 4: 生成四类业务 XLSX

**Depends on:** Tasks 1-3

**Files:**
- Create: `packages/document-engine/src/business-workbooks.ts`
- Create: `packages/document-engine/src/business-workbooks.test.ts`
- Modify: `packages/document-engine/src/contracts.ts`
- Modify: `packages/document-engine/src/index.ts`
- Modify: `packages/database/src/repositories/document-repository.ts`
- Modify: `packages/database/src/seeds/document-templates.ts`
- Modify: `apps/worker/src/handlers/generate-document.ts`
- Modify: `apps/api/src/documents.integration.test.ts`

**Steps:**
1. 先写文档引擎测试，读取生成的工作簿并验证发票、装箱汇总/明细、清关发票和毛料汇总/来源明细的表名、表头、数值、打印设置和隐藏追踪字段。
2. 运行 `pnpm --filter @po-flow/document-engine test`; expect 新用例失败。
3. 扩展文档快照，包含主体资料版本和 PO 补充资料版本；创建批次时冻结它们并保存预检结果。
4. 实现四个确定性 XLSX 生成器，统一标题、公司/客户信息、日期、页眉页脚、冻结窗格、筛选、打印区域和公式注入防护。
5. Worker 按模板 key 调用对应生成器；模板种子仅在生成器可用后标记 `available`。
6. API 集成测试实际等待 Worker handler 生成、下载并用 ExcelJS 验证内容。
7. 运行文档引擎、数据库、API 和 Worker 测试；expect 全部通过。
8. Commit with `feat: generate business workbooks`.

**Acceptance:** 四类 XLSX 只在预检通过后生成，文件内容来自冻结快照，后续修改 PO 或资料不会改变历史下载。

## Task 5: 流式生成原始 PO ZIP

**Depends on:** Tasks 1-3

**Files:**
- Modify: `pnpm-workspace.yaml`
- Modify: `pnpm-lock.yaml`
- Modify: `packages/document-engine/package.json`
- Create: `packages/document-engine/src/source-archive.ts`
- Create: `packages/document-engine/src/source-archive.test.ts`
- Modify: `packages/document-engine/src/index.ts`
- Modify: `packages/file-storage/src/types.ts`
- Modify: `packages/file-storage/src/local-file-storage.ts`
- Modify: `packages/file-storage/src/local-file-storage.test.ts`
- Modify: `packages/database/src/repositories/document-repository.ts`
- Modify: `packages/database/src/seeds/document-templates.ts`
- Modify: `apps/worker/src/handlers/generate-document.ts`
- Modify: `infra/docker/Dockerfile`

**Steps:**
1. 安装并检查 `archiver` 及其类型依赖，锁定版本；不执行第三方脚本以外的额外安装代码。
2. 先写 ZIP 测试，覆盖跨客户目录、单文件多 PO 去重、版本映射、路径清理、manifest.xlsx、源文件 SHA 和空选择。
3. 扩展文件存储，支持从临时文件/stream 原子写入生成文件并计算 SHA-256，失败时清理临时文件。
4. 创建源文件冻结快照，批量读取 `purchase_order_versions` 和 `source_files`，每个物理源文件只归档一次。
5. 用 Archiver 流式写 ZIP，用 ExcelJS 生成内存受控的 manifest.xlsx；设置 PO 数量和源文件总大小上限。
6. Worker 对 ZIP 使用流式存储路径，其他模板保持现有 Buffer 路径；更新 Dockerfile 工作区依赖。
7. 运行 engine/storage/worker 测试与生产 build；expect 全部通过。
8. Commit with `feat: export original PO archives`.

**Acceptance:** ZIP 不重复写入 NEXT 多 PO 源文件，包内不存在目录穿越，manifest 可追溯全部 PO/版本/源 SHA，生成过程不会把所有 PDF/XLSX 同时载入内存。

## Task 6: 完成文件中心工作面板

**Depends on:** Tasks 3-5

**Files:**
- Modify: `apps/web/src/main.ts`
- Modify: `apps/web/src/styles.css`
- Modify: `apps/web/src/api.ts`
- Modify: `apps/web/src/types.ts`
- Modify: `apps/web/src/domain.ts`
- Modify: `apps/web/test/domain.test.ts`

**Steps:**
1. 先写 Web 领域测试，覆盖选择汇总、单客户限制、预检状态、资料批量值和文件类型下载标签。
2. 将五个“已预留”卡片切换为可操作模板卡片；点击后打开同一工作面板，不创建五套重复页面。
3. 实现已选 PO 列表、逐 PO 资料表单、公共值批量填充、乐观锁冲突提示和重新加载。
4. 实现预检错误分组、生成确认、异步状态刷新和 XLSX/ZIP 下载文案。
5. 桌面端固定首列；移动端切换 PO 卡片；保留键盘焦点、label、alert 和无横向页面溢出。
6. 运行 `pnpm --filter @po-flow/web test && pnpm --filter @po-flow/web build`; expect 全部通过。
7. 使用浏览器验证 1440px 和 390px 的筛选、编辑、预检、生成历史和错误状态。
8. Commit with `feat: complete document studio workflow`.

**Acceptance:** 管理员从筛选 PO 到下载业务文件只在文件中心完成；缺失资料、客户冲突和版本冲突均有下一步明确操作。

## Task 7: 端到端验证、文档和生产部署

**Depends on:** Tasks 1-6

**Files:**
- Modify: `README.md`
- Modify: `apps/miniapp/README.md` only if API capability documentation changes
- Create: `docs/operations/2026-08-02-business-documents-deployment-verification.md`

**Steps:**
1. 使用真实 PO 样本只读验证原始 ZIP；创建不含客户敏感信息的合成资料生成四类 XLSX。
2. 运行 `TEST_DATABASE_URL=postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow pnpm check`; expect 格式、lint、typecheck、全部测试和 build 通过。
3. 更新 README 的当前能力与真实未完成项，记录模板限制和微信/HTTPS 外部前提。
4. 提交、推送 `codex/production-foundation`，等待 push CI 和 PR CI 通过。
5. 在服务器运行备份脚本，保存备份目录和校验结果。
6. 构建 `linux/amd64` 镜像，部署新 release；验证 9+ 数据库迁移、五个新模板、API/Worker/PostgreSQL、Nginx 和 8080 内网绑定。
7. 使用正式网页账号完成选择、资料录入、预检、生成、下载和历史记录验收；不改现有账号密码。
8. 将发布版本、测试数量、线上证据和剩余外部事项写入 operations 文档并推送。
9. Commit with `docs: record business document deployment`.

**Acceptance:** GitHub CI、生产健康检查和端到端文件下载全部通过，发布前备份存在，线上 release 可明确回滚。

## Verification Matrix

| Requirement | Task | Verification | Evidence |
| --- | --- | --- | --- |
| 版本化补充资料 | 1-3 | Domain、Database、API tests | 乐观锁、审计、客户隔离测试通过 |
| 商业发票 | 1、4 | ExcelJS reopen test | 金额、币种、PO 行和隐藏 ID 正确 |
| 装箱单 | 1、4 | ExcelJS reopen test | 汇总与明细数量、箱数和重量正确 |
| 清关发票 | 1、4 | Preflight + workbook test | HS、原产国、申报金额必填且正确 |
| 毛料计算表 | 1、4 | Formula/domain + workbook test | 用量、损耗、单位分组和来源 PO 正确 |
| 原始 PO ZIP | 1、5 | Archive reopen + real sample smoke | 去重源文件、manifest、SHA 和目录正确 |
| 文件中心简洁流程 | 3、6 | Web tests + desktop/mobile browser | 选择、补资料、预检、生成和下载可完成 |
| 冻结快照与历史可追溯 | 2、4、5 | Database/API integration | PO 后续修改不改变历史文件输入 |
| 性能和资源边界 | 4、5 | Batch/size limits + stream tests | 大选择被限制，ZIP 不全量载入内存 |
| 安全与权限 | 2、3、5 | API/storage tests | 跨客户、无权限、公式注入和路径穿越被拒绝 |
| 生产发布 | 7 | `pnpm check`, CI, server smoke | CI success、健康响应、备份和 release 记录 |
