import { expect, test } from "@playwright/test";

import { adminPassword, csrfToken, login } from "./helpers.js";

test("remembered login has a long-lived cookie and logout revokes it", async ({
  page,
}) => {
  await login(page, { remember: true });
  const session = (await page.context().cookies()).find(
    ({ name }) => name === "po_session",
  );
  expect(session?.expires ?? 0).toBeGreaterThan(Date.now() / 1_000 + 29 * 86400);
  await page.getByRole("button", { name: /退出/ }).click();
  await expect(page.getByRole("heading", { name: "进入工作台" })).toBeVisible();
});

test("a reset user must change password before hash navigation", async ({ page }) => {
  await login(page);
  const csrf = await csrfToken(page);
  const usersResponse = await page.request.get("/api/v1/admin/users");
  const users = (await usersResponse.json()).items as Array<{
    id: string;
    username: string;
  }>;
  const target = users.find(({ username }) => username === "liu-liang");
  expect(target).toBeTruthy();
  const reset = await page.request.post(
    `/api/v1/admin/users/${target?.id}/reset-password`,
    {
      data: {
        currentPassword: adminPassword,
        reason: "E2E forced password verification",
      },
      headers: { "x-csrf-token": csrf },
    },
  );
  expect(reset.status()).toBe(200);
  const temporaryPassword = (await reset.json()).temporaryPassword as string;
  await page.getByRole("button", { name: /退出/ }).click();
  await login(page, { password: temporaryPassword, username: "liu-liang" });
  await page.evaluate(() => {
    window.location.hash = "#admin";
  });
  await expect(
    page.getByRole("heading", { name: "首次登录，请先修改密码" }),
  ).toBeVisible();
});
