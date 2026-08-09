import { defineConfig } from "@playwright/test";

const webPort = process.env.E2E_WEB_PORT ?? "14173";

export default defineConfig({
  expect: { timeout: 10_000 },
  fullyParallel: false,
  outputDir: "test-results/playwright",
  reporter: process.env.CI ? [["line"]] : [["list"]],
  retries: process.env.CI ? 1 : 0,
  testDir: "./e2e",
  timeout: 45_000,
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node scripts/e2e-environment.mjs",
    reuseExistingServer: false,
    timeout: 120_000,
    url: `http://127.0.0.1:${webPort}`,
  },
  workers: 1,
});
