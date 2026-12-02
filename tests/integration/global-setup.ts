// Integration tests run against the REAL native GraftCode Gateway, and only inside the
// isolated environment that scripts/run-tests.mjs creates: a temporary, marked test store
// with a run ID of its own, served by a separate Gateway instance on its own ports.
//
// This setup starts and resets nothing. It only refuses to run when that environment is
// missing, so these tests can never reach the demo workspace or an operational store.

const REQUIRED = [
  "QUOTAPILOT_TEST_RUN_ID", "QUOTAPILOT_TEST_DATASET_ID", "QUOTAPILOT_TEST_PHASE", "QUOTAPILOT_TEST_STORE_DIR",
  "QUOTAPILOT_GRAFT_HOST", "QUOTAPILOT_MCP_URL", "QUOTAPILOT_SECURITY_DIR",
];

export default async function setup(): Promise<void> {
  const missing = REQUIRED.filter((name) => !(process.env[name] ?? "").trim());
  if (missing.length > 0) {
    throw new Error(`Integration tests must be started with "npm run test:integration" (isolated test store and Gateway). Missing: ${missing.join(", ")}.`);
  }
  const statusUrl = process.env.QUOTAPILOT_MCP_URL!.replace(/\/mcp$/, "/status");
  const res = await fetch(statusUrl, { signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!res?.ok) throw new Error("The isolated test Gateway is not reachable.");
}
