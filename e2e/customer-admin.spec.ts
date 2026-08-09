import { expect, test } from "@playwright/test";

import { login } from "./helpers.js";

test("opens and saves editable customer master data", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: /后台管理/ }).click();
  await page.getByRole("button", { name: "客户资料", exact: true }).click();
  await page.getByRole("button", { name: "打开资料" }).first().click();
  const name = page.locator('#customer-basic-form input[name="name"]');
  await expect(name).toBeVisible();
  const original = await name.inputValue();
  await name.fill(`${original} E2E`);
  await page
    .locator('#customer-basic-form input[name="reason"]')
    .fill("E2E 客户资料保存验证");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      /\/api\/v1\/customers\/[0-9a-f-]+$/.test(response.url()),
  );
  await page.getByRole("button", { name: "保存基本资料" }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByRole("heading", { name: `${original} E2E` })).toBeVisible();
});
