import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Every run starts from the deterministic synthetic seed and an empty screenshot folder. */
export default function globalSetup(): void {
  const root = path.resolve(__dirname, "..", "..");
  execFileSync(process.execPath, [path.join(root, "services", "fieldwork", "tools", "reset-data.js")], { cwd: root, stdio: "pipe" });
  fs.mkdirSync(path.join(root, "test-results", "screenshots"), { recursive: true });
}
