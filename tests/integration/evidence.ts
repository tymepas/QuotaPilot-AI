// Sanitised evidence of the copilot integration tests, written beside the other evidence
// files in logs/evidence (git-ignored). It never holds a grant, a key or a file path.

import fs from "node:fs";
import path from "node:path";
import { ROOT, RUN, expectNoSecrets } from "./support";

const FILE = path.join(ROOT, "logs", "evidence", "copilot-integration-evidence.json");

/** Adds one named section to the evidence file of this run. */
export function recordEvidence(section: string, value: unknown): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  let current: Record<string, unknown> = {};
  try {
    current = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    current = {};
  }
  // A new run starts a new file.
  if (current.runId !== RUN.runId) current = { runId: RUN.runId, note: "Mock mode. Real native MCP calls against the isolated test Gateway. No language model was called." };
  current[section] = value;
  current.capturedAt = new Date().toISOString();
  const text = `${JSON.stringify(current, null, 2)}\n`;
  expectNoSecrets(text);
  if (text.includes(RUN.storeDir)) throw new Error("evidence must not contain a file system path");
  fs.writeFileSync(FILE, text);
}
