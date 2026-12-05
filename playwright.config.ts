import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against the real stack: a production build of the web app talking
// to the native GraftCode Gateway through the generated Graft client.
//
// They are started by `node scripts/run-tests.mjs e2e` (npm run test:e2e), which creates an
// isolated test store, throw-away operator security material and a separate Gateway
// instance, and passes their addresses in the environment. The global setup refuses to
// run without that environment, so these tests never reach the demo workspace.
//
// Phase "read-only" (Gateway with changes OFF)
//   desktop       1440x900: dashboard, project detail, states, operator access, change previews,
//                 Phase 2 analytical views, the recovery simulator and the final usability refinements
//   mobile        Pixel 7 viewport: responsive checks
//   gateway-down  a second app instance on :3101 pointed at a closed port, for the failure state
// Phase "writes" (only behind the verified network gate; Gateway with changes ON)
//   demo-rehearsal   the hackathon demonstration, scene by scene, recording nothing (runs first)
//   copilot-actions  investigation, review, reject, confirm, track and update an internal recovery
//                    action; tampered, expired and stale approvals (runs after the rehearsal)
//   changes       registration, snapshot, CSV import, soft launch decision, stage change
// Phase "persistence" (Gateway restarted on the same store)
//   persistence   what was saved is still shown
//
// Uses the installed Microsoft Edge, so no browser download is needed.

const APP_PORT = 3100;
const DOWN_PORT = 3101;
const PHASE = process.env.QUOTAPILOT_TEST_PHASE ?? "unset";
const desktop = { viewport: { width: 1440, height: 900 } };

export default defineConfig({
  testDir: "./tests/e2e",
  // One folder per phase: Playwright empties its output folder when a run starts.
  outputDir: `./test-results/${PHASE}`,
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  workers: 2,
  forbidOnly: true,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { outputFolder: `playwright-report/${PHASE}`, open: "never" }]],
  use: {
    channel: "msedge",
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
  },
  projects: [
    { name: "desktop", testMatch: /(dashboard|project-detail|states|access|change-previews|analytics|recovery|copilot|usability)\.spec\.ts/, use: desktop },
    { name: "mobile", testMatch: /mobile\.spec\.ts/, use: { ...devices["Pixel 7"], channel: "msedge" } },
    { name: "gateway-down", testMatch: /gateway-down\.spec\.ts/, use: { ...desktop, baseURL: `http://127.0.0.1:${DOWN_PORT}` } },
    // These two change or depend on saved data, so each runs its tests in order, in one worker.
    // Phase 4: the demonstration rehearsal. First in the writes phase, on the freshly reset store (the seed's figures,
    // as in the demo workspace); it records nothing, so copilot-actions still starts from an unchanged store.
    { name: "demo-rehearsal", testMatch: /demo-rehearsal\.spec\.ts/, use: desktop, fullyParallel: false },
    // Phase 3: recording operator-approved recovery actions, after the rehearsal, on the still unchanged store.
    { name: "copilot-actions", testMatch: /copilot-actions\.spec\.ts/, use: desktop, fullyParallel: false, dependencies: ["demo-rehearsal"] },
    // "changes" waits for "copilot-actions": both write to the one test store and must not overlap.
    { name: "changes", testMatch: /[\\/]changes\.spec\.ts/, use: desktop, fullyParallel: false, dependencies: ["copilot-actions"] },
    { name: "persistence", testMatch: /persistence\.spec\.ts/, use: desktop, fullyParallel: false },
  ],
  webServer: [
    {
      // Ready only when a real generated-Graft call through the test Gateway succeeds.
      // The Gateway address and the security folder come from the runner's environment.
      name: "web",
      command: `npm run start -w web -- -p ${APP_PORT}`,
      url: `http://127.0.0.1:${APP_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 150_000,
    },
    ...(PHASE === "read-only" ? [{
      // A closed port stands in for a stopped Gateway.
      name: "web-gateway-down",
      command: `npm run start -w web -- -p ${DOWN_PORT}`,
      url: `http://127.0.0.1:${DOWN_PORT}/icon.svg`,
      reuseExistingServer: false,
      timeout: 150_000,
      env: { QUOTAPILOT_GRAFT_HOST: "ws://127.0.0.1:9/ws", QUOTAPILOT_MCP_URL: "http://127.0.0.1:9/mcp" },
    }] : []),
  ],
});
