import { expect, test } from "@playwright/test";

import { login } from "./helpers.js";

test("administrator sees recovery evidence without raw backup access", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("link", { name: /后台管理/ }).click();

  const tab = page.getByRole("button", { name: "备份与恢复", exact: true });
  await tab.focus();
  await expect(tab).toBeFocused();
  await tab.press("Enter");

  const dossier = page.locator("[data-backup-status]");
  await expect(dossier).toHaveAttribute("data-backup-status", "ready");
  await expect(page.getByRole("heading", { name: "恢复门禁就绪" })).toBeVisible();
  await expect(page.getByText("凭证有效")).toBeVisible();
  await expect(page.getByText("0020_production_operations")).toBeVisible();
  await expect(page.getByRole("button", { name: "刷新状态" })).toBeVisible();

  await expect(dossier.getByRole("button", { name: /下载|导出|导入/u })).toHaveCount(
    0,
  );
  await expect(dossier.getByRole("link", { name: /下载|导出|导入/u })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("/srv/po-flow");
  await expect(page.locator("body")).not.toContainText("private key");
});

test("administrator sees a blocked recovery state without leaking details", async ({
  page,
}) => {
  await page.route("**/api/v1/admin/backup-status", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      json: {
        checkedAt: "2026-08-10T04:05:06.000Z",
        environment: "e2e",
        issues: [
          {
            code: "rehearsal_stale",
            message: "恢复演练已过期或不属于最近备份。",
            severity: "blocked",
          },
        ],
        lastGate: {
          completedAt: "2026-08-01T04:05:06.000Z",
          operation: "restore-rehearsal",
          status: "blocked",
        },
        latestBackup: null,
        latestRehearsal: null,
        maintenance: { active: false, state: "inactive" },
        status: "blocked",
        version: 1,
      },
      status: 200,
    });
  });
  await login(page);
  await page.getByRole("link", { name: /后台管理/ }).click();
  await page.getByRole("button", { name: "备份与恢复", exact: true }).click();

  await expect(page.locator("[data-backup-status]"))
    .toHaveAttribute("data-backup-status", "blocked");
  await expect(page.getByRole("heading", { name: "生产门禁已阻止" })).toBeVisible();
  await expect(page.getByText("恢复演练已过期或不属于最近备份。"))
    .toBeVisible();
  await expect(page.locator("body")).not.toContainText("/srv/po-flow");
});
