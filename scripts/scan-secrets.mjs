// Secret-exposure scan. Reports file, line and rule only; a matched value is never printed.
//   npm run security:scan
//
// Scans:
//   1. every file Git tracks or would track (not ignored), for the real secret values from .env
//      and for secret-shaped text;
//   2. the built browser bundle (web/.next/static) and local evidence (logs/, playwright-report/,
//      test-results/) for the real secret values, since those could be shared or screenshotted.
// Also checks that .env is ignored and untracked, and that .npmrc carries no credentials.
// Compressed Playwright traces (*.zip) cannot be scanned as text and are skipped.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ENV_FILE, ROOT, readSecret } from "./lib/env.mjs";

const SECRET_NAMES = ["GC_PROJECT_KEY", "OPENAI_API_KEY"];
const MAX_BYTES = 8 * 1024 * 1024;
const BINARY_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".zip", ".exe", ".dll", ".node", ".pdf", ".webm"]);

const SHAPE_RULES = [
  { rule: "jwt-shaped token", pattern: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/ },
  { rule: "OpenAI-style key", pattern: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { rule: "private key block", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { rule: "npm registry credential", pattern: /(_authToken|_auth|_password)\s*=/, onlyIn: /(^|\/)\.npmrc$/ },
  { rule: "secret exposed with NEXT_PUBLIC_", pattern: /NEXT_PUBLIC_[A-Z0-9_]*(KEY|SECRET|TOKEN|PASSWORD)/ },
  { rule: "secret assigned in source", pattern: /\b(GC_PROJECT_KEY|OPENAI_API_KEY)\s*[=:]\s*["']?[A-Za-z0-9_\-.:]{24,}/ },
];

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function secretValues() {
  const values = [];
  for (const name of SECRET_NAMES) {
    const value = readSecret(name);
    if (value.length < 12) continue;
    values.push({ name, value });
    const bare = /^[^:.]+:(.+)$/.exec(value);
    if (bare && bare[1].length >= 20) values.push({ name: `${name} (token part)`, value: bare[1] });
  }
  return values;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function readText(file) {
  if (BINARY_EXT.has(path.extname(file).toLowerCase())) return null;
  const stat = fs.statSync(file);
  if (stat.size > MAX_BYTES) return null;
  const buffer = fs.readFileSync(file);
  if (buffer.subarray(0, 4096).includes(0)) return null;
  return buffer.toString("utf8");
}

const findings = [];
const report = (file, line, rule) => findings.push({ file: path.relative(ROOT, file).replaceAll("\\", "/"), line, rule });

function scan(file, { values, shapes }) {
  const text = readText(file);
  if (text === null) return false;
  const lines = text.split(/\r?\n/);
  lines.forEach((content, index) => {
    for (const { name, value } of values) if (content.includes(value)) report(file, index + 1, `value of ${name}`);
    if (!shapes) return;
    const relative = path.relative(ROOT, file).replaceAll("\\", "/");
    for (const { rule, pattern, onlyIn } of SHAPE_RULES) {
      if (onlyIn && !onlyIn.test(relative)) continue;
      if (pattern.test(content)) report(file, index + 1, rule);
    }
  });
  return true;
}

const values = secretValues();
const problems = [];

// 1. Git hygiene for the environment file.
if (fs.existsSync(ENV_FILE)) {
  try {
    git(["check-ignore", "-q", ".env"]);
  } catch {
    problems.push(".env is not ignored by Git");
  }
  if (git(["ls-files", "--", ".env"]).trim()) problems.push(".env is tracked by Git");
}

// 2. Files Git tracks or would track.
const tracked = git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean);
let scannedTracked = 0;
for (const relative of tracked) {
  const file = path.join(ROOT, relative);
  if (!fs.existsSync(file)) continue;
  // This file contains the detection patterns themselves, not secrets.
  const shapes = relative !== "scripts/scan-secrets.mjs";
  if (scan(file, { values, shapes })) scannedTracked += 1;
}

// 3. Browser bundle and local evidence: real secret values only.
let scannedArtifacts = 0;
for (const dir of ["web/.next/static", "logs", "playwright-report", "test-results"]) {
  for (const file of walk(path.join(ROOT, dir))) if (scan(file, { values, shapes: false })) scannedArtifacts += 1;
}

console.log(`[security] secret values checked: ${values.length ? SECRET_NAMES.filter((n) => readSecret(n).length >= 12).join(", ") : "none available (.env missing), shape rules only"}`);
console.log(`[security] scanned ${scannedTracked} trackable files (values + shape rules) and ${scannedArtifacts} bundle/evidence files (values)`);
for (const problem of problems) console.error(`[security] PROBLEM ${problem}`);
for (const finding of findings) console.error(`[security] FINDING ${finding.file}:${finding.line}  ${finding.rule}`);

if (problems.length || findings.length) {
  console.error(`[security] FAILED: ${problems.length + findings.length} issue(s). Values are deliberately not shown.`);
  process.exit(1);
}
console.log("[security] OK: no secret values or secret-shaped text found; .env is ignored and untracked.");
