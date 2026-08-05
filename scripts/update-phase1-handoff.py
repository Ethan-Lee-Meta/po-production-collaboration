from pathlib import Path

path = Path("HANDOFF.md")
text = path.read_text(encoding="utf-8")

replacements = {
    "更新日期：2026-08-04（UTC+8）": "更新日期：2026-08-05（UTC+8）",
    "| 当前继续开发分支 | `codex/po-readability` | PR #4 头分支 |": "| 当前继续开发分支 | `codex/integration-hardening-phase-1` | PR #9：生产打包与部署可验证性完善 |",
    "| 当前应用代码基线 | `f5f23f4adcc445231c164aa69ef9bc1229c65b20` | 已部署应用提交：角色流程、特殊工序、状态更新、解析器运行时与工作流重排序兼容修复 |": "| 当前 GitHub `main` 基线 | `6b0693c7b5313bc6dfbc0ac1065c881c323d0b4e` | 已包含翻译词库、统一内部进度导出、建意品牌和管理员删除测试 PO；尚无生产部署证据 |",
    "| 当前分支应用 HEAD | `f5f23f4adcc445231c164aa69ef9bc1229c65b20` | 已推送并部署；后续文档提交可比该应用提交更新 |": "| 当前阶段候选分支 | `codex/integration-hardening-phase-1` | 以 PR #9 最新提交为准；不得描述为已部署 |",
    "| 完整质量门禁 | `pnpm check` | format、lint、typecheck、tests、build；当前 Windows 工作树的既有 CRLF 行尾会阻断 format 阶段 |": "| 完整质量门禁 | `pnpm check` + 生产 Docker 构建与容器冒烟测试 | CI 同时验证 API、Worker、主网页、翻译页面、静态资源 404 和镜像提交标识 |",
}
for old, new in replacements.items():
    count = text.count(old)
    if count != 1:
        raise SystemExit(f"Expected one HANDOFF occurrence, found {count}: {old}")
    text = text.replace(old, new)

start = text.index("### 当前结论\n\n")
end = text.index("---\n\n## 2. 分支与 PR 链", start)
conclusion = """### 当前结论

- GitHub `main` 当前代码基线为 `6b0693c7b5313bc6dfbc0ac1065c881c323d0b4e`；该提交之后的阶段 1 修改在 PR #9 中验证，尚未合并，也未部署生产。
- 最后一次有明确服务器部署证据的应用仍是 `f5f23f4adcc445231c164aa69ef9bc1229c65b20`，release 为 `/srv/po-flow/releases/f5f23f4adcc4`，镜像为 `po-flow:f5f23f4adcc4`。
- 线上 `http://47.120.61.170/` 的实际功能必须按服务器运行提交判断，不能仅根据 GitHub `main` 推断。
- PR #9 修复生产 Docker 构建遗漏的网页源文件，并新增主网页、翻译页面、资源清单、镜像提交 SHA、API、Worker 和 PostgreSQL 的容器级验证。
- 管理员继续保留特殊工序决定权，同时指定负责人也可决定；后续阶段不得删除该权限。
- 生产部署前必须生成并校验数据库与文件备份；阶段 1 只完善代码与验证，不自动部署公网。

"""
text = text[:start] + conclusion + text[end:]

text = text.replace("12 个生产节点", "13 个生产节点")
text = text.replace("12 个严格顺序节点", "13 个严格顺序节点")
text = text.replace("第 12 节点", "第 13 节点")

ancestor_old = """git merge-base --is-ancestor \\
  f5f23f4adcc445231c164aa69ef9bc1229c65b20 \\
  HEAD && echo \"已包含当前应用基线\""""
ancestor_new = """git merge-base --is-ancestor \\
  6b0693c7b5313bc6dfbc0ac1065c881c323d0b4e \\
  HEAD && echo \"已包含当前 GitHub main 基线\""""
if ancestor_old not in text:
    raise SystemExit("Current baseline ancestor check was not found")
text = text.replace(ancestor_old, ancestor_new, 1)

release_old = "RELEASE=$(git rev-parse --short=12 HEAD)"
release_new = "FULL_SHA=$(git rev-parse HEAD)\nRELEASE=${FULL_SHA:0:12}"
if release_old not in text:
    raise SystemExit("Release variable example was not found")
text = text.replace(release_old, release_new, 1)

docker_build = """  \"docker build \\
   -f /srv/po-flow/releases/$RELEASE/infra/docker/Dockerfile \\
   -t po-flow:$RELEASE \\
   /srv/po-flow/releases/$RELEASE\""""
docker_build_new = """  \"docker build \\
   --build-arg APP_COMMIT_SHA=$FULL_SHA \\
   -f /srv/po-flow/releases/$RELEASE/infra/docker/Dockerfile \\
   -t po-flow:$RELEASE \\
   /srv/po-flow/releases/$RELEASE\""""
if docker_build not in text:
    raise SystemExit("Production docker build example was not found")
text = text.replace(docker_build, docker_build_new, 1)

health_line = "curl --fail http://47.120.61.170/api/v1/health/ready"
health_replacement = """curl --fail http://47.120.61.170/api/v1/health/ready
curl --fail http://47.120.61.170/translations.html | grep -F 'id=\"translation-app\"'
curl --fail http://47.120.61.170/release.json
curl --silent --output /dev/null --write-out '%{http_code}\\n' \\
  http://47.120.61.170/assets/definitely-missing.js  # 必须为 404"""
if health_line not in text:
    raise SystemExit("Deployment health-check example was not found")
text = text.replace(health_line, health_replacement, 1)

path.write_text(text, encoding="utf-8", newline="")
