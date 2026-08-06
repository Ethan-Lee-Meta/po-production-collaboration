from pathlib import Path

path = Path("apps/api/src/progress.integration.test.ts")
source = path.read_text(encoding="utf-8")

source = source.replace(
    'it("limits ordinary accounts to their own tasks and advances the next role", async () => {',
    'it("gives sales global read access while production roles remain scoped to their own tasks", async () => {',
    1,
)

old = '''    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all",
      headers: { cookie: liuAuth.cookie },
    });
    expect(forbidden.statusCode).toBe(403);
'''
new = '''    const allForSales = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all",
      headers: { cookie: liuAuth.cookie },
    });
    expect(allForSales.statusCode).toBe(200);
    expect(allForSales.json().items).toHaveLength(13);
'''
if old not in source:
    raise RuntimeError("Expected sales scope regression block was not found")
source = source.replace(old, new, 1)

old = '''    expect(yarnTasks.json().items).toEqual([
      expect.objectContaining({ stageKey: "yarn_arrival" }),
    ]);
'''
new = '''    expect(yarnTasks.json().items).toEqual([
      expect.objectContaining({ stageKey: "yarn_arrival" }),
    ]);

    const productionForbidden = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all",
      headers: { cookie: xueAuth.cookie },
    });
    expect(productionForbidden.statusCode).toBe(403);
'''
if old not in source:
    raise RuntimeError("Expected production scope regression block was not found")
source = source.replace(old, new, 1)

path.write_text(source, encoding="utf-8")
