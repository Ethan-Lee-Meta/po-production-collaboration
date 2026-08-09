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
      controlRoot: ".data/control",
      poFlowEnvironment: "local",
      migrationMode: "verify",
      publicOrigin: "http://127.0.0.1:4173",
      rolePreviewEnabled: false,
      sessionCookieSecure: false,
      trustedProxyCidrs: ["loopback", "uniquelocal"],
      sessionTtlHours: 8,
      rememberedSessionTtlDays: 30,
      uploadMaxBytes: 25 * 1_024 * 1_024,
      fileScanMode: "structure-only",
      clamavHost: "clamav",
      clamavPort: 3310,
      clamavTimeoutMilliseconds: 30_000,
      backupMaxAgeHours: 36,
    });
  });

  it("splits trusted proxy ranges without trusting every source", () => {
    expect(
      loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://user:secret@localhost:5432/po_flow",
        TRUST_PROXY_CIDRS: "loopback, 172.18.0.1",
      }).trustedProxyCidrs,
    ).toEqual(["loopback", "172.18.0.1"]);
  });

  it("encodes raw database credential components into a valid connection URI", () => {
    const config = loadConfig({
      DATABASE_HOST: "postgres",
      DATABASE_NAME: "po_flow",
      DATABASE_PASSWORD: "p@ss:/?word#%",
      DATABASE_PORT: "5432",
      DATABASE_USER: "po_flow",
      NODE_ENV: "test",
    });

    const databaseUrl = new URL(config.databaseUrl);
    expect(databaseUrl.hostname).toBe("postgres");
    expect(databaseUrl.port).toBe("5432");
    expect(databaseUrl.pathname).toBe("/po_flow");
    expect(databaseUrl.username).toBe("po_flow");
    expect(decodeURIComponent(databaseUrl.password)).toBe("p@ss:/?word#%");
  });

  it("requires every database component when DATABASE_URL is absent", () => {
    expect(() =>
      loadConfig({
        DATABASE_HOST: "postgres",
        DATABASE_NAME: "po_flow",
        DATABASE_PASSWORD: "secret",
        DATABASE_USER: "po_flow",
      }),
    ).toThrowError(/DATABASE_PORT/);
  });

  it("requires HTTPS for production browser sessions", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://user:secret@localhost:5432/po_flow",
        PUBLIC_ORIGIN: "http://example.com",
      }),
    ).toThrowError(/PUBLIC_ORIGIN/);
  });

  it("does not allow insecure cookies in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://user:secret@localhost:5432/po_flow",
        PUBLIC_ORIGIN: "https://example.com",
        SESSION_COOKIE_SECURE: "false",
      }),
    ).toThrowError(/SESSION_COOKIE_SECURE/);
  });

  it("requires ClamAV scanning in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://user:secret@localhost:5432/po_flow",
        PUBLIC_ORIGIN: "https://example.com",
        FILE_SCAN_MODE: "structure-only",
        CONTROL_ROOT: "/srv/po-flow/control",
        MIGRATION_MODE: "verify",
        PO_FLOW_ENVIRONMENT: "production",
        STORAGE_ROOT: "/srv/po-flow/storage",
      }),
    ).toThrowError(/FILE_SCAN_MODE/);
  });

  it("requires separated absolute production data and control roots", () => {
    const base = {
      CONTROL_ROOT: "/srv/po-flow/control",
      DATABASE_URL: "postgresql://user:secret@localhost:5432/po_flow",
      FILE_SCAN_MODE: "clamav",
      MIGRATION_MODE: "verify",
      NODE_ENV: "production",
      PO_FLOW_ENVIRONMENT: "production",
      PUBLIC_ORIGIN: "https://example.com",
      STORAGE_ROOT: "/srv/po-flow/storage",
    };
    expect(loadConfig(base)).toMatchObject({
      controlRoot: "/srv/po-flow/control",
      migrationMode: "verify",
      poFlowEnvironment: "production",
      storageRoot: "/srv/po-flow/storage",
    });
    expect(() =>
      loadConfig({ ...base, CONTROL_ROOT: "/srv/po-flow/storage/control" }),
    ).toThrowError(/CONTROL_ROOT/);
    expect(() => loadConfig({ ...base, CONTROL_ROOT: undefined })).toThrowError(
      /CONTROL_ROOT/,
    );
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
