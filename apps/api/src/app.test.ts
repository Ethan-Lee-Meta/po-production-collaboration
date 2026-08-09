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

describe("API composition", () => {
  it("reports liveness and returns a request ID", async () => {
    const app = await buildApp({ config });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/health/live",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", version: "v1" });
    expect(response.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    await app.close();
  });

  it("ignores caller-supplied request IDs", async () => {
    const app = await buildApp({ config });
    const response = await app.inject({
      headers: { "x-request-id": "attacker-controlled" },
      method: "GET",
      url: "/api/v1/health/live",
    });

    expect(response.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers["x-request-id"]).not.toBe("attacker-controlled");
    await app.close();
  });

  it("reports all readiness dependencies", async () => {
    const app = await buildApp({
      config,
      readinessChecks: [{ name: "database", check: async () => undefined }],
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/health/ready",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ready",
      dependencies: [{ name: "database", status: "ready" }],
    });
    await app.close();
  });

  it("returns 503 without leaking readiness errors", async () => {
    const app = await buildApp({
      config,
      readinessChecks: [
        {
          name: "database",
          check: async () => {
            throw new Error("postgresql://user:secret@host/database");
          },
        },
      ],
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/health/ready",
    });

    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain("secret");
    expect(response.json()).toEqual({
      status: "unavailable",
      dependencies: [{ name: "database", status: "unavailable" }],
    });
    await app.close();
  });

  it("uses RFC 9457-style details for unknown routes", async () => {
    const app = await buildApp({ config });

    const response = await app.inject({ method: "GET", url: "/missing" });

    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
    expect(response.json()).toMatchObject({
      title: "Not found",
      status: 404,
      code: "NOT_FOUND",
      instance: "/missing",
    });
    await app.close();
  });

  it("publishes generated OpenAPI for registered routes", async () => {
    const app = await buildApp({ config });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/openapi.json",
    });
    const document = response.json();

    expect(response.statusCode).toBe(200);
    expect(document.paths).toHaveProperty("/api/v1/health/live");
    expect(document.paths).toHaveProperty("/api/v1/health/ready");
    await app.close();
  });

  it("does not expose OpenAPI without an authenticated backend in production", async () => {
    const app = await buildApp({
      config: { ...config, nodeEnv: "production" },
    });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/openapi.json",
    });

    expect(response.statusCode).toBe(404);
    await app.close();
  });
});
