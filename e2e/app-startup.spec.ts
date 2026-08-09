import { expect, test } from "@playwright/test";

test("loads the login form instead of remaining on the splash screen", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "进入工作台" })).toBeVisible();
  await expect(page.getByText("正在进入生产台账")).toHaveCount(0);
});
