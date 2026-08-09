import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { registerErrorHandlers } from "./error-handler.js";

describe("error handler", () => {
  it("returns an internal-error code without exposing the thrown message", async () => {
    const app = Fastify({ logger: false });
    registerErrorHandlers(app);
    app.get("/boom", async () => {
      throw new Error("database connection string must stay private");
    });

    try {
      const response = await app.inject({
        method: "GET",
        url: "/boom",
      });

      expect(response.statusCode).toBe(500);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(response.json()).toMatchObject({
        code: "INTERNAL_ERROR",
        detail: "An unexpected error occurred.",
        status: 500,
        title: "Internal server error",
      });
      expect(response.body).not.toContain("database connection string");
    } finally {
      await app.close();
    }
  });

  it("maps Fastify client errors to a safe 400 problem response", async () => {
    const app = Fastify({ logger: false });
    registerErrorHandlers(app);
    app.post("/empty-json", async () => ({ ok: true }));

    try {
      const response = await app.inject({
        method: "POST",
        url: "/empty-json",
        headers: { "content-type": "application/json" },
        payload: "",
      });

      expect(response.statusCode).toBe(400);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(response.json()).toMatchObject({
        code: "VALIDATION_ERROR",
        detail: "The request contains invalid data.",
        status: 400,
        title: "Validation error",
      });
      expect(response.body).not.toContain("Body cannot be empty");
    } finally {
      await app.close();
    }
  });
});
