import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { writeMaintenanceState } from "@po-flow/operations";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import { registerErrorHandlers } from "./error-handler.js";
import { registerMaintenanceMode } from "./maintenance-mode.js";

const instanceId = "10000000-0000-4000-8000-000000000001";

async function setup() {
  const controlRoot = await mkdtemp(
    path.join(tmpdir(), "po-flow-api-maintenance-"),
  );
  const app = Fastify({ logger: false });
  registerErrorHandlers(app);
  registerMaintenanceMode(app, {
    controlRoot,
    environment: "production",
    instanceId,
  });
  return { app, controlRoot };
}

async function activate(controlRoot: string, overrides = {}) {
  await writeMaintenanceState(controlRoot, {
    environment: "production",
    instanceId,
    mode: "read-only",
    operationId: randomUUID(),
    operator: "release-operator",
    reason: "verified deployment",
    startedAt: new Date().toISOString(),
    version: 1,
    ...overrides,
  });
}

describe("maintenance mode", () => {
  it("keeps reads and logout available while rejecting new mutations", async () => {
    const { app, controlRoot } = await setup();
    app.get("/record", async () => ({ ok: true }));
    app.post("/record", async () => ({ ok: true }));
    app.post("/api/v1/auth/logout", async () => ({ ok: true }));
    await activate(controlRoot);

    try {
      await expect(
        app.inject({ method: "GET", url: "/record" }),
      ).resolves.toMatchObject({ statusCode: 200 });
      await expect(
        app.inject({ method: "POST", url: "/api/v1/auth/logout" }),
      ).resolves.toMatchObject({ statusCode: 200 });

      const response = await app.inject({ method: "POST", url: "/record" });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({
        code: "MAINTENANCE_MODE",
        detail: "The system is temporarily read-only for verified maintenance.",
        status: 503,
      });
      expect(response.body).not.toContain("release-operator");
      expect(response.body).not.toContain("verified deployment");
      expect(response.body).not.toContain(controlRoot);
    } finally {
      await app.close();
    }
  });

  it("fails closed for malformed or mismatched markers", async () => {
    const malformed = await setup();
    malformed.app.post("/record", async () => ({ ok: true }));
    await writeFile(
      path.join(malformed.controlRoot, "maintenance.json"),
      "{}",
      {
        mode: 0o640,
      },
    );

    const malformedResponse = await malformed.app.inject({
      method: "POST",
      url: "/record",
    });
    expect(malformedResponse.statusCode).toBe(503);
    expect(malformedResponse.json()).toMatchObject({
      code: "MAINTENANCE_MODE",
    });
    await malformed.app.close();

    const mismatched = await setup();
    mismatched.app.post("/record", async () => ({ ok: true }));
    await activate(mismatched.controlRoot, {
      instanceId: "20000000-0000-4000-8000-000000000002",
    });
    const mismatchedResponse = await mismatched.app.inject({
      method: "POST",
      url: "/record",
    });
    expect(mismatchedResponse.statusCode).toBe(503);
    await mismatched.app.close();
  });

  it("reports active mutations so maintenance can wait for drain", async () => {
    const { app } = await setup();
    let releaseRequest: (() => void) | undefined;
    let handlerStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      handlerStarted = resolve;
    });
    app.post("/slow", async () => {
      handlerStarted?.();
      await new Promise<void>((resolve) => {
        releaseRequest = resolve;
      });
      return { ok: true };
    });

    try {
      const pending = app.inject({ method: "POST", url: "/slow" });
      await started;
      const draining = await app.inject({
        method: "GET",
        url: "/api/v1/health/maintenance",
      });
      expect(draining.json()).toEqual({
        active: false,
        activeMutations: 1,
        state: "inactive",
      });

      releaseRequest?.();
      await pending;
      const drained = await app.inject({
        method: "GET",
        url: "/api/v1/health/maintenance",
      });
      expect(drained.json()).toMatchObject({ activeMutations: 0 });
    } finally {
      releaseRequest?.();
      await app.close();
    }
  });
});
