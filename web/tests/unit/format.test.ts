import { describe, expect, it } from "vitest";
import {
  CLOCK_LABELS, CLOCK_NOTES, formatAge, formatCount, formatDateTime, formatDay, formatInZone, formatMoney, formatPace, formatPct, formatRemaining, formatReported,
  MODE_LABELS, signedCount, toUtcInputValue, UNKNOWN,
} from "../../lib/format";
import { AccessError, toErrorView, BackendError, ContractError, GatewayUnavailableError } from "../../lib/server/errors";
import { safeReturnPath } from "../../lib/server/paths";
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

  it("shows a stored UTC time in the project's own time zone, for reading only", () => {
    expect(formatInZone("2026-12-03T09:00:00Z", "Asia/Kolkata")).toMatch(/^3 Dec 2026, 14:30/);
    expect(formatInZone("2026-12-03T09:00:00Z", "America/New_York")).toMatch(/^3 Dec 2026, 04:00/);
    expect(formatInZone("2026-12-03T23:30:00Z", "Australia/Sydney")).toMatch(/^4 Dec 2026, 10:30/);
    expect(formatInZone("2026-12-03T09:00:00Z", "UTC")).toMatch(/^3 Dec 2026, 09:00/);
    // An unknown zone or time is shown as unknown, never as a guessed time.
    expect(formatInZone("2026-12-03T09:00:00Z", "Mars/Olympus_Mons")).toBe(UNKNOWN);
    expect(formatInZone(null, "UTC")).toBe(UNKNOWN);
    expect(formatInZone("2026-12-03T09:00:00Z", null)).toBe(UNKNOWN);
  });

  it("fills a UTC date-and-time field from a stored time", () => {
    expect(toUtcInputValue("2026-12-03T09:00:00Z")).toBe("2026-12-03T09:00");
    expect(toUtcInputValue("2026-12-03T14:30:00+05:30")).toBe("2026-12-03T09:00");
    expect(toUtcInputValue(null)).toBe("");
    expect(toUtcInputValue("soon")).toBe("");
  });

  it("keeps not-reported apart from zero in prose, money and changes", () => {
    expect(formatReported(null)).toBe("Not reported");
    expect(formatReported(0)).toBe("0");
    expect(formatReported(1210)).toBe("1,210");
    expect(formatMoney(2.4, "GBP")).toBe("GBP 2.40");
    expect(formatMoney(0, "EUR")).toBe("EUR 0.00");
    expect(formatMoney(null, "GBP")).toBe(UNKNOWN);
    expect(formatMoney(1250, null)).toBe("1,250.00");
    expect(signedCount(52)).toBe("+52");
    expect(signedCount(-5)).toBe("-5");
    expect(signedCount(0)).toBe("0");
    expect(signedCount(null)).toBe(UNKNOWN);
  });

  it("names each clock and runtime mode differently, so a demo clock is never mistaken for live time", () => {
    expect(CLOCK_LABELS.DEMO_REFERENCE_TIME).toBe("Demo reference time");
    expect(CLOCK_LABELS.TEST_CLOCK).toBe("Test reference time");
    expect(CLOCK_LABELS.SYSTEM).toBe("Live system clock");
    expect(new Set(Object.values(CLOCK_LABELS)).size).toBe(3);
    // A fixed clock says plainly that it is not the current time.
    expect(CLOCK_NOTES.DEMO_REFERENCE_TIME).toContain("It is not the current time.");
    expect(CLOCK_NOTES.TEST_CLOCK).toContain("It is not the current time.");
    expect(CLOCK_NOTES.SYSTEM).not.toContain("fixed");
    expect(new Set(Object.values(MODE_LABELS)).size).toBe(Object.keys(MODE_LABELS).length);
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
    expect(toErrorView(new Error("boom"))).toMatchObject({ kind: "UNKNOWN", message: "The request could not be completed." });
    expect(JSON.stringify(toErrorView(new Error("secret detail in /a/path")))).not.toContain("secret detail");
  });
  it("gives authorisation failures a plain title and never more than the backend's own message", () => {
    expect(toErrorView(new BackendError("WRITES_DISABLED", "Changes are disabled on this service instance. It is running read-only."))).toMatchObject({ kind: "BACKEND_ERROR", code: "WRITES_DISABLED", title: "Changes are disabled on this service instance" });
    for (const code of ["GRANT_REQUIRED", "GRANT_INVALID", "GRANT_MISMATCH"]) expect(toErrorView(new BackendError(code, "refused")).title).toBe("The change was not authorised");
    expect(toErrorView(new BackendError("VALIDATION_FAILED", "Nothing was saved: 2 problems found.")).title).toBe("Nothing was saved");
    expect(toErrorView(new AccessError("SIGN_IN_REQUIRED", "Sign in again."))).toMatchObject({ kind: "ACCESS_DENIED", code: "SIGN_IN_REQUIRED", title: "Sign in to continue" });
    expect(toErrorView(new AccessError("REQUEST_REJECTED", "Refused."))).toMatchObject({ kind: "ACCESS_DENIED", title: "The request was refused" });
  });
});

describe("post-sign-in destination", () => {
  it("accepts only a path inside this application", () => {
    expect(safeReturnPath("/projects/new")).toBe("/projects/new");
    expect(safeReturnPath("/projects/QP-2601/snapshots/new")).toBe("/projects/QP-2601/snapshots/new");
    for (const hostile of ["https://example.com/", "//example.com/path", "/\\example.com", "javascript:alert(1)", "/a?next=https://example.com", "projects", "", null, undefined, `/${"a".repeat(300)}`]) {
      expect(safeReturnPath(hostile), String(hostile).slice(0, 30)).toBe("/");
    }
  });
});

describe("response schemas", () => {
  it("accept unknown (null) figures but reject missing or mistyped ones", () => {
    const row = {
      priorityRank: 1, projectId: "QP-0001", projectName: "x", clientName: "y", market: "z", marketCode: "GB", fieldworkStage: "FULL_LAUNCH",
      targetSample: 100, deadlineAt: "2026-12-05T17:00:00Z", clientDeliveryAt: null, timezone: "UTC", registeredSource: "MANUAL", pendingReviewCompletes: null,
      latestRecordedAt: null, netValidCompletes: null, remainingSample: null, completionPct: null,
      rejectionRatePct: null, remainingDays: 2.33, deadlinePassed: false, requiredPerDay: null, observedPerDay: null,
      projectedShortfall: null, freshnessStatus: "NO_DATA", freshnessAgeHours: null, latestSnapshotAt: null,
      riskLevel: "INSUFFICIENT_DATA", riskLabel: "Insufficient data", primaryReason: null,
    };
    expect(projectSummarySchema.safeParse(row).success).toBe(true);
    expect(projectSummarySchema.safeParse({ ...row, netValidCompletes: "475" }).success).toBe(false);
    expect(projectSummarySchema.safeParse({ ...row, riskLevel: "FINE" }).success).toBe(false);
    const { netValidCompletes: _omitted, ...withoutNet } = row;
    expect(projectSummarySchema.safeParse(withoutNet).success).toBe(false);
    // A freshness or stage value the web app does not know is a contract error, not something to guess at.
    expect(projectSummarySchema.safeParse({ ...row, freshnessStatus: "AGING" }).success).toBe(false);
    expect(projectSummarySchema.safeParse({ ...row, freshnessStatus: "OVERDUE" }).success).toBe(true);
    expect(portfolioSchema.safeParse({}).success).toBe(false);
  });
});
