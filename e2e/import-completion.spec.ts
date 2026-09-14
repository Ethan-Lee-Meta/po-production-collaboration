import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { login } from "./helpers.js";

for (const outcome of ["success", "partial", "warning"] as const) {
  test(`seven-file import completion: ${outcome}`, async ({ page }) => {
    await login(page);
    const files = Array.from({ length: 7 }, (_, index) => ({
      id: randomUUID(), originalName: `completion-${index}.pdf`,
      customerCode: "URBAN_OUTFITTERS", customerName: "Urban Outfitters",
      customerId: null, purchaseOrderId: null, sha256: String(index).repeat(64),
      mediaType: "application/pdf", sizeBytes: 100, state: "review",
      parserKey: "manual_review", parserVersion: "1.0.0",
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      metadata: { drafts: [{ draftKey: `row-${index}`, customerCode: "URBAN_OUTFITTERS", poNumber: `COMPLETION-${index}`, customerStyle: "TEST", orderedQuantity: 250, destinationCountry: "GB", extraData: {} }], fields: [], issues: [], styleImages: [] },
    }));
    let uploaded = 0;
    let submitted = 0;
    await page.route("**/api/v1/imports**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && path === "/api/v1/imports") {
        return route.fulfill({ status: 202, json: { sourceFile: files[uploaded++], jobId: randomUUID() } });
      }
      if (request.method() === "POST" && path.endsWith("/accept")) {
        const index = submitted++;
        if (outcome === "partial" && index === 6) return route.fulfill({ status: 409, json: { code: "CONFLICT", detail: "批号已被占用，请修改后重试。" } });
        const file = files.find(item => path.includes(item.id));
        const warnings = outcome === "warning" && index === 6 ? [{ purchaseOrderId: "test-po", message: "PO 已导入，但生产流程激活失败，可在 PO 详情中重试。" }] : [];
        return route.fulfill({ json: { sourceFile: { ...file, state: "accepted", metadata: { ...file!.metadata, acceptedDrafts: request.postDataJSON().drafts } }, purchaseOrderIds: [randomUUID()], activatedPurchaseOrderIds: [], activationFailures: warnings, styleImageFailures: [] } });
      }
      return route.continue();
    });
    await page.getByRole("link", { name: "PO 导入 04" }).click();
    await page.locator('input[name="files"]').setInputFiles(files.map(file => ({ name: file.originalName, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nUI fixture") })));
    await page.getByRole("button", { name: "上传并预览 PO 内容" }).click();
    await expect(page.locator('[data-action="accept-ready"]')).toBeEnabled();
    await page.locator('[data-action="accept-ready"]').click();
    await expect.poll(() => submitted).toBe(7);
    const result = page.locator('[data-import-batch-result]');
    if (outcome === "partial") {
      await expect(result).toContainText("6 / 7");
      await expect(page.locator('[data-import-batch-title]')).toHaveText("核对源文件内容");
      await expect(page.locator('.import-batch-accepted')).toHaveCount(6);
      await expect(page.locator('[data-action="finish-import"]')).toBeHidden();
      await expect(page.getByText("批号已被占用，请修改后重试。", { exact: true })).toBeVisible();
    } else {
      await expect(result).toContainText("全部 7 个文件");
      await expect(page.locator('[data-import-batch] input')).toHaveCount(0);
      await expect(page.locator('[data-action="accept-ready"]')).toBeHidden();
      await expect(page.getByRole("button", { name: "刷新自动批号" })).toBeHidden();
      await expect(page.locator('[data-import-batch-title]')).toHaveText(outcome === "success" ? "导入成功" : "PO 已导入，仍有待处理事项");
      if (outcome === "warning") await expect(page.getByRole("alert")).toContainText("生产流程激活失败");
      const finish = page.getByRole("button", { name: "完成", exact: true });
      await expect(finish).toBeInViewport();
      await finish.click();
      await expect(page.locator('[data-import-batch]')).toHaveCount(0);
    }
  });
}
