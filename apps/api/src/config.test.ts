import { describe, expect, it } from "vitest";

import { ConfigurationError, loadConfig } from "./config.js";

describe("loadConfig", () => {
  it("normalizes validated environment values", () => {
    expect(
      loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://user:secret@localhost:5432/po_flow",
        PORT: "9090",
      }),
    ).toEqual({
      nodeEnv: "test",
      logLevel: "info",
      host: "127.0.0.1",
      port: 9090,
      databaseUrl: "postgresql://user:secret@localhost:5432/po_flow",
      storageRoot: ".data/storage",
    });
  });

  it("reports invalid field names without exposing secret values", () => {
    expect.assertions(3);

    try {
      loadConfig({ DATABASE_URL: "top-secret", PORT: "not-a-port" });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect((error as Error).message).toContain("PORT");
      expect((error as Error).message).not.toContain("top-secret");
    }
  });
});
