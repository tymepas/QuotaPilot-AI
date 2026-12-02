import { describe, expect, it } from "vitest";
import { BLOCK_RULE_NAME, evaluateIsolation } from "../../scripts/lib/network.mjs";

// The decision that opens the write surface, on firewall state supplied by the test.
// No firewall is read or changed here. Every way the configuration can be absent or wrong
// must leave isolation unverified, because the launcher enables changes only when it is.

const EXE = "E:\\Event Files\\05th_Dec_BuildWithoutAPI\\quotapilot-ai\\gg.exe";

const profiles = (overrides: Record<string, string> = {}) =>
  ["Domain", "Private", "Public"].map((name) => ({ name, enabled: overrides[name] ?? "True", defaultInbound: "Block" }));

const blockRule = (overrides: Record<string, string> = {}) => ({
  name: BLOCK_RULE_NAME, displayName: "QuotaPilot AI: block inbound to Gateway (gg.exe)", enabled: "True", direction: "Inbound", action: "Block",
  profile: "Any", protocol: "Any", localPort: "Any", remoteAddress: "Any", program: EXE, primaryStatus: "OK", ...overrides,
});

const allowRule = (overrides: Record<string, string> = {}) => ({
  name: "TCP Query User{example}", displayName: "gg.exe", enabled: "True", direction: "Inbound", action: "Allow",
  profile: "Public", protocol: "TCP", localPort: "Any", remoteAddress: "Any", program: EXE.toLowerCase(), primaryStatus: "OK", ...overrides,
});

const state = (rules: unknown[], profileOverrides: Record<string, string> = {}) => ({ profiles: profiles(profileOverrides), rules });

describe("network isolation decision", () => {
  it("is verified only by an enabled, unrestricted inbound block rule for this gg.exe on every profile", () => {
    const result = evaluateIsolation(EXE, state([allowRule(), allowRule({ protocol: "UDP" }), blockRule()]));
    expect(result.verified).toBe(true);
    expect(result.reasons).toEqual([]);
    expect(result.blockRule).toMatchObject({ name: BLOCK_RULE_NAME, action: "Block", profile: "Any" });
    // A block rule overrides allow rules, which are still reported.
    expect(result.allowRules).toHaveLength(2);
    // Configuration only: this is never presented as a connection test, or as a loopback binding.
    expect(result.independentProbe).toBe("NOT_PERFORMED");
    expect(result.binding).toBe("ALL_INTERFACES");
    expect(result.policyStore).toBe("ActiveStore");
  });

  it("accepts a rule that lists all three profiles by name, and a path that differs only in letter case", () => {
    expect(evaluateIsolation(EXE, state([blockRule({ profile: "Domain, Private, Public" })])).verified).toBe(true);
    expect(evaluateIsolation(EXE, state([blockRule({ program: EXE.toUpperCase() })])).verified).toBe(true);
  });

  const unverified: Array<[string, unknown, RegExp]> = [
    ["no rule at all", state([]), /No enabled inbound block rule/],
    ["only allow rules", state([allowRule()]), /No enabled inbound block rule.*1 inbound allow rule/],
    ["the block rule is disabled", state([blockRule({ enabled: "False" })]), /No enabled inbound block rule/],
    ["the block rule is for another program", state([blockRule({ program: "C:\\Other\\gg.exe" })]), /No enabled inbound block rule/],
    ["the block rule is for a copy of gg.exe in another folder", state([blockRule({ program: "E:\\Event Files\\copy\\quotapilot-ai\\gg.exe" })]), /No enabled inbound block rule/],
    ["the block rule is outbound", state([blockRule({ direction: "Outbound" })]), /No enabled inbound block rule/],
    ["the rule allows instead of blocks", state([blockRule({ action: "Allow" })]), /No enabled inbound block rule/],
    ["the block rule covers one profile", state([blockRule({ profile: "Public" })]), /does not cover every profile/],
    ["the block rule covers two profiles", state([blockRule({ profile: "Private, Public" })]), /does not cover every profile/],
    ["the block rule covers one protocol", state([blockRule({ protocol: "TCP" })]), /does not cover every profile, protocol/],
    ["the block rule covers one port", state([blockRule({ localPort: "81" })]), /does not cover every profile, protocol, port/],
    ["the block rule covers some remote addresses", state([blockRule({ remoteAddress: "LocalSubnet" })]), /remote address/],
    ["the firewall could not apply the rule", state([blockRule({ primaryStatus: "Error" })]), /No enabled inbound block rule/],
    ["the firewall is off on the Public profile", state([blockRule()], { Public: "False" }), /not enabled on the Public profile/],
    ["the firewall is off on the Domain profile", state([blockRule()], { Domain: "False" }), /not enabled on the Domain profile/],
    ["a profile is missing from the report", { profiles: profiles().slice(0, 2), rules: [blockRule()] }, /not enabled on the Public profile/],
    ["the firewall state could not be read", null, /could not be read/],
    ["the firewall state is not an object", "True", /could not be read/],
    ["the report has no profiles and no rules", {}, /not enabled on the Domain profile/],
    ["the rule list is malformed", { profiles: profiles(), rules: ["Block", null, 7] }, /No enabled inbound block rule/],
  ];

  it.each(unverified)("is NOT verified when %s", (_label, data, reason) => {
    const result = evaluateIsolation(EXE, data);
    expect(result.verified).toBe(false);
    expect(result.blockRule === null || result.reasons.length > 0).toBe(true);
    expect(result.reasons.join(" ")).toMatch(reason);
  });

  it("is NOT verified on any platform other than Windows, whatever the state says", () => {
    for (const platform of ["linux", "darwin"]) {
      const result = evaluateIsolation(EXE, state([blockRule()]), platform);
      expect(result.verified).toBe(false);
      expect(result.reasons).toEqual(["Automatic verification is only implemented for Windows Firewall."]);
    }
  });

  it("is NOT verified when the executable path is unknown", () => {
    expect(evaluateIsolation("", state([blockRule({ program: "" })])).verified).toBe(false);
  });

  it("reports every problem, not just the first", () => {
    const result = evaluateIsolation(EXE, state([allowRule()], { Private: "False", Public: "False" }));
    expect(result.reasons).toHaveLength(3);
  });
});
