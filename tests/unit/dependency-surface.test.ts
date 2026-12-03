// The dependency the OpenAI Agents SDK brings for archive handling (tar), and why it matters.
//
// @openai/agents-core 0.23.1 pins tar 7.5.22, which has high-severity advisories (archive
// extraction and parsing). This project overrides it to a patched tar 8 (root package.json,
// "overrides"), and does not use the one SDK module that needs tar at all (the Docker sandbox).
// These tests keep both facts true: if the override is dropped, or if the application starts
// loading tar, a test fails instead of an audit warning being discovered later.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");
const webRequire = createRequire(path.join(ROOT, "web", "package.json"));
const coreRequire = createRequire(webRequire.resolve("@openai/agents-core"));
/** A package manifest read from disk: the SDK packages do not export theirs to require(). */
const manifestOf = (resolve: NodeJS.Require, name: string) => {
  let dir = path.dirname(resolve.resolve(name));
  while (!fs.existsSync(path.join(dir, "package.json")) || JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).name !== name) dir = path.dirname(dir);
  return { dir, manifest: JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) };
};
const loaded = (pattern: RegExp) => Object.keys(webRequire.cache).filter((file) => pattern.test(file.replaceAll("\\", "/")));
const TAR = /\/node_modules\/tar\//;

describe("the Agents SDK's tar dependency", () => {
  it("is overridden to a patched version, for the SDK only", () => {
    const root = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    expect(root.overrides).toEqual({ "@openai/agents-core": { tar: "8.1.2" } });
    // What the SDK asks for, and what it actually gets.
    expect(manifestOf(webRequire, "@openai/agents-core").manifest.dependencies.tar).toBe("7.5.22");
    // Read from disk, not required: this test must not be what loads tar.
    const installed = JSON.parse(fs.readFileSync(coreRequire.resolve("tar/package.json"), "utf8")).version as string;
    const [major, minor, patch] = installed.split(".").map(Number);
    // Every advisory reported against 7.5.22 is fixed by 8.0.2 at the latest.
    expect(major > 8 || (major === 8 && (minor > 0 || patch >= 2)), `tar ${installed}`).toBe(true);
    // The SDK itself was neither downgraded nor replaced.
    expect(manifestOf(webRequire, "@openai/agents").manifest.version).toBe("0.23.1");
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, "web", "package.json"), "utf8")).dependencies["@openai/agents"]).toBe("0.23.1");
  });

  it("is not loaded by anything the application uses from the SDK", () => {
    expect(loaded(TAR)).toEqual([]);
    const sdk = webRequire("@openai/agents");
    // Every SDK symbol the application imports (web/lib/copilot/engine.ts and mcp.ts).
    for (const name of ["Agent", "Runner", "tool", "Usage", "OpenAIProvider", "setTracingDisabled", "MaxTurnsExceededError", "ModelBehaviorError", "MCPServerStreamableHttp", "createMCPToolStaticFilter", "getAllMcpTools"]) {
      expect(typeof sdk[name], name).toBe("function");
    }
    sdk.setTracingDisabled(true);
    new sdk.MCPServerStreamableHttp({ url: "http://127.0.0.1:81/mcp", name: "probe", toolFilter: sdk.createMCPToolStaticFilter({ allowed: ["getDeliveryForecast"] }) });
    new sdk.Runner({ tracingDisabled: true });
    new sdk.OpenAIProvider({ apiKey: "placeholder-not-a-key" });
    expect(loaded(TAR)).toEqual([]);
    // The application's own source names neither tar nor the SDK's sandbox entry points.
    const sources = ["web/lib/copilot/engine.ts", "web/lib/copilot/mcp.ts", "web/lib/copilot/guard.ts", "web/lib/server/investigations.ts", "web/app/copilot/actions.ts"];
    for (const file of sources) expect(fs.readFileSync(path.join(ROOT, file), "utf8"), file).not.toMatch(/["']tar["']|agents(-core)?\/sandbox/);
  });

  it("the one SDK module that needs tar still loads and works with the patched version", () => {
    // Loaded here deliberately; the application never does. It is the SDK's Docker sandbox client.
    expect(() => coreRequire("@openai/agents-core/sandbox/local")).not.toThrow();
    expect(loaded(TAR).length).toBeGreaterThan(0);
    // The only tar API that module uses: Header (encode, block) and Pax (encode). It writes headers; it extracts nothing.
    const source = fs.readFileSync(path.join(manifestOf(webRequire, "@openai/agents-core").dir, "dist", "sandbox", "sandboxes", "docker.js"), "utf8");
    expect([...new Set(source.match(/tar_1\.[A-Za-z]+/g))].sort()).toEqual(["tar_1.Header", "tar_1.Pax"]);
    const tar = coreRequire("tar");
    const header = new tar.Header({ path: "dir/file.txt", type: "File", mode: 0o644, size: 5, mtime: new Date(0) });
    expect(Boolean(header.encode())).toBe(false);
    expect(header.block.byteLength).toBe(512);
    const parsed = new tar.Header(header.block);
    expect({ path: parsed.path, type: parsed.type, size: parsed.size }).toEqual({ path: "dir/file.txt", type: "File", size: 5 });
    const long = new tar.Header({ path: `${"a".repeat(180)}/${"b".repeat(120)}.txt`, type: "File", mode: 0o644, size: 5, mtime: new Date(0) });
    expect(Boolean(long.encode())).toBe(true);
    const pax = new tar.Pax(long).encode();
    expect(pax.byteLength).toBeGreaterThan(0);
    expect(pax.byteLength % 512).toBe(0);
    const link = new tar.Header({ path: "dir/link", type: "SymbolicLink", linkpath: "file.txt", mode: 0o777, size: 0, mtime: new Date(0) });
    link.encode();
    expect(new tar.Header(link.block).linkpath).toBe("file.txt");
  });
});
