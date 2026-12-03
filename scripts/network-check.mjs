#!/usr/bin/env node
// Reports the network exposure of this project's GraftCode Gateway and whether the write
// surface may be enabled. Read-only: it changes nothing and needs no elevation.
//
//   npm run network:check            human-readable report; exit 0 when isolation is verified
//   npm run network:check -- --json  the same as JSON
//
// What "verified" means here: Windows Firewall is enabled on every profile AND an enabled
// inbound BLOCK rule covers this project's gg.exe on every profile, protocol, port and
// remote address. That is verification of the effective CONFIGURATION on this machine.
// It is not a connection test from another machine; that test is described at the end.

import fs from "node:fs";
import os from "node:os";
import { GATEWAY_INSTANCES, gatewayConfig } from "./lib/env.mjs";
import { checkIsolation, listenersOf, remediation } from "./lib/network.mjs";

const asJson = process.argv.includes("--json");
const exe = gatewayConfig("demo").exe;
const isolation = checkIsolation(exe);
const fix = remediation(exe);

const instances = GATEWAY_INSTANCES.map((name) => {
  const config = gatewayConfig(name);
  let info = null;
  try {
    info = JSON.parse(fs.readFileSync(config.pidFile, "utf8"));
  } catch {
    info = null;
  }
  const listeners = info ? listenersOf(info.pid) : [];
  return {
    instance: name,
    ports: { webSocket: config.wsPort, httpAndMcp: config.httpPort },
    running: listeners.length > 0,
    listeners,
    changesEnabled: info && listeners.length > 0 ? Boolean(info.writes?.enabled) : null,
  };
});

const lanAddresses = Object.values(os.networkInterfaces()).flat()
  .filter((entry) => entry && entry.family === "IPv4" && !entry.internal)
  .map((entry) => entry.address);

const report = {
  gatewayExecutableFound: fs.existsSync(exe),
  binding: "The Gateway listens on ALL network interfaces. Gateway 1.5.1 has no option to bind to loopback only.",
  authentication: "The Gateway has no authentication. Every public backend method is reachable by anything that can connect to it.",
  isolationVerified: isolation.verified,
  isolationMethod: isolation.method,
  problems: isolation.reasons,
  firewallProfiles: isolation.profiles,
  blockRule: isolation.blockRule,
  inboundAllowRules: isolation.allowRules,
  instances,
  writeSurface: isolation.verified
    ? "May be enabled: the launcher enables changes when a grant verification key is also present."
    : "Stays DISABLED. The launcher starts every instance read-only until isolation is verified.",
  independentProbe: {
    status: "NOT_PERFORMED",
    note: "A connection attempt from this same machine to its own LAN address is treated as local by Windows and proves nothing. Test from a second device on the same network.",
    fromAnotherDevice: lanAddresses.map((address) => `Test-NetConnection ${address} -Port ${gatewayConfig("demo").httpPort}`),
    expected: "TcpTestSucceeded : False while the Gateway is running",
  },
  remediation: isolation.verified ? null : fix,
  rollback: fix.rollback,
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const line = (label, value) => console.log(`  ${label.padEnd(26)} ${value}`);
  console.log("GraftCode Gateway network exposure");
  line("Gateway executable", report.gatewayExecutableFound ? "found (gg.exe in the project root)" : "NOT FOUND");
  line("Binding", "all network interfaces (not loopback-bound)");
  line("Authentication", "none");
  for (const profile of report.firewallProfiles) line(`Firewall: ${profile.name}`, profile.enabled ? "enabled" : "DISABLED");
  line("Inbound block rule", report.blockRule ? `${report.blockRule.name} (profile ${report.blockRule.profile})` : "none");
  line("Inbound allow rules", String(report.inboundAllowRules.length));
  for (const item of instances) {
    line(`Instance "${item.instance}"`, item.running
      ? `running; listening on ${item.listeners.map((l) => `${l.address}:${l.port}`).join(", ")}; changes ${item.changesEnabled ? "enabled" : "disabled"}`
      : "not running");
  }
  console.log("");
  console.log(report.isolationVerified
    ? "RESULT: inbound access from other machines is BLOCKED by configuration on every firewall profile."
    : "RESULT: network isolation is NOT verified. The write surface stays disabled.");
  for (const problem of report.problems) console.log(`  - ${problem}`);
  if (!report.isolationVerified) {
    console.log("\nRemediation (run once in an ELEVATED PowerShell, from the project root):");
    console.log(`  ${fix.apply}`);
    console.log(`\nEffect: ${fix.effect}`);
  }
  console.log(`\nRollback: ${fix.rollback}`);
  console.log("\nIndependent check (not performed here): from a second device on the same network, while the Gateway runs:");
  for (const cmd of report.independentProbe.fromAnotherDevice) console.log(`  ${cmd}`);
  console.log(`  Expected: ${report.independentProbe.expected}`);
}
process.exit(report.isolationVerified ? 0 : 1);
