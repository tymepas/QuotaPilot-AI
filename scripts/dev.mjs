// Local development: make sure the native GraftCode Gateway is running, then start Next.js in dev mode.
//   npm run dev
// The Gateway keeps running after the dev server exits; stop it with `npm run gateway:stop`.
//
// The dashboard is bound to the loopback address only (127.0.0.1): it holds the operator
// session and the grant signing key, so it is not offered to the network.
//
// The root .env is never loaded into the web app: the Gateway script reads the project key itself,
// and Next.js only loads env files from web/, where no secrets live. The web server is told
// only WHERE its local security material is (a folder path), never its contents.

import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT, gatewayConfig, securityDir } from "./lib/env.mjs";

const gateway = spawnSync(process.execPath, [path.join(ROOT, "scripts", "gateway.mjs"), "start"], { cwd: ROOT, stdio: "inherit" });
if (gateway.status !== 0) {
  console.error("[dev] The Gateway did not start, so the dashboard would only show its error state. Fix the Gateway first (see logs/gateway.log).");
  process.exit(gateway.status ?? 1);
}

const config = gatewayConfig("demo");
const webDir = path.join(ROOT, "web");
const nextBin = createRequire(path.join(webDir, "package.json")).resolve("next/dist/bin/next");
const port = process.env.PORT ?? "3000";
console.log(`[dev] Starting the dashboard on http://127.0.0.1:${port} (loopback only)`);

const web = spawn(process.execPath, [nextBin, "dev", "-H", "127.0.0.1", "-p", port], {
  cwd: webDir,
  stdio: "inherit",
  env: {
    ...process.env,
    QUOTAPILOT_GRAFT_HOST: process.env.QUOTAPILOT_GRAFT_HOST ?? config.wsUrl,
    QUOTAPILOT_MCP_URL: process.env.QUOTAPILOT_MCP_URL ?? config.mcpUrl,
    QUOTAPILOT_SECURITY_DIR: securityDir(),
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => web.kill(signal));
web.on("exit", (code) => process.exit(code ?? 0));
