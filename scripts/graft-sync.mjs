#!/usr/bin/env node
// Installs (or refreshes) the generated Graft client published by the running Gateway.
//
// The install coordinates are never guessed: they are read from the npm command the
// Gateway itself printed at startup (logs/gateway.log). The script then
//   1. writes the scoped registry line for @graft packages to the root .npmrc
//      (an unauthenticated registry URL: no token or credential is written), and
//   2. installs that exact package version into the web workspace.
//
//   npm run gateway:start
//   npm run graft:sync
//   npm run graft:sync -- --instance test   read the coordinates from the isolated test instance instead

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, gatewayConfig } from "./lib/env.mjs";

const instanceIndex = process.argv.indexOf("--instance");
const config = gatewayConfig(instanceIndex >= 0 ? process.argv[instanceIndex + 1] : "demo");
const fail = (message) => { console.error(`[graft-sync] ${message}`); process.exit(1); };

if (!fs.existsSync(config.logFile)) fail(`${path.relative(ROOT, config.logFile)} not found. Start the Gateway first: npm run gateway:start`);
const log = fs.readFileSync(config.logFile, "utf8");
const match = /npm install --registry (https:\/\/grft\.dev\/[A-Za-z0-9_-]+) (@graft\/[a-z0-9._-]+)@(\d+\.\d+\.\d+[A-Za-z0-9.+-]*)/.exec(log);
if (!match) fail("The Gateway log has no npm install command yet. Wait for \"Your module is ready to connect\", then retry.");
const [, registry, name, version] = match;

const npmrc = path.join(ROOT, ".npmrc");
const line = `@graft:registry=${registry}/`;
const existing = fs.existsSync(npmrc) ? fs.readFileSync(npmrc, "utf8").split(/\r?\n/) : [];
if (existing.some((l) => /_authToken|_auth=|_password/i.test(l))) fail(".npmrc contains credentials. Remove them: this project must not store registry credentials.");
const kept = existing.filter((l) => l.trim() !== "" && !l.startsWith("@graft:registry="));
fs.writeFileSync(npmrc, `${[...kept, line].join("\n")}\n`);
console.log(`[graft-sync] .npmrc: @graft packages resolve from the Gateway's registry (${new URL(registry).host}).`);

console.log(`[graft-sync] installing ${name}@${version} into the web workspace...`);
// name and version were validated by the pattern above, so the command line is safe to build.
execSync(`npm install ${name}@${version} --save-exact -w web`, { cwd: ROOT, stdio: "inherit" });
console.log(`[graft-sync] done. Generated Graft client: ${name}@${version}`);
