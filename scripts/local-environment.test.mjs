import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  hasBrowserIncompatibleStyleImport,
  styleAssetNames,
} from "../apps/web/build.mjs";
import {
  assertNode22,
  chooseLocalPreparation,
  createLocalEnvironment,
  ensureLocalAdminPassword,
  readExistingLocalAdminPassword,
  terminateChildren,
} from "./local-environment.mjs";
import {
  resolveStaticPath,
  shouldProxyApi,
} from "./serve-local-web.mjs";

test("requires the repository Node.js major version", () => {
  assert.doesNotThrow(() => assertNode22("22.22.0"));
  assert.throws(() => assertNode22("20.19.0"), /Node\.js 22 is required/);
});

test("generates and then reuses a local administrator password", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "po-flow-local-test-"));
  const filePath = path.join(root, ".data", "local", "admin-password");
  const first = await ensureLocalAdminPassword({
    filePath,
    generate: () => "generated-password-123456",
  });
  const second = await ensureLocalAdminPassword({ filePath });

  assert.deepEqual(first, {
    created: true,
    password: "generated-password-123456",
    source: "file",
  });
  assert.deepEqual(second, {
    created: false,
    password: "generated-password-123456",
    source: "file",
  });
  assert.equal(await readFile(filePath, "utf8"), "generated-password-123456\n");
});

test("uses an explicit administrator password without persisting it", async () => {
  const result = await ensureLocalAdminPassword({
    filePath: "/not-used/admin-password",
    override: "environment-password",
  });
  assert.deepEqual(result, {
    created: false,
    password: "environment-password",
    source: "environment",
  });
});

test("does not invent a password for an already initialized environment", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "po-flow-local-existing-"));
  assert.equal(
    await readExistingLocalAdminPassword({
      filePath: path.join(root, "missing-password"),
    }),
    null,
  );
});

test("reuses a verified environment and initializes only after verification fails", async () => {
  let initialized = 0;
  assert.equal(
    await chooseLocalPreparation({
      initialize: async () => {
        initialized += 1;
      },
      verify: async () => undefined,
    }),
    "reuse",
  );
  assert.equal(initialized, 0);
  assert.equal(
    await chooseLocalPreparation({
      initialize: async () => {
        initialized += 1;
      },
      verify: async () => {
        throw new Error("identity missing");
      },
    }),
    "initialized",
  );
  assert.equal(initialized, 1);
  await assert.rejects(
    chooseLocalPreparation({
      initialize: async () => {
        throw new Error("database is not empty");
      },
      verify: async () => {
        throw new Error("schema is behind");
      },
    }),
    /local:migrate.*local:adopt/u,
  );
});

test("builds loopback-only local application defaults", () => {
  const repositoryRoot = path.resolve("workspace", "po-flow");
  const environment = createLocalEnvironment(repositoryRoot);
  assert.equal(environment.HOST, "127.0.0.1");
  assert.equal(environment.PUBLIC_ORIGIN, "http://127.0.0.1:4173");
  assert.equal(environment.FILE_SCAN_MODE, "structure-only");
  assert.equal(environment.CONTROL_ROOT, path.join(repositoryRoot, ".data", "control"));
  assert.equal(environment.MIGRATION_MODE, "verify");
  assert.equal(environment.PO_FLOW_ENVIRONMENT, "local");
  assert.equal(environment.ROLE_PREVIEW_ENABLED, "true");
  assert.equal(environment.STORAGE_ROOT, path.join(repositoryRoot, ".data", "storage"));
  assert.equal(environment.TRUST_PROXY_CIDRS, "loopback");
  assert.equal(environment.WORKER_HEALTH_MAX_AGE_SECONDS, "15");
  assert.equal(environment.WORKER_ID, "local-worker");
});

test("resolves web paths without allowing traversal", () => {
  const root = path.resolve("/workspace/web");
  assert.equal(resolveStaticPath(root, "/assets/app.js"), path.join(root, "assets/app.js"));
  assert.equal(resolveStaticPath(root, "/"), path.join(root, "index.html"));
  assert.equal(resolveStaticPath(root, "/../../secret"), null);
  assert.equal(resolveStaticPath(root, "/%2e%2e/%2e%2e/secret"), null);
  assert.equal(shouldProxyApi("/api/v1/health/ready"), true);
  assert.equal(shouldProxyApi("/assets/api.js"), false);
});

test("copies every top-level web stylesheet into the build", () => {
  const file = (name) => ({ isFile: () => true, name });
  const directory = (name) => ({ isFile: () => false, name });

  assert.deepEqual(
    styleAssetNames([
      file("styles.css"),
      file("purchase-order-insights.css"),
      file("import-style-image-review.css"),
      file("main.ts"),
      directory("nested.css"),
    ]),
    [
      "import-style-image-review.css",
      "purchase-order-insights.css",
      "styles.css",
    ],
  );
});

test("rejects stylesheet imports that browsers would treat as modules", () => {
  assert.equal(
    hasBrowserIncompatibleStyleImport('import "./page.css";'),
    true,
  );
  assert.equal(
    hasBrowserIncompatibleStyleImport(
      'import { renderPage } from "./page.js";',
    ),
    false,
  );
});

test("terminates every running child process", async () => {
  function fakeChild() {
    const listeners = new Map();
    return {
      exitCode: null,
      signalCode: null,
      kill(signal) {
        this.signalCode = signal;
        listeners.get("exit")?.();
      },
      once(event, listener) {
        listeners.set(event, listener);
      },
    };
  }
  const children = [fakeChild(), fakeChild()];
  await terminateChildren(children);
  assert.deepEqual(
    children.map((child) => child.signalCode),
    ["SIGTERM", "SIGTERM"],
  );
});
