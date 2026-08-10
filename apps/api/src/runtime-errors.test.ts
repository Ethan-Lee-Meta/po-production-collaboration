import Fastify, { type FastifyRequest } from "fastify";
import { describe, expect, it, vi } from "vitest";

import { runtimeErrorRoutes } from "./routes/runtime-errors.js";

describe("runtime error reporting", () => {
  it("stores a bounded authenticated client error in the audit log", async () => {
    const recordRuntimeError = vi.fn(async () => undefined);
    const app = Fastify();
    app.decorateRequest("authContext", null);
    await runtimeErrorRoutes(app, {
      guards: {
        authenticate: async (request: FastifyRequest) => {
          request.authContext = {
            user: { id: "00000000-0000-4000-8000-000000000001" },
          } as never;
        },
        requireCsrf: async () => undefined,
        requirePermission: () => async () => undefined,
      },
      repository: { recordRuntimeError } as never,
    });

    const response = await app.inject({
      method: "POST",
      url: "/",
      headers: { "x-client-kind": "miniapp" },
      payload: {
        kind: "network_error",
        message: "request failed",
        occurredAt: "2026-08-10T12:00:00.000Z",
        route: "/workflow-tasks",
      },
    });

    expect(response.statusCode).toBe(204);
    expect(recordRuntimeError).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: "00000000-0000-4000-8000-000000000001",
        kind: "network_error",
        message: "request failed",
        route: "/workflow-tasks",
        sourceClient: "miniapp",
      }),
    );
    await app.close();
  });
});
