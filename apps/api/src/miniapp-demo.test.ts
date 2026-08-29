import { describe, expect, it } from "vitest";

import { buildApp } from "./app.js";
import type { AppConfig } from "./config.js";

const config: AppConfig = {
  nodeEnv: "test",
  logLevel: "silent",
  host: "127.0.0.1",
  port: 8080,
  databaseUrl: "postgresql://test:test@localhost:5432/test",
  storageRoot: ".data/test-storage",
  publicOrigin: "http://127.0.0.1:4173",
  sessionCookieSecure: false,
  sessionTtlHours: 8,
  rolePreviewEnabled: false,
  uploadMaxBytes: 25 * 1_024 * 1_024,
};

async function startDemo(app: Awaited<ReturnType<typeof buildApp>>) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/demo/session",
  });
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body).toMatchObject({
    status: "authenticated",
    user: { demo: true, displayName: "功能体验用户" },
  });
  return body.accessToken as string;
}

describe("miniapp server-hosted feature demo", () => {
  it("requires an isolated demo token for server fixtures", async () => {
    const app = await buildApp({ config });
    const denied = await app.inject({
      method: "GET",
      url: "/api/v1/demo/purchase-orders",
    });
    expect(denied.statusCode).toBe(401);

    const token = await startDemo(app);
    const response = await app.inject({
      headers: { authorization: `Bearer ${token}` },
      method: "GET",
      url: "/api/v1/demo/purchase-orders",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ total: 2 });
    expect(response.json().items[0].poNumber).toBe("PO-DEMO-260829");
    await app.close();
  });

  it("keeps interactive updates separate for every demo session", async () => {
    const app = await buildApp({ config });
    const firstToken = await startDemo(app);
    const secondToken = await startDemo(app);

    const update = await app.inject({
      body: {
        addition: 480,
        expectedVersion: 2,
        kind: "quantity",
        note: "审核功能体验",
      },
      headers: { authorization: `Bearer ${firstToken}` },
      method: "PATCH",
      url: "/api/v1/demo/workflow-tasks/demo-task-sales/fields/confirmed_quantity",
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      releasedQuantity: 800,
      taskState: "complete",
    });

    const firstTask = await app.inject({
      headers: { authorization: `Bearer ${firstToken}` },
      method: "GET",
      url: "/api/v1/demo/workflow-tasks/demo-task-sales",
    });
    const secondTask = await app.inject({
      headers: { authorization: `Bearer ${secondToken}` },
      method: "GET",
      url: "/api/v1/demo/workflow-tasks/demo-task-sales",
    });
    expect(firstTask.json().releasedQuantity).toBe(800);
    expect(secondTask.json().releasedQuantity).toBe(320);
    expect(secondTask.json().state).toBe("partial");
    await app.close();
  });

  it("invalidates a demo token on logout", async () => {
    const app = await buildApp({ config });
    const token = await startDemo(app);
    const logout = await app.inject({
      headers: { authorization: `Bearer ${token}` },
      method: "POST",
      url: "/api/v1/demo/auth/logout",
    });
    expect(logout.statusCode).toBe(204);
    const afterLogout = await app.inject({
      headers: { authorization: `Bearer ${token}` },
      method: "GET",
      url: "/api/v1/demo/customers",
    });
    expect(afterLogout.statusCode).toBe(401);
    await app.close();
  });
});
