import { expect, type Page } from "@playwright/test";

export const adminPassword =
  process.env.E2E_ADMIN_PASSWORD ?? "E2e-Admin-Password-2026!";

let loginSequence = 10;

export async function login(
  page: Page,
  options: { remember?: boolean; password?: string; username?: string } = {},
) {
  loginSequence += 1;
  await page.setExtraHTTPHeaders({
    "x-forwarded-for": `203.0.113.${loginSequence}`,
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "进入工作台" })).toBeVisible();
  await page.getByLabel("账号").fill(options.username ?? "admin");
  await page.getByLabel("密码").fill(options.password ?? adminPassword);
  if (options.remember) await page.getByLabel("记住此设备 30 天").check();
  await page.getByRole("button", { name: /登录系统/ }).click();
  await expect(page.locator(".app-shell")).toBeVisible();
}

export async function csrfToken(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find(
    ({ name }) => name === "po_csrf",
  );
  if (!cookie) throw new Error("CSRF cookie is missing");
  return cookie.value;
}

export async function logout(page: Page): Promise<void> {
  page.once("dialog", async (dialog) => {
    expect(dialog.type()).toBe("confirm");
    expect(dialog.message()).toBe("确定退出当前账号吗？");
    await dialog.accept();
  });
  await page.getByRole("button", { name: /退出/ }).click();
  await expect(page.getByRole("heading", { name: "进入工作台" })).toBeVisible();
}
