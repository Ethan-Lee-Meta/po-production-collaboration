from pathlib import Path

path = Path("apps/web/src/main.ts")
text = path.read_text()

edit_old = '''          orderDate: optional("orderDate"),
          exFactoryDate: optional("exFactoryDate"),
        });'''
edit_new = '''          orderDate: optional("orderDate"),
          exFactoryDate: optional("exFactoryDate"),
          ...(hasPermission("system.admin") &&
          po.extraData?.localWorkflowDemo !== true
            ? {
                extraData: {
                  ...(po.extraData ?? {}),
                  isTest: data.get("isTest") === "true",
                },
              }
            : {}),
        });'''
if text.count(edit_old) != 1:
    raise SystemExit(
        f"expected one edit payload marker, found {text.count(edit_old)}"
    )
text = text.replace(edit_old, edit_new, 1)

create_old = '''      for (const [key, raw] of data.entries()) {
        const value = String(raw).trim();
        if (value)
          body[key] = key === "orderedQuantity" ? Number(value) : value;
      }
      try {'''
create_new = '''      for (const [key, raw] of data.entries()) {
        if (key === "isTest") continue;
        const value = String(raw).trim();
        if (value)
          body[key] = key === "orderedQuantity" ? Number(value) : value;
      }
      if (data.get("isTest") === "true") {
        body.extraData = { isTest: true };
      }
      try {'''
if text.count(create_old) != 1:
    raise SystemExit(
        f"expected one create payload marker, found {text.count(create_old)}"
    )
text = text.replace(create_old, create_new, 1)

required = [
    'body.extraData = { isTest: true };',
    'isTest: data.get("isTest") === "true"',
    'data-action="delete-test-po"',
    'hasPermission("system.admin") && isTestPurchaseOrder(po)',
]
for needle in required:
    if needle not in text:
        raise SystemExit(f"required test PO behavior missing: {needle}")

path.write_text(text, encoding="utf-8", newline="")
