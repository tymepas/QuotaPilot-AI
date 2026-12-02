#!/usr/bin/env node
// Creates this installation's local security material in .quotapilot/ (git-ignored):
// the operator record, the session secret and the grant signing key pair.
//
//   npm run operator:set-code                RECOMMENDED. Asks for an access code of your own
//                                            at a hidden prompt (typed twice). The code is never
//                                            displayed, never written in clear and never passed on
//                                            a command line: only its salted hash is stored.
//                                            Same as: node scripts/operator-init.mjs --prompt
//   npm run operator:init                    create whatever is missing; keep the rest. A missing
//                                            access code is GENERATED and written once to
//                                            .quotapilot/operator-access-code.txt for the operator
//                                            to read and then delete.
//   npm run operator:init -- --rotate-code   issue a new generated access code
//   npm run operator:init -- --rotate-keys   new signing keys and session secret
//                                            (signs everyone out; restart the Gateway and the dashboard)
//   npm run operator:init -- --operator-id <id>   set the operator ID used in the audit trail
//
// Nothing secret is ever printed, and an access code is never accepted as a command-line
// argument or an environment variable (both end up in shell history and process lists).

import path from "node:path";
import { ROOT, securityDir } from "./lib/env.mjs";
import { ACCESS_CODE_MIN_LENGTH, FILES, accessCodeProblem, ensureSecurityMaterial, normaliseAccessCode } from "./lib/security.mjs";

const argv = process.argv.slice(2);
const idIndex = argv.indexOf("--operator-id");
const operatorId = idIndex >= 0 ? argv[idIndex + 1] : undefined;
if (operatorId !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/.test(operatorId)) {
  console.error("[operator] --operator-id must be 2-40 letters, digits, dots, dashes or underscores.");
  process.exit(1);
}
const interactive = argv.includes("--prompt");

/** Reads one line from the terminal without showing what is typed. */
function readHidden(question) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    process.stdout.write(question);
    let value = "";
    const finish = (error) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener("data", onData);
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\r" || char === "\n") return finish(null);
        if (char === "\u0003") return finish(new Error("cancelled")); // Ctrl+C
        if (char === "\u0008" || char === "\u007f") value = value.slice(0, -1); // Backspace
        else if (char >= " ") value += char;
      }
      return undefined;
    };
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

async function chooseAccessCode() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || typeof process.stdin.setRawMode !== "function") {
    console.error("[operator] The hidden prompt needs a real terminal. Run this command yourself in a PowerShell window:");
    console.error("[operator]   npm run operator:set-code");
    console.error("[operator] Nothing was changed.");
    process.exit(3);
  }
  console.log(`[operator] Choose your operator access code: at least ${ACCESS_CODE_MIN_LENGTH} characters, at least six different ones.`);
  console.log("[operator] Typing is hidden. Letter case and surrounding spaces do not count. Use a code you use nowhere else.");
  for (let attempt = 1; attempt <= 3; attempt++) {
    const first = await readHidden("[operator] Access code: ");
    const problem = accessCodeProblem(first);
    if (problem) {
      console.error(`[operator] ${problem}`);
      continue;
    }
    const second = await readHidden("[operator] Type it again: ");
    if (normaliseAccessCode(first) === normaliseAccessCode(second)) return first;
    console.error("[operator] The two entries do not match.");
  }
  console.error("[operator] No access code was set. Nothing was changed.");
  process.exit(1);
  return "";
}

let accessCode;
if (interactive) {
  try {
    accessCode = await chooseAccessCode();
  } catch {
    console.error("\n[operator] Cancelled. Nothing was changed.");
    process.exit(1);
  }
}

const dir = securityDir();
const { created, kept } = ensureSecurityMaterial(dir, {
  operatorId,
  rotateCode: argv.includes("--rotate-code") || operatorId !== undefined,
  rotateKeys: argv.includes("--rotate-keys"),
  accessCode,
});
const shown = path.relative(ROOT, dir) || dir;

console.log(`[operator] security folder: ${shown} (git-ignored)`);
console.log(`[operator] created: ${created.length ? created.join(", ") : "nothing"}`);
console.log(`[operator] kept:    ${kept.length ? kept.join(", ") : "nothing"}`);
if (interactive) {
  console.log("[operator] Your access code is set. It is stored only as a salted hash: it was not displayed and is not written anywhere in clear.");
} else if (created.includes(FILES.accessCode)) {
  console.log(`[operator] The operator access code was written to ${path.join(shown, FILES.accessCode)}.`);
  console.log("[operator] Open that file, note the code, then delete the file. The code is not shown here and is stored only as a salted hash.");
  console.log("[operator] To choose your own code at a hidden prompt instead, run: npm run operator:set-code");
}
if (created.includes(FILES.publicKey)) {
  console.log("[operator] Restart the Gateway (npm run gateway:stop, then npm run gateway:start) so the backend receives the new verification key.");
}
