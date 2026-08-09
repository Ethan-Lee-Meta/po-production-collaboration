# 登录记住设备布局与小程序全角色测试实施计划

**Goal:** 网页登录提示在桌面和窄屏均不重叠，并在 Mac 微信开发者工具中完成全部本地小程序测试身份的核心功能与权限验证。

**Source design:** `docs/plans/2026-08-09-login-remember-and-miniapp-role-testing-design.md`

**Architecture:** 网页用语义化分组和局部 CSS 修复登录选项；小程序沿用 development-only 角色预览接口，API 以本地预览配置运行，测试身份和角色由服务端动态返回。

**Technology:** TypeScript、HTML/CSS、原生微信小程序、Fastify、PostgreSQL、pnpm、微信开发者工具（macOS）。

**Assumptions:** 本地数据库可创建和修改测试数据；本机已安装微信开发者工具；游客 AppID 可用于模拟器编译；真实微信登录若受游客 AppID 限制，则使用本地角色预览完成角色验收。

## Task 1: 修复网页登录选项布局

**Depends on:** None

**Files:**
- Modify: `apps/web/src/main.ts`
- Modify: `apps/web/src/styles.css`

**Steps:**
1. 将勾选行和提示行包裹在专用容器中，并替换为确认后的提示文字。
2. 调整局部 CSS，取消负边距、固定复选框尺寸并允许提示自然换行。
3. 运行 `corepack pnpm --filter @po-flow/web typecheck`; expect success。
4. 运行 `corepack pnpm --filter @po-flow/web build`; expect success。

**Acceptance:** 桌面和窄屏下复选框、标题及提示不重叠，提示准确显示“仅建议本人使用的电脑上勾选。”。

## Task 2: 准备本地小程序角色预览环境

**Depends on:** Task 1

**Files:**
- Create or update (Git ignored): `apps/miniapp/config.local.js`
- Inspect: `scripts/local-environment.mjs`
- Inspect: `apps/miniapp/pages/role-preview/index.js`

**Steps:**
1. 确认本地 API 地址、当前容器和 API 健康状态。
2. 以 `NODE_ENV=development` 和 `ROLE_PREVIEW_ENABLED=true` 启动或重启本地 API。
3. 写入 Git 忽略的本机小程序配置，指向 `http://127.0.0.1:8080/api/v1` 并启用角色预览。
4. 通过 API 登录管理员并读取 `/auth/miniapp/test-identities`；expect 返回全部可测试身份。
5. 准备一个明确标记的本地测试 PO，供允许写入的角色验证更新。

**Acceptance:** 小程序可连接本地 API，管理员能读取动态测试身份清单，测试数据可安全修改。

## Task 3: 执行自动化和发布安全检查

**Depends on:** Task 2

**Files:**
- Test: `apps/miniapp/test/*.test.js`
- Test: `apps/miniapp/scripts/validate-task-filter-options.mjs`
- Test: `apps/miniapp/scripts/validate-release.mjs`

**Steps:**
1. 运行 `corepack pnpm --filter @po-flow/miniapp test`; expect all tests pass。
2. 运行 `corepack pnpm miniapp:task-filter-check`; expect success。
3. 运行 `corepack pnpm miniapp:release-check`; expect success。
4. 若检查发现实现缺陷，先补最小回归测试，再修复并重跑相关检查。

**Acceptance:** 小程序业务逻辑、筛选定义和正式包隔离校验全部通过。

## Task 4: 在 Mac 微信开发者工具中逐角色验收

**Depends on:** Tasks 2, 3

**Files:**
- Open: `apps/miniapp`
- Record: `docs/testing/2026-08-09-miniapp-role-test-report.md`

**Steps:**
1. 用本机微信开发者工具导入 `apps/miniapp` 并完成编译。
2. 以管理员登录，打开测试角色入口并核对服务端身份清单。
3. 逐个选择身份，检查角色名称、任务范围、任务详情、PO 查询和个人页。
4. 在测试 PO 上验证该角色允许的字段更新；对不允许的节点验证界面只读或 API 拒绝。
5. 切回管理员，确认测试写入已记录且角色会话切换正常。
6. 将每个身份、角色、检查结果和限制写入测试报告。

**Acceptance:** 服务端返回的每个测试身份均有明确的通过、失败或受环境限制记录；不得笼统标记“已测试”。

## Task 5: 网页视觉回归与最终端到端确认

**Depends on:** Tasks 1, 4

**Files:**
- Verify: `apps/web/src/main.ts`
- Verify: `apps/web/src/styles.css`
- Verify: `docs/testing/2026-08-09-miniapp-role-test-report.md`

**Steps:**
1. 在本地网页检查桌面宽度登录页。
2. 将视口缩至手机宽度并再次检查提示布局和控件点击区域。
3. 运行与本次改动相关的格式、类型和构建检查。
4. 确认 Git 中没有提交 `config.local.js`、微信凭据、构建缓存或测试截图临时文件。
5. 提交实现与测试报告。

**Acceptance:** 网页修复可见、小程序全角色报告完整、自动检查通过且无本机敏感配置进入 Git。

## Verification Matrix

| Requirement | Task | Verification | Expected evidence |
| --- | --- | --- | --- |
| 登录提示无重叠 | 1, 5 | 桌面与窄屏视觉检查 | 两种视口均布局清晰 |
| 使用指定提示文字 | 1 | 页面文本检查 | 精确显示确认文案 |
| 小程序可在 Mac 工具运行 | 2, 4 | 微信开发者工具编译 | 模拟器进入小程序 |
| 每个角色均测试 | 4 | 动态身份逐项报告 | 每个服务端身份一条结果 |
| 权限与写入范围正确 | 4 | 测试 PO 的允许/拒绝操作 | 允许操作成功、越权操作受限 |
| 正式包不含预览能力 | 3 | release safety check | 校验命令成功 |
| 主流程端到端可用 | 5 | 登录、切换身份、查看并更新测试 PO | 网页和小程序证据一致 |
