import { describe, expect, it } from "vitest";

import { loadWorkerConfig } from "./config.js";

describe("loadWorkerConfig", () => {
  it("builds a valid connection URI from raw credential components", () => {
    const config = loadWorkerConfig({
      DATABASE_HOST: "postgres",
      DATABASE_NAME: "po_flow",
      DATABASE_PASSWORD: "p@ss:/?word#%",
      DATABASE_PORT: "5432",
      DATABASE_USER: "po_flow",
    });

    const databaseUrl = new URL(config.databaseUrl);
    expect(databaseUrl.hostname).toBe("postgres");
    expect(databaseUrl.port).toBe("5432");
    expect(databaseUrl.pathname).toBe("/po_flow");
    expect(databaseUrl.username).toBe("po_flow");
    expect(decodeURIComponent(databaseUrl.password)).toBe("p@ss:/?word#%");
  });

  it("keeps direct DATABASE_URL configuration compatible", () => {
    expect(
      loadWorkerConfig({
        DATABASE_URL: "postgresql://po_flow:secret@localhost:5432/po_flow",
      }).databaseUrl,
    ).toBe("postgresql://po_flow:secret@localhost:5432/po_flow");
  });

  it("requires verify-only separated production operation roots", () => {
    const production = {
      CONTROL_ROOT: "/opt/po-flow/control",
      DATABASE_URL: "postgresql://po_flow:secret@localhost:5432/po_flow",
      MIGRATION_MODE: "verify",
      NODE_ENV: "production",
      PO_FLOW_ENVIRONMENT: "production",
      STORAGE_ROOT: "/opt/po-flow/storage",
    };
    expect(loadWorkerConfig(production)).toMatchObject({
      controlRoot: "/opt/po-flow/control",
      migrationMode: "verify",
      poFlowEnvironment: "production",
      storageRoot: "/opt/po-flow/storage",
    });
    expect(() =>
      loadWorkerConfig({ ...production, MIGRATION_MODE: "apply" }),
    ).toThrow("MIGRATION_MODE");
    expect(() =>
      loadWorkerConfig({
        ...production,
        CONTROL_ROOT: "/opt/po-flow/storage/control",
      }),
    ).toThrow("STORAGE_ROOT, CONTROL_ROOT");
  });
});
