## 变更说明

<!-- 说明本次变更、原因及影响范围。 -->

## 验证记录

- [ ] 本地 `pnpm check` 已通过
- [ ] GitHub Actions `verify` 已通过
- [ ] GitHub Actions `production-image` 已通过
- [ ] GitHub Actions `recovery-evidence` 已通过
- [ ] 数据库迁移、备份/恢复、部署影响已说明（不适用时注明原因）

## 人工合并门禁

- [ ] 本 PR 未通过直接推送绕过评审
- [ ] 已检查 CI 结果对应当前提交 SHA
- [ ] 已确认没有提交密码、令牌、Cookie、私钥或本地配置
- [ ] 生产部署将使用经过验证的提交，并遵循备份与恢复门禁

> 当前私有仓库套餐不能强制启用分支保护或 Ruleset；在升级套餐前，本清单和 CODEOWNERS 只能提供人工约束，不能阻止管理员直接推送。
