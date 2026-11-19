import { expect, test } from "@playwright/test";
import { csrfToken, login } from "./helpers.js";

test("an administrator sees downstream evidence and reviews a correction from the full progress drawer", async ({
  page,
}) => {
  await login(page);
  const headers = { "x-csrf-token": await csrfToken(page) };
  const create = await page.request.post("/api/v1/purchase-orders", {
    headers,
    data: {
      customerId: "10000000-0000-4000-8000-000000000001",
      poNumber: "PO-CORRECT-" + Date.now(),
      customerStyle: "QA91",
      descriptionZh: "测试针织衫",
      colorZh: "蓝色",
      destinationCountry: "GB",
      freightMethodZh: "海运",
      orderedQuantity: 182,
      orderDate: "2026-08-01",
      exFactoryDate: "2026-09-11",
    },
  });
  expect(create.status()).toBe(201);
  const po = await create.json();
  expect(
    (
      await page.request.post(
        "/api/v1/purchase-orders/" + po.id + "/workflow/activate",
        { headers, data: { expectedRowVersion: po.rowVersion } },
      )
    ).status(),
  ).toBe(201);
  const summary = await (
    await page.request.get("/api/v1/purchase-orders/" + po.id + "/progress")
  ).json();
  const taskId = (key: string) =>
    summary.tasks.find((s: { stageKey: string }) => s.stageKey === key).id;
  const path = (stage: string, field: string) =>
    "/api/v1/workflow-tasks/" + taskId(stage) + "/fields/" + field;
  const opened = path("production_order", "production_order_opened_at");
  for (const url of [opened, path("yarn_arrival", "yarn_arrived_at")]) {
    const report = await page.request.patch(url, {
      headers,
      data: { kind: "value", expectedVersion: 0, value: "2026-09-08" },
    });
    expect(report.status()).toBe(200);
  }
  const filed = await page.request.post(opened + "/corrections", {
    headers,
    data: {
      key: crypto.randomUUID(),
      expectedVersion: 1,
      reason: "需核实开单",
      change: { kind: "retract" },
    },
  });
  expect((await filed.json()).status).toBe("pending");
  await page.goto("/#progress");
  await page
    .locator(
      '[data-action="progress-detail"][data-po-id="' + po.id + '"]:visible',
    )
    .first()
    .click();
  const record = page.locator(".correction-record");
  await expect(record).toContainText("待管理员核对");
  await expect(record).toContainText("需核实开单");
  await record.getByLabel("处理意见").fill("下游已经签收");
  await record.getByRole("button", { name: "同意更正" }).click();
  await expect(record.getByRole("alert")).toContainText("核实");
  await record.getByRole("button", { name: "退回核实" }).click();
  await expect(record).toContainText("已退回");
  await expect(record).toContainText("下游已经签收");
  await expect(record.getByRole("button")).toHaveCount(0);
});
