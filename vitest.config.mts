import { defineConfig } from "vitest/config";

// Test projects
//   unit                     pure calculations, model, store, grants, CSV, ingestion, web helpers and the
//                            backend-to-web response contract. No Gateway, no network. Each test works in
//                            its own temporary folder.
//   integration              REAL GraftCode Gateway, changes OFF: contract, reads, previews, consistency
//                            between the generated Graft client and native MCP, refused mutations.
//   integration-writes       REAL Gateway, changes ON: grant checks and authorised changes.
//   integration-persistence  REAL Gateway restarted on the same store: what was saved is still there.
//
// The three integration projects are started by `node scripts/run-tests.mjs integration`
// (npm run test:integration), which creates an isolated test store and its own Gateway
// instance. Their global setup refuses to run outside that runner, so they can never be
// pointed at the demo workspace by accident.
const integration = (name: string, include: string[]) => ({
  test: {
    name,
    include,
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
          environment: "node",
        },
      },
      integration("integration", ["tests/integration/*.test.ts"]),
      integration("integration-writes", ["tests/integration/writes/**/*.test.ts"]),
      integration("integration-persistence", ["tests/integration/persistence/**/*.test.ts"]),
    ],
  },
});
