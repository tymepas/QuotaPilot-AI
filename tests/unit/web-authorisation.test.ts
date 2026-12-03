// The web server's side of authorisation, checked against the backend's side.
//
// NOT an integration test: no Gateway and no network. The web app's grant signer
// (web/lib/server/grants.ts) and the backend's verifier (services/fieldwork/src/auth.js)
// are two implementations of one format. If they drift apart, every change would be
// refused, and the Gateway-level write tests that would notice run only behind the
// verified network gate. This test signs with the web code and verifies and saves with the
// backend code, in this process, on throw-away security material and a throw-away store.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FILES, accessCodeProblem, ensureSecurityMaterial, readPublicKey } from "../../scripts/lib/security.mjs";
import authModule from "../../services/fieldwork/src/auth.js";
import { createHarness, registration } from "../../services/fieldwork/tests/helpers/harness.js";
import { GRANT_LIFETIME_SECONDS } from "../../web/lib/server/config";
import { signGrant } from "../../web/lib/server/grants";
import { accessCodeMatches, grantSigningKey, loadOperator, securityConfigured, sessionSecret } from "../../web/lib/server/security";

type Harness = ReturnType<typeof createHarness>;

let h: Harness;
let securityDir: string;
let emptyDir: string;
const savedSecurityDir = process.env.QUOTAPILOT_SECURITY_DIR;

beforeAll(() => {
  h = createHarness({ mode: "test", writes: true });
  securityDir = fs.mkdtempSync(path.join(os.tmpdir(), "quotapilot-unit-security-"));
  emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "quotapilot-unit-security-"));
  ensureSecurityMaterial(securityDir, { operatorId: "ops-lead" });
  process.env.QUOTAPILOT_SECURITY_DIR = securityDir;
  // The backend is given this installation's PUBLIC key only, as the Gateway launcher does.
  process.env.QUOTAPILOT_GRANT_PUBLIC_KEY = readPublicKey(securityDir)!;
});

afterAll(() => {
  if (savedSecurityDir === undefined) delete process.env.QUOTAPILOT_SECURITY_DIR;
  else process.env.QUOTAPILOT_SECURITY_DIR = savedSecurityDir;
  h.cleanup();
  fs.rmSync(securityDir, { recursive: true, force: true });
  fs.rmSync(emptyDir, { recursive: true, force: true });
});

