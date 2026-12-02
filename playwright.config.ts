import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against the real stack: a production build of the web app
// talking to the native GraftCode Gateway through the generated Graft client.
//
//   desktop       1440x900, the main suite, app on :3100 connected to the live Gateway
//   mobile        Pixel 7 viewport, responsive checks, same app
//   gateway-down  a second app instance on :3101 pointed at a closed port, for the failure state
//
// Uses the installed Microsoft Edge, so no browser download is needed.
// Run with `npm run test:e2e`, which builds the app first.

const APP_PORT = 3100;
const DOWN_PORT = 3101;
const GATEWAY_STATUS_URL = `http://127.0.0.1:${process.env.QUOTAPILOT_GATEWAY_HTTP_PORT ?? 81}/status`;

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  workers: 2,
  forbidOnly: true,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    channel: "msedge",
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
  },
  projects: [
    {
      name: "desktop",
      testMatch: /(dashboard|project-detail|states)\.spec\.ts/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      testMatch: /mobile\.spec\.ts/,
      use: { ...devices["Pixel 7"], channel: "msedge" },
    },
    {
      name: "gateway-down",
      testMatch: /gateway-down\.spec\.ts/,
      use: { viewport: { width: 1440, height: 900 }, baseURL: `http://127.0.0.1:${DOWN_PORT}` },
    },
  ],
  webServer: [
    {
      // The Gateway. Reused if it is already running; otherwise started here and stopped with the run.
      name: "gateway",
      command: "node scripts/gateway.mjs run",
      url: GATEWAY_STATUS_URL,
      reuseExistingServer: true,
      timeout: 150_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
    {
      // Ready only when a real generated-Graft call through the Gateway succeeds.
      name: "web",
      command: `npm run start -w web -- -H 127.0.0.1 -p ${APP_PORT}`,
      url: `http://127.0.0.1:${APP_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 150_000,
    },
    {
      // A closed port stands in for a stopped Gateway.
      name: "web-gateway-down",
      command: `npm run start -w web -- -H 127.0.0.1 -p ${DOWN_PORT}`,
      url: `http://127.0.0.1:${DOWN_PORT}/icon.svg`,
      reuseExistingServer: false,
      timeout: 150_000,
      env: { QUOTAPILOT_GRAFT_HOST: "ws://127.0.0.1:9/ws", QUOTAPILOT_MCP_URL: "http://127.0.0.1:9/mcp" },
    },
  ],
});
