import { defineConfig } from "vitest/config";

// Test projects
//   unit                     pure calculations, model, store, grants, CSV, ingestion, web helpers and the
//                            backend-to-web response contract. No Gateway, no network. Each test works in
//                            its own temporary folder.
//   integration              REAL GraftCode Gateway, changes OFF: contract, reads, previews, consistency
//                            between the generated Graft client and native MCP, refused mutations.
//   integration-actions      REAL Gateway, changes ON: recovery actions approved by an operator and the
//                            hardened approval boundary (revision, expiry, replay, store generation).
//   integration-writes       REAL Gateway, changes ON: grant checks and authorised changes.
//   integration-persistence  REAL Gateway restarted on the same store: what was saved is still there.
//
// The three integration projects are started by `node scripts/run-tests.mjs integration`
// (npm run test:integration), which creates an isolated test store and its own Gateway
// instance. Their global setup refuses to run outside that runner, so they can never be
// pointed at the demo workspace by accident.
// Every test project except the optional live evaluation runs the AI copilot in mock mode, with no
// model, key or live approval, whatever the shell or .env holds. No test can make a paid model call.
const MOCK_AI = { AI_MODE: "mock", OPENAI_API_KEY: "", OPENAI_MODEL: "", AI_LIVE_CONFIRM: "" };

const integration = (name: string, include: string[]) => ({
  test: {
    name,
    include,
    env: MOCK_AI,
    environment: "node" as const,
    globalSetup: ["tests/integration/global-setup.ts"],
    pool: "forks" as const,
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["services/fieldwork/tests/**/*.test.js", "web/tests/unit/**/*.test.ts", "tests/unit/**/*.test.ts"],
          env: MOCK_AI,
          environment: "node",
        },
      },
      integration("integration", ["tests/integration/*.test.ts"]),
      // Phase 3: recording operator-approved recovery actions. Runs first in the writes phase, on the freshly reset store.
      integration("integration-actions", ["tests/integration/actions/**/*.test.ts"]),
      integration("integration-writes", ["tests/integration/writes/**/*.test.ts"]),
      integration("integration-persistence", ["tests/integration/persistence/**/*.test.ts"]),
      // OPTIONAL and PAID: the live-model evaluation of the copilot. It is not part of any test script or of
      // "npm run verify". Its global setup refuses to run unless scripts/live-eval.mjs activated it.
      {
        test: {
          name: "live-eval",
          include: ["tests/live/**/*.test.ts"],
          environment: "node" as const,
          globalSetup: ["tests/live/global-setup.ts"],
          pool: "forks" as const,
          fileParallelism: false,
          sequence: { concurrent: false },
          testTimeout: 120_000,
        },
      },
    ],
  },
});
