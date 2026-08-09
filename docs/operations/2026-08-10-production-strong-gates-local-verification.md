# 生产强门禁 Mac 本地验证

日期：2026-08-10（UTC+8）

## 范围与状态

- 仓库：`Ethan-Lee-Meta/po-production-collaboration`
- 开发起点：`edd49e451368be52a0ee8f0d50d7347034817bd4`（PR #43）
- 验证分支：`codex/production-strong-gates`；已通过 PR #44 合并到 main，功能合并提交为 `4c19cedb64ac8724e6cf3a6d65caa86248c5043f`
- 验证设备：Apple Silicon Mac、Node.js 22、pnpm 11.18.0、Docker Desktop、PostgreSQL 17
- 本记录只证明本机和隔离容器；没有连接、修改或部署生产服务器。

## 当前本地数据升级

升级前先停止本地 API/Worker/Web 写入，并创建 Git 忽略的联合快照：

```text
.data/local-backups/20260809T162646Z-before-strong-gates/
  database.dump
  storage.tar.gz
  counts.csv
  SHA256SUMS
```

三个条目均通过 SHA-256。升级前计数：

| 数据 | 数量 |
| --- | ---: |
| 用户 | 9 |
| 审计日志 | 176 |
| 客户 | 6 |
| 会话 | 66 |

`pnpm local:migrate` 确认 schema 为 `0020_production_operations`。首次 `local:adopt` 被文件一致性门禁阻止，因为一条 24 字节合成测试 PDF 记录缺失。数据库记录的 SHA-256 与源码夹具 `%PDF-1.7\nWallis customer` 完全一致；按原始字节恢复后，大小和 SHA-256 均匹配，采用成功：

```text
environment: local
schema: 0020_production_operations
status: adopted
```

采用新增且只新增 1 条 `system.environment_adopted` 审计，审计计数变为 177。

## 连续启动保护

连续两次执行 `pnpm local:up`，API readiness 均返回 database/storage ready，Worker 均写入新鲜心跳。两次启动前后以下指纹保持一致：

- 管理员用户名、密码哈希摘要和 `updated_at`；
- 9 个用户、6 个客户；
- 角色、客户和工作流模板的有序内容摘要；
- 环境 instance ID；
- 审计计数 177。

因此普通重启没有重置管理员、覆盖客户/参考资料、重复采用环境或隐式同步 seed。

## 真实恢复往返与故障注入

使用当前候选生产镜像和两个一次性 PostgreSQL 17 容器执行：迁移 → 合成持久/运行数据 → dump/存储归档 → manifest/门禁报告/校验和 → 恢复 → 应用级核验 → age 加密往返。

成功证据：

```text
durable users:audit_events:source_files = 1:1:1
runtime sessions:throttles:jobs:heartbeats:idempotency = 0
referenced storage = verified
```

以下注入均被拒绝：迁移历史/哈希变化、损坏 PostgreSQL dump、错误校验和、引用文件缺失、环境身份不匹配、非空目录、非空数据库、错误 age 私钥、过期恢复凭证和不兼容回滚。维护模式写入阻断与 Worker 暂停领取任务由 API/Worker 测试覆盖。

## 自动化结果

- `pnpm check`：通过；本地脚本 30、Miniapp 16、Web 48、Contracts 22、Domain 40、Operations 14 等测试通过并完成全构建。
- `pnpm migration:check`：21 条迁移、连续快照父链、策略哈希与 release schema 通过。
- Drizzle 实际 `generate` 对比：无 schema/metadata 差异。
- `pnpm security:audit`：生产依赖审计通过。
- `pnpm test:operations`：生产门禁快速故障夹具通过。
- `pnpm test:e2e`：7 个隔离浏览器流程通过，包括备份状态就绪/阻断、键盘操作和无原始下载入口。
- 生产镜像构建与生产身份 CLI 验证通过。

## 仍需外部完成

- PR #44 的 GitHub 完整 CI 已通过，并已合并到 main（功能合并提交 `4c19cedb64ac8724e6cf3a6d65caa86248c5043f`）；
- 正式服务器旧环境联合备份、身份采用、强门禁首次部署；
- 域名/TLS、真实微信配置与真机验收；
- age 私钥离线保管、加密异地远端与告警；
- main 分支保护。
