# 网页版微信身份管理布局修复 Implementation Plan

**Goal:** 让生产网页版微信身份管理弹层在桌面和窄屏下完整显示权限文字、紧凑对齐有效邀请、默认隐藏历史邀请，并始终展示完整的身份操作列。

**Source design:** `docs/plans/2026-09-06-web-miniapp-identity-layout-design.md`

**Architecture:** 保留现有原生 DOM 弹层和 API，通过可测试的邀请筛选/渲染函数、宽版面板、CSS Grid 及固定操作列完成纯前端修复。

**Technology:** TypeScript、原生 DOM、CSS、Vitest、现有 Web build、Docker/Nginx 生产发布脚本。

**Assumptions:** 后端继续返回最近 100 条邀请；历史记录必须保留但默认隐藏；本次不修改 API、数据库或微信小程序，生产小程序开发版本保持 `1.0.20260905.2`。

## Task 1: 定义邀请可见性和历史开关行为

**Depends on:** None

**Files:**
- Modify: `apps/web/src/miniapp-identity-admin.ts`
- Test: `apps/web/src/miniapp-identity-admin.test.ts`

**Steps:**
1. 先添加测试，覆盖默认过滤已领取/已撤销邀请、显示历史后的完整列表、历史数量以及历史项无操作按钮。
2. 运行 `pnpm --filter @po-flow/web test -- miniapp-identity-admin.test.ts`；期望新测试先失败。
3. 增加纯函数计算可见邀请和历史数量，并让邀请渲染接收 `showHistory` 状态。
4. 在最近邀请标题增加 checkbox 开关；切换时仅重绘邀请区并重新绑定有效邀请操作。
5. 运行同一测试；期望全部通过。

**Acceptance:** 初次打开只看到待使用邀请；显示历史后可看到已领取/已撤销项，且历史项没有重新生成或撤销按钮。

## Task 2: 修复创建区、邀请行和身份表布局

**Depends on:** Task 1

**Files:**
- Modify: `apps/web/src/miniapp-identity-admin.css`
- Modify: `apps/web/src/miniapp-identity-admin.ts`

**Steps:**
1. 把文本输入框规则限制为非 checkbox 输入，强化角色 checkbox 的固定尺寸和文字可见性。
2. 将邀请权限行改为“标签 / 可换行选项 / 独立按钮”网格；窄屏下自然堆叠。
3. 将邀请记录改为三列网格，并把两个有效操作按钮固定为同行。
4. 将面板宽度上限提高到约 1600px，给身份表添加 `colgroup` 明确列宽。
5. 为最后操作列添加 sticky 定位、不透明背景和边界；保持按钮文字不换行。
6. 运行 `pnpm --filter @po-flow/web lint`、`pnpm --filter @po-flow/web typecheck` 和 `pnpm --filter @po-flow/web build`；期望通过。

**Acceptance:** 截图中的权限文字、邀请按钮和身份表最后一列均完整显示；邀请行高度明显降低且中间列对齐。

## Task 3: Web 回归与响应式实际检查

**Depends on:** Task 2

**Files:**
- Test: `apps/web/src/miniapp-identity-admin.test.ts`

**Steps:**
1. 运行 `pnpm --filter @po-flow/web test`；期望 Web 全部测试通过。
2. 启动或使用生产构建预览，在约 1440px 和窄屏视口打开微信身份管理。
3. 检查权限文字、历史开关、有效邀请同行按钮、表格水平滚动和固定操作列。
4. 确认本轮 Git 差异不包含 `apps/miniapp/**`。

**Acceptance:** 自动化测试通过，两个代表视口的交互和布局检查无裁切，小程序源码无变化。

## Task 4: 完整门禁、生产发布与复验

**Depends on:** Task 3

**Files:**
- Modify: `docs/operations/2026-09-06-web-miniapp-identity-layout-verification.md`

**Steps:**
1. 使用隔离测试数据库运行 `TEST_DATABASE_URL=postgresql://…/po_flow_test CI=true pnpm check`；期望完整仓库门禁通过。
2. 固定候选提交并构建 `linux/amd64` 镜像，核对 OCI revision。
3. 上传镜像并运行现有强门禁部署脚本；期望备份、恢复演练、迁移兼容、健康检查和回滚目标全部通过。
4. 在 `https://jianyiknitting.cn/system/` 实际复验三项布局和历史开关。
5. 核对微信后台开发版本仍为 `1.0.20260905.2`，不执行任何小程序上传命令。
6. 记录候选 SHA、备份 ID、部署操作 ID、浏览器证据和小程序未变更证据并提交。

**Acceptance:** 生产网页版显示符合设计，服务健康，测试数据已清理，小程序开发版本未改变。

## Verification Matrix

| 要求 | 任务 | 验证 | 预期证据 |
| --- | --- | --- | --- |
| 权限文字完整可见 | 2、3、4 | CSS 构建、双视口、生产截图 | checkbox 为固定尺寸，全部文字可读 |
| 邀请按钮同行且中列对齐 | 2、3、4 | 网格布局与生产检查 | 有效邀请一行两个按钮，行高降低 |
| 历史邀请默认隐藏 | 1、3、4 | Vitest 与开关交互 | 默认仅有效项，开关后显示历史 |
| 最后操作列完整 | 2、3、4 | 宽屏/窄屏滚动检查 | 操作列固定右侧、按钮无裁切 |
| 只更新网页版 | 3、4 | Git 差异与发布命令审计 | 无小程序文件变更、无小程序上传 |
