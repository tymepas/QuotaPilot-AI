import fs from "node:fs";
import path from "node:path";

// The browser tests run only inside the isolated environment created by
// scripts/run-tests.mjs (npm run test:e2e). This setup starts and resets nothing; it
// refuses to run when that environment is missing, so the tests cannot reach the demo
// workspace or an operational store.

const REQUIRED = ["QUOTAPILOT_TEST_RUN_ID", "QUOTAPILOT_TEST_DATASET_ID", "QUOTAPILOT_TEST_PHASE", "QUOTAPILOT_GRAFT_HOST", "QUOTAPILOT_MCP_URL", "QUOTAPILOT_SECURITY_DIR"];

export default function globalSetup(): void {
  const missing = REQUIRED.filter((name) => !(process.env[name] ?? "").trim());
  if (missing.length > 0) {
    throw new Error(`Browser tests must be started with "npm run test:e2e" (isolated test store and Gateway). Missing: ${missing.join(", ")}.`);
  }
  fs.mkdirSync(path.resolve(__dirname, "..", "..", "test-results", "screenshots"), { recursive: true });
}
