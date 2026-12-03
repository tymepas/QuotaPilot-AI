// Network exposure of the GraftCode Gateway (gg.exe) on Windows.
//
// Gateway 1.5.1 has no listen-address option: it always listens on all network interfaces.
// It also has no authentication. The project therefore relies on a Windows Firewall rule
// that blocks inbound connections to THIS project's gg.exe on every profile. Loopback
// traffic is not filtered by Windows Firewall, so local Graft, MCP and dashboard calls
// keep working.
//
// This module only READS firewall state (no elevation needed). It never changes it.
// It reads the EFFECTIVE policy (the "ActiveStore": local rules merged with any Group
// Policy), not just the rules stored locally, so a rule that is stored but not enforced
// does not count.

import { execFileSync } from "node:child_process";

export const BLOCK_RULE_NAME = "QuotaPilot-Gateway-Block-Inbound";
export const BLOCK_RULE_DISPLAY_NAME = "QuotaPilot AI: block inbound to Gateway (gg.exe)";
export const PROFILE_NAMES = Object.freeze(["Domain", "Private", "Public"]);

const psQuote = (text) => `'${String(text).replaceAll("'", "''")}'`;

function powershell(script) {
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8", windowsHide: true, timeout: 60_000, stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** Commands for the product owner. Run in an ELEVATED PowerShell from the project root. */
export function remediation(exe) {
  return {
    apply: `New-NetFirewallRule -Name "${BLOCK_RULE_NAME}" -DisplayName "${BLOCK_RULE_DISPLAY_NAME}" -Direction Inbound -Action Block -Program ${psQuote(exe)} -Profile Any -Enabled True`,
    rollback: `Remove-NetFirewallRule -Name "${BLOCK_RULE_NAME}"`,
    effect: "Blocks every inbound connection from other machines to this project's gg.exe on the Domain, Private and Public profiles. "
      + "A block rule overrides the existing allow rules. Loopback (127.0.0.1) is not filtered, so the dashboard, generated Graft calls and local MCP clients keep working. "
      + "No other program, port or rule is changed.",
  };
}

const asList = (value) => (Array.isArray(value) ? value : [value].filter((item) => item !== null && item !== undefined));
const text = (value) => (value === null || value === undefined ? "" : String(value));

/**
 * Decides, from firewall state that has already been read, whether inbound access from
 * other machines to one executable is blocked on every profile. Pure: no I/O, so every
 * way the configuration can be missing or wrong is covered by unit tests.
 *
 * It fails closed. Anything that is absent, unreadable, partial or unexpected leaves
 * `verified` false, and `reasons` says why.
 *
 * @param {string} exe absolute path of this project's gg.exe
 * @param {unknown} data { profiles: [{ name, enabled, defaultInbound }], rules: [{ name, displayName, enabled, direction, action, profile, protocol, localPort, remoteAddress, program, primaryStatus }] }
 * @param {string} [platform]
 */
export function evaluateIsolation(exe, data, platform = "win32") {
  const result = {
    exe,
    platform,
    verified: false,
    // The Gateway is never described as loopback-bound: it is not.
    binding: "ALL_INTERFACES",
    method: "WINDOWS_FIREWALL_PROGRAM_BLOCK_RULE",
    policyStore: "ActiveStore",
    reasons: [],
    profiles: [],
    blockRule: null,
    allowRules: [],
    independentProbe: "NOT_PERFORMED",
  };
  if (platform !== "win32") {
    result.reasons.push("Automatic verification is only implemented for Windows Firewall.");
    return result;
  }
  if (typeof exe !== "string" || exe.trim() === "") {
    result.reasons.push("The Gateway executable path is not known.");
    return result;
  }
  if (!data || typeof data !== "object") {
    result.reasons.push("Windows Firewall state could not be read.");
    return result;
  }

  const profiles = asList(/** @type {any} */ (data).profiles).filter((p) => p && typeof p === "object");
  const rules = asList(/** @type {any} */ (data).rules).filter((r) => r && typeof r === "object");
  result.profiles = profiles.map((p) => ({ name: text(p.name), enabled: text(p.enabled) === "True", defaultInbound: text(p.defaultInbound) }));

  const sameProgram = (rule) => text(rule.program).toLowerCase() === exe.toLowerCase();
  // A rule the firewall could not apply (PrimaryStatus other than OK) is treated as absent.
  const enforced = (rule) => rule.primaryStatus === undefined || text(rule.primaryStatus) === "OK";
  const inbound = rules.filter((r) => sameProgram(r) && text(r.direction) === "Inbound" && text(r.enabled) === "True" && enforced(r));
  const allProfiles = (profile) => profile === "Any" || PROFILE_NAMES.every((name) => profile.split(/,\s*/).includes(name));
  const unrestricted = (r) => text(r.protocol) === "Any" && text(r.localPort) === "Any" && text(r.remoteAddress) === "Any";
  const describe = (r) => ({ name: text(r.name), displayName: text(r.displayName), action: text(r.action), profile: text(r.profile), protocol: text(r.protocol), localPort: text(r.localPort), remoteAddress: text(r.remoteAddress) });

  result.allowRules = inbound.filter((r) => text(r.action) === "Allow").map(describe);
  const block = inbound.find((r) => text(r.action) === "Block" && allProfiles(text(r.profile)) && unrestricted(r)) ?? null;
  result.blockRule = block ? describe(block) : null;

  for (const name of PROFILE_NAMES) {
    const profile = result.profiles.find((p) => p.name === name);
    if (!profile || !profile.enabled) result.reasons.push(`Windows Firewall is not enabled on the ${name} profile.`);
  }
  if (!block) {
    const partial = inbound.find((r) => text(r.action) === "Block");
    result.reasons.push(partial
      ? "A block rule exists for gg.exe but does not cover every profile, protocol, port and remote address."
      : `No enabled inbound block rule exists for this project's gg.exe${result.allowRules.length ? ` (and ${result.allowRules.length} inbound allow rule(s) do)` : ""}.`);
  }
  result.verified = result.reasons.length === 0;
  return result;
}

/** Reads the effective firewall profiles and the effective rules for one executable. Throws when it cannot. */
export function readFirewallState(exe) {
  return JSON.parse(powershell(`
$ErrorActionPreference = 'Stop'
$exe = ${psQuote(exe)}
$profiles = @(Get-NetFirewallProfile -PolicyStore ActiveStore | ForEach-Object { [ordered]@{ name = "$($_.Name)"; enabled = "$($_.Enabled)"; defaultInbound = "$($_.DefaultInboundAction)" } })
$rules = @(Get-NetFirewallApplicationFilter -PolicyStore ActiveStore -ErrorAction SilentlyContinue | Where-Object { "$($_.Program)" -ieq $exe } | ForEach-Object {
  $f = $_
  $r = $f | Get-NetFirewallRule
  $p = $r | Get-NetFirewallPortFilter
  $a = $r | Get-NetFirewallAddressFilter
  [ordered]@{ name = "$($r.Name)"; displayName = "$($r.DisplayName)"; enabled = "$($r.Enabled)"; direction = "$($r.Direction)"; action = "$($r.Action)"; profile = "$($r.Profile)"; protocol = "$($p.Protocol)"; localPort = "$($p.LocalPort)"; remoteAddress = "$($a.RemoteAddress)"; program = "$($f.Program)"; primaryStatus = "$($r.PrimaryStatus)" }
})
[ordered]@{ profiles = $profiles; rules = $rules } | ConvertTo-Json -Depth 5 -Compress
`));
}

/**
 * Reads the effective firewall state for one executable and decides whether inbound
 * access from other machines is blocked on every profile.
 * @param {string} exe absolute path of this project's gg.exe
 */
export function checkIsolation(exe) {
  if (process.platform !== "win32") return evaluateIsolation(exe, null, process.platform);
  let data = null;
  try {
    data = readFirewallState(exe);
  } catch {
    data = null;
  }
  return evaluateIsolation(exe, data, "win32");
}

/** TCP listeners owned by a process: the truthful picture of what the Gateway is bound to. */
export function listenersOf(pid) {
  if (process.platform !== "win32" || !Number.isInteger(pid)) return [];
  try {
    const out = powershell(`@(Get-NetTCPConnection -State Listen -OwningProcess ${pid} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.LocalAddress)|$($_.LocalPort)" }) -join ","`);
    return out ? out.split(",").map((entry) => { const [address, port] = entry.split("|"); return { address, port: Number(port) }; }) : [];
  } catch {
    return [];
  }
}
