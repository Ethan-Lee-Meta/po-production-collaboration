from pathlib import Path

path = Path("apps/miniapp/pages/tasks/index.js")
source = path.read_text(encoding="utf-8")

old = '''const { buildQuery, progressPercent } = require("../../services/task-domain");
'''
new = '''const { buildQuery, progressPercent } = require("../../services/task-domain");
const {
  stageOptions,
  taskScopeForRoles,
} = require("../../services/task-filter-options");
'''
if old not in source:
    raise RuntimeError("Expected task-domain import was not found")
source = source.replace(old, new, 1)

start = source.index("const stageOptions = [")
end = source.index("\n\nconst sortOptions = [", start)
source = source[:start] + source[end + 2 :]

old = '''      const isAdmin = this.data.user?.roles?.includes("administrator");
      const customer = this.data.customers[this.data.customerIndex];
'''
new = '''      const scope = taskScopeForRoles(this.data.user?.roles);
      const customer = this.data.customers[this.data.customerIndex];
'''
if old not in source:
    raise RuntimeError("Expected miniapp task scope block was not found")
source = source.replace(old, new, 1)

old = '''          scope: isAdmin ? "all" : "mine",
'''
new = '''          scope,
'''
if old not in source:
    raise RuntimeError("Expected miniapp request scope was not found")
source = source.replace(old, new, 1)

path.write_text(source, encoding="utf-8")