describe("a grant signed by the web server", () => {
  it("is accepted by the backend's verifier for exactly that operation and data", () => {
    const args = [JSON.stringify(registration())];
    const grant = signGrant("registerProject", args, "ops-lead");
    const verified = authModule.verifyGrant({ grant, operation: "registerProject", args, usedGrants: [] });
    expect(verified.actor).toBe("ops-lead");
    expect(verified.jti).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(verified.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(GRANT_LIFETIME_SECONDS);
    expect(GRANT_LIFETIME_SECONDS).toBeLessThanOrEqual(authModule.MAX_LIFETIME_SECONDS);

    const code = (fn: () => unknown) => { try { fn(); return null; } catch (err) { return (err as { code?: string }).code; } };
    expect(code(() => authModule.verifyGrant({ grant, operation: "recordSnapshot", args, usedGrants: [] }))).toBe("GRANT_MISMATCH");
    expect(code(() => authModule.verifyGrant({ grant, operation: "registerProject", args: [`${args[0]} `], usedGrants: [] }))).toBe("GRANT_MISMATCH");
    expect(code(() => authModule.verifyGrant({ grant, operation: "registerProject", args, usedGrants: [{ jti: verified.jti }] }))).toBe("GRANT_REPLAYED");
  });

  it("binds two-argument operations the same way on both sides", () => {
    const args = ["project-snapshots", "project_id,snapshot_at,gross_completes,rejected_completes\nQP-2602,2026-12-03T08:00:00Z,500,17\n"];
    const grant = signGrant("importCsv", args, "ops-lead");
    expect(authModule.verifyGrant({ grant, operation: "importCsv", args, usedGrants: [] }).actor).toBe("ops-lead");
  });

  it("saves a change in the backend, attributed to the operator the web server named", () => {
    const args = [JSON.stringify(registration({ projectId: "QP-2710" }))];
    const grant = signGrant("registerProject", args, "ops-lead");
    const saved = h.writeWith("registerProject", args, grant);
    expect(saved).toMatchObject({ ok: true, data: { saved: true, recordedBy: "ops-lead", projectIds: ["QP-2710"] } });
    // Single use.
    expect(h.writeWith("registerProject", args, grant)).toMatchObject({ ok: false, error: { code: "GRANT_REPLAYED" } });
    const trail = h.read("getAuditTrail", "QP-2710").data;
    expect(trail.events.map((e: { actor: string; operation: string }) => [e.operation, e.actor])).toEqual([["registerProject", "ops-lead"]]);
    // The grant itself is not stored or returned anywhere.
    expect(fs.readFileSync(h.file, "utf8")).not.toContain(grant);
    expect(JSON.stringify(saved)).not.toContain(grant);
  });

  it("cannot be produced without the signing key", () => {
    process.env.QUOTAPILOT_SECURITY_DIR = emptyDir;
    try {
      expect(grantSigningKey()).toBeNull();
      expect(() => signGrant("registerProject", ["{}"], "ops-lead")).toThrow(/no grant signing key/);
    } finally {
      process.env.QUOTAPILOT_SECURITY_DIR = securityDir;
    }
  });
});

describe("operator identification material", () => {
  it("is complete after operator:init and absent before it", () => {
    expect(securityConfigured()).toBe(true);
    expect(loadOperator()?.operatorId).toBe("ops-lead");
    expect(sessionSecret()?.length).toBeGreaterThanOrEqual(32);
    process.env.QUOTAPILOT_SECURITY_DIR = emptyDir;
    try {
      expect(securityConfigured()).toBe(false);
      expect(loadOperator()).toBeNull();
      expect(sessionSecret()).toBeNull();
    } finally {
      process.env.QUOTAPILOT_SECURITY_DIR = securityDir;
    }
  });

  it("stores the access code only as a salted hash", () => {
    const code = fs.readFileSync(path.join(securityDir, FILES.accessCode), "utf8").trim();
    const record = fs.readFileSync(path.join(securityDir, FILES.operator), "utf8");
    expect(record).not.toContain(code);
    expect(record).not.toContain(code.replaceAll("-", ""));
  });

  it("accepts the issued access code and nothing else", () => {
    const operator = loadOperator()!;
    const code = fs.readFileSync(path.join(securityDir, FILES.accessCode), "utf8").trim();
    expect(accessCodeMatches(operator, code)).toBe(true);
    expect(accessCodeMatches(operator, `  ${code.toLowerCase()}  `)).toBe(true); // typed in lower case with stray spaces
    const wrong = `${code.slice(0, -1)}${code.endsWith("A") ? "B" : "A"}`;
    for (const attempt of [wrong, code.replaceAll("-", ""), code.slice(0, 10), "", "   ", "operator", "x".repeat(500)]) {
      expect(accessCodeMatches(operator, attempt)).toBe(false);
    }
  });

  it("ignores an operator record that has been damaged or simplified", () => {
    const file = path.join(securityDir, FILES.operator);
    const original = fs.readFileSync(file, "utf8");
    try {
      for (const broken of ["not json", JSON.stringify({ operatorId: "ops-lead" }), JSON.stringify({ operatorId: "../admin", accessCode: JSON.parse(original).accessCode }), JSON.stringify({ operatorId: "ops-lead", accessCode: { algorithm: "plain", value: "letmein" } })]) {
        fs.writeFileSync(file, broken);
        expect(loadOperator()).toBeNull();
        expect(securityConfigured()).toBe(false);
      }
    } finally {
      fs.writeFileSync(file, original);
    }
    expect(securityConfigured()).toBe(true);
  });
});

describe("an access code the operator chose at the hidden prompt", () => {
  // A made-up code used only by this test, on a throw-away folder.
  const CHOSEN = "Harbour-Lantern 47 green";

  it("is stored only as a salted hash, with no clear-text file, and replaces a generated code", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quotapilot-unit-security-"));
    try {
      ensureSecurityMaterial(dir, { operatorId: "ops-lead" });
      const generated = fs.readFileSync(path.join(dir, FILES.accessCode), "utf8").trim();
      const keysBefore = fs.readFileSync(path.join(dir, FILES.publicKey), "utf8");

      const { created, kept } = ensureSecurityMaterial(dir, { accessCode: CHOSEN });
      expect(created).toEqual([FILES.operator]);
      expect(kept).toEqual(expect.arrayContaining([FILES.privateKey, FILES.publicKey, FILES.sessionSecret]));
      // The clear-text file of the old generated code is gone, and nothing in the folder holds the chosen code.
      expect(fs.existsSync(path.join(dir, FILES.accessCode))).toBe(false);
      for (const name of fs.readdirSync(dir)) {
        const content = fs.readFileSync(path.join(dir, name), "utf8").toUpperCase();
        expect(content).not.toContain(CHOSEN.toUpperCase());
        expect(content).not.toContain("HARBOUR");
      }
      // Keys are untouched: choosing a code signs nobody out and needs no Gateway restart.
      expect(fs.readFileSync(path.join(dir, FILES.publicKey), "utf8")).toBe(keysBefore);

      process.env.QUOTAPILOT_SECURITY_DIR = dir;
      const operator = loadOperator()!;
      expect(operator.operatorId).toBe("ops-lead");
      expect(accessCodeMatches(operator, CHOSEN)).toBe(true);
      expect(accessCodeMatches(operator, `  ${CHOSEN.toLowerCase()} `)).toBe(true);
      for (const attempt of [generated, CHOSEN.slice(0, -1), `${CHOSEN}x`, CHOSEN.replaceAll(" ", ""), ""]) expect(accessCodeMatches(operator, attempt)).toBe(false);
    } finally {
      process.env.QUOTAPILOT_SECURITY_DIR = securityDir;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("must be long and varied enough, and the refusal never repeats it", () => {
    expect(accessCodeProblem(CHOSEN)).toBeNull();
    for (const weak of ["short", "12345678901", "aaaaaaaaaaaaaaaa", "ababababababab", "   padded   ", "x".repeat(200), 12345678901234]) {
      const problem = accessCodeProblem(weak);
      expect(problem).not.toBeNull();
      if (typeof weak === "string" && weak.trim().length > 3) expect(problem).not.toContain(weak.trim());
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quotapilot-unit-security-"));
    try {
      expect(() => ensureSecurityMaterial(dir, { accessCode: "short" })).toThrow("The chosen access code is not acceptable.");
      // Refused before anything was created: no operator record, no keys, no session secret.
      expect(fs.readdirSync(dir)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
