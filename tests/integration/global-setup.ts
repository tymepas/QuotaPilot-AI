// Integration tests run against the REAL native GraftCode Gateway.
//
// Setup: restore the deterministic synthetic data, then make sure the Gateway is running.
// If this run had to start it, this run also stops it afterwards. A Gateway that was
// already running is left exactly as it was found.

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const node = (script: string, args: string[] = [], stdio: "inherit" | "pipe" = "pipe") =>
  execFileSync(process.execPath, [path.join(ROOT, script), ...args], { cwd: ROOT, stdio, encoding: "utf8" });

export default function setup(): () => void {
  node("services/fieldwork/tools/reset-data.js");

  let startedHere = false;
  try {
    node("scripts/gateway.mjs", ["status"]);
  } catch {
    node("scripts/gateway.mjs", ["start"], "inherit");
    startedHere = true;
  }

  return () => {
    if (startedHere) node("scripts/gateway.mjs", ["stop"], "inherit");
  };
}
