import { defineConfig } from "vitest/config";

// Two separate test projects:
//   unit         pure calculations, dataset, service class and web helpers. No Gateway, no network.
//   integration  REAL GraftCode Gateway: generated Graft client, native MCP, consistency between them.
//                Its global setup starts the Gateway if it is not already running.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["services/fieldwork/tests/**/*.test.js", "web/tests/unit/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          environment: "node",
          globalSetup: ["tests/integration/global-setup.ts"],
          pool: "forks",
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 150_000,
        },
      },
    ],
  },
});
