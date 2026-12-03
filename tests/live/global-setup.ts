// The live evaluation makes paid model requests. It runs only when scripts/live-eval.mjs
// started it after checking the product owner's explicit activation. Started any other way
// (for example by "npx vitest run" without a project), it refuses before calling anything.

export default function setup(): void {
  const required = ["LIVE_EVAL_ACTIVATED", "LIVE_EVAL_CASES", "OPENAI_MODEL", "OPENAI_API_KEY", "QUOTAPILOT_MCP_URL", "QUOTAPILOT_TEST_RUN_ID"];
  const missing = required.filter((name) => !(process.env[name] ?? "").trim());
  if (missing.length > 0 || process.env.LIVE_EVAL_ACTIVATED !== "yes" || process.env.AI_MODE !== "openai" || process.env.AI_LIVE_CONFIRM !== "I_APPROVE_PAID_MODEL_CALLS") {
    throw new Error("The live evaluation is not activated. It makes paid model requests and runs only through \"npm run eval:live -- --confirm-paid-run\". Nothing was called.");
  }
}
