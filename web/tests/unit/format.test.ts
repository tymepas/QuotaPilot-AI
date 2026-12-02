import { describe, expect, it } from "vitest";
import { formatAge, formatCount, formatDateTime, formatDay, formatPace, formatPct, formatRemaining, UNKNOWN } from "../../lib/format";
import { toErrorView, BackendError, ContractError, GatewayUnavailableError } from "../../lib/server/errors";
import { portfolioSchema, projectSummarySchema } from "../../lib/schemas";

describe("formatting", () => {
  it("formats counts, percentages and paces", () => {
    expect(formatCount(5300)).toBe("5,300");
    expect(formatCount(0)).toBe("0");
    expect(formatPct(57.1)).toBe("57.1%");
    expect(formatPct(100)).toBe("100.0%");
    expect(formatPace(139.3)).toBe("139.3/day");
    expect(formatPace(-5)).toBe("-5.0/day");
  });

  it("shows unknown values as a dash, never as zero", () => {
    for (const format of [formatCount, formatPct, formatPace, formatAge]) {
      expect(format(null)).toBe(UNKNOWN);
      expect(format(undefined)).toBe(UNKNOWN);
    }
    expect(formatDateTime(null)).toBe(UNKNOWN);
    expect(formatDateTime("not a date")).toBe(UNKNOWN);
  });

  it("formats timestamps in UTC regardless of the machine time zone", () => {
    expect(formatDateTime("2026-12-03T09:00:00Z")).toBe("3 Dec 2026, 09:00 UTC");
    expect(formatDay("2026-12-05T17:00:00Z")).toBe("5 Dec");
  });

  it("formats remaining time and data age", () => {
    expect(formatRemaining(2.33, false)).toBe("2.33 days left");
    expect(formatRemaining(0, true)).toBe("Deadline passed");
    expect(formatAge(1.5)).toBe("1.5 h old");
    expect(formatAge(94)).toBe("3.9 days old");
  });
});

describe("error views", () => {
  it("never leaks transport detail for an unreachable Gateway", () => {
    const view = toErrorView(new GatewayUnavailableError("connect ECONNREFUSED 127.0.0.1:80"));
    expect(view.kind).toBe("GATEWAY_UNAVAILABLE");
    expect(view.message).not.toContain("ECONNREFUSED");
  });
  it("passes the backend's own error through", () => {
    expect(toErrorView(new BackendError("NOT_FOUND", "No project with ID QP-9999."))).toMatchObject({ code: "NOT_FOUND", message: "No project with ID QP-9999." });
  });
  it("maps contract and unknown errors", () => {
    expect(toErrorView(new ContractError("bad shape")).kind).toBe("CONTRACT_ERROR");
    expect(toErrorView(new Error("boom"))).toMatchObject({ kind: "UNKNOWN", message: "The page could not be loaded." });
  });
});

describe("response schemas", () => {
  it("accept unknown (null) figures but reject missing or mistyped ones", () => {
    const row = {
      priorityRank: 1, projectId: "QP-0001", projectName: "x", clientName: "y", market: "z", marketCode: "GB", fieldworkStage: "FULL_LAUNCH",
      targetSample: 100, deadlineAt: "2026-12-05T17:00:00Z", netValidCompletes: null, remainingSample: null, completionPct: null,
      rejectionRatePct: null, remainingDays: 2.33, deadlinePassed: false, requiredPerDay: null, observedPerDay: null,
      projectedShortfall: null, freshnessStatus: "NO_DATA", freshnessAgeHours: null, latestSnapshotAt: null,
      riskLevel: "INSUFFICIENT_DATA", riskLabel: "Insufficient data", primaryReason: null,
    };
    expect(projectSummarySchema.safeParse(row).success).toBe(true);
    expect(projectSummarySchema.safeParse({ ...row, netValidCompletes: "475" }).success).toBe(false);
    expect(projectSummarySchema.safeParse({ ...row, riskLevel: "FINE" }).success).toBe(false);
    const { netValidCompletes: _omitted, ...withoutNet } = row;
    expect(projectSummarySchema.safeParse(withoutNet).success).toBe(false);
    expect(portfolioSchema.safeParse({}).success).toBe(false);
  });
});
