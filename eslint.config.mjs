import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  globalIgnores([
    "**/node_modules/**",
    "web/.next/**",
    "web/next-env.d.ts",
    ".graftcode/**",
    "logs/**",
    "playwright-report/**",
    "test-results/**",
    "coverage/**",
    "services/fieldwork/data/**",
  ]),
  ...nextVitals,
  ...nextTs,
  {
    settings: { next: { rootDir: "web/" } },
  },
  {
    // The fieldwork backend is a CommonJS package hosted by the Gateway's Node.js runtime.
    files: ["services/**/*.js"],
    languageOptions: { sourceType: "commonjs" },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    rules: {
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      eqeqeq: ["error", "always"],
      "no-console": "off",
    },
  },
]);
