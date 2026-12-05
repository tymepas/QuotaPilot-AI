import { describe, expect, it } from "vitest";
import { FINDING_TITLES, findingTitle } from "../../lib/findings";
import { quotaCellNames, quotaCellText } from "../../lib/quotas";
import { paramsFromActions, scenarioFromParams } from "../../lib/scenario";

describe("plain-language finding titles", () => {
  it("names the codes operators see, and keeps an unknown code readable instead of hiding it", () => {
    expect(findingTitle("COMMITMENT_TIMING_NOT_STATED")).toBe("Vendor delivery date not confirmed");
    expect(findingTitle("HARD_QUOTA_CELL_BEHIND_PACE")).toBe("Mandatory quota cell behind pace");
    expect(findingTitle("SOMETHING_NEW_FROM_THE_BACKEND")).toBe("Something new from the backend");
    expect(findingTitle("")).toBe("");
    // Titles are short labels, never a second message.
    for (const title of Object.values(FINDING_TITLES)) expect(title.length).toBeLessThanOrEqual(60);
  });
});

describe("quota cell names", () => {
  const groups = [
    { name: "Age band", cells: [{ cellId: "A18_34", label: "18-34" }, { cellId: "A55P", label: "55+" }] },
    { name: "Metro minimum", cells: [{ cellId: "METRO", label: "Metro cities" }] },
  ];

  it("resolves a cell from the project's own definitions", () => {
    const names = quotaCellNames(groups);
    expect(quotaCellText("A55P", names)).toBe("Age band 55+");
    expect(quotaCellText("METRO", names)).toBe("Metro minimum Metro cities");
  });

  it("accepts flat cell lists and never guesses an unknown cell", () => {
    const names = quotaCellNames([], [{ cellId: "F", label: "Female", groupName: "Gender" }]);
    expect(quotaCellText("F", names)).toBe("Gender Female");
    expect(quotaCellText("A55P", names)).toBe("quota cell A55P");
    expect(quotaCellText(null, names)).toBe("");
    expect(quotaCellText("X", quotaCellNames([{ name: "G", cells: [{ cellId: "X", label: null }] }]))).toBe("quota cell X");
  });
});

describe("hypothetical request delivery date", () => {
  it("sends a UTC form date as ISO 8601 UTC, and nothing when it is left empty", () => {
    const dated = scenarioFromParams("QP-2602", { run: "1", rv_1: "VN-101", rn_1: "50", rd_1: "2026-12-06T12:00" });
    expect(dated.actions).toEqual([{ type: "REQUEST_ADDITIONAL", vendorId: "VN-101", completes: "50", deliverBy: "2026-12-06T12:00:00Z" }]);
    const undated = scenarioFromParams("QP-2602", { run: "1", rv_1: "VN-101", rn_1: "50", rd_1: "" });
    expect(undated.actions).toEqual([{ type: "REQUEST_ADDITIONAL", vendorId: "VN-101", completes: "50" }]);
    // Anything unexpected is passed through for the backend to refuse with a named error.
    const odd = scenarioFromParams("QP-2602", { run: "1", rv_1: "VN-101", rn_1: "50", rd_1: "tomorrow" });
    expect((odd.actions as Array<Record<string, unknown>>)[0].deliverBy).toBe("tomorrow");
  });

  it("loads a dated request back into the form", () => {
    const query = new URLSearchParams(paramsFromActions([{ type: "REQUEST_ADDITIONAL", vendorId: "VN-101", completes: 50, deliverBy: "2026-12-06T12:00:00Z" }], 3));
    expect(query.get("rd_1")).toBe("2026-12-06T12:00");
  });
});
