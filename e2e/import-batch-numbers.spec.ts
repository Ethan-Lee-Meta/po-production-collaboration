import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createDatabase } from "../packages/database/src/client.js";
import { sourceFiles, purchaseOrders } from "../packages/database/src/schema/index.js";
import { login } from "./helpers.js";

test("reviews automatic batch numbers, edits a batch and quantity, and preserves the saved batch on revision", async ({ page }) => {
  const url = process.env.E2E_DATABASE_URL;
  if (!url || !new URL(url).pathname.includes("e2e")) throw new Error("Isolated E2E database required");
  const connection = createDatabase(url, 1);
  const prefix = `BATCH-${randomUUID().slice(0, 8)}`;
  const drafts = [1, 2].map(n => ({ draftKey: `${prefix}-${n}`, customerCode: "NEXT_UK", poNumber: `${prefix}-${n}`, customerStyle: `STYLE-${n}`, orderedQuantity: 300, destinationCountry: "GB", exFactoryDate: "2027-01-22", extraData: {} }));
  const makeSource = async (name: string, values: typeof drafts) => {
    const [source] = await connection.db.insert(sourceFiles).values({ sha256: randomUUID().replaceAll("-", "").repeat(2), originalName: name, storedName: name, storageKey: `e2e/${name}`, mediaType: "application/pdf", sizeBytes: 100, state: "review", parserKey: "manual_review", parserVersion: "1.0.0", metadata: { drafts: values, fields: [], issues: [], styleImages: [] } }).returning();
    if (!source) throw new Error("Missing source fixture");
    return source;
  };
  try {
    const source = await makeSource(`${prefix}.pdf`, drafts);
    await login(page);
    await page.getByRole("link", { name: "PO 导入 04" }).click();
    await page.locator(".import-list article").filter({ hasText: source.originalName }).getByRole("button", { name: "核对 →" }).click();
    const batches = page.locator('[data-import-field="batchNumber"]');
    await expect(batches).toHaveCount(2);
    await expect(batches.first()).toHaveValue(/^K\d+$/);
    const initial = BigInt((await batches.first().inputValue()).slice(1));
    expect(await batches.nth(1).inputValue()).toBe(`K${initial + 1n}`);
    const chosen = `K${initial + 10n}`;
    await batches.first().fill(chosen);
    await batches.first().press("Tab");
    await expect(batches.first()).toHaveValue(chosen);
    const quantity = page.locator('[data-import-field="orderedQuantity"]').first();
    await quantity.fill("250");
    await quantity.press("Tab");
    await expect(page.getByRole("button", { name: "直接导入", exact: true })).toBeEnabled();
    const response = page.waitForResponse(r => r.url().endsWith(`/imports/${source.id}/accept`));
    await page.getByRole("button", { name: "直接导入", exact: true }).click();
    expect((await response).status()).toBe(200);
    await expect(page.locator("[data-import-batch-summary]")).toContainText("1 个已导入");
    await expect(page.locator("[data-import-batch-title]")).toHaveText("导入成功");
    await expect(page.locator("[data-import-batch] [data-import-field]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "刷新自动批号" })).toBeHidden();
    await page.getByRole("button", { name: "查看已导入 PO", exact: true }).click();
    await expect(page).toHaveURL(/#purchase-orders$/);
    await expect(page.locator("[data-import-batch]")).toHaveCount(0);
    const saved = (await connection.db.select().from(purchaseOrders)).find(p => p.poNumber === drafts[0]!.poNumber);
    expect(saved).toMatchObject({ batchNumber: chosen, orderedQuantity: 250, exFactoryDate: "2027-01-22", state: "active" });
    const revision = await makeSource(`${prefix}-revision.pdf`, [drafts[0]!]);
    await page.getByRole("link", { name: "PO 导入 04" }).click();
    await page.locator(".import-list article").filter({ hasText: revision.originalName }).getByRole("button", { name: "核对 →" }).click();
    await expect(page.locator('[data-import-field="batchNumber"]')).toHaveValue(chosen);
    await expect(page.locator('[data-import-field="batchNumber"]')).toBeDisabled();
  } finally {
    await connection.close();
  }
});
