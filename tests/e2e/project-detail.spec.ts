import { expect, test } from "@playwright/test";
import { backend, count, oneDecimal, screenshotPath } from "./helpers";

interface Performance {
  observed: { netValidCompletes: number; remainingSample: number; grossCompletes: number; rejectedCompletes: number; rejectionRatePct: number; completionPct: number };
  pace: { requiredPerDay: number; observedPerDay: number };
  projection: { projectedShortfall: number };
  risk: { label: string; reasons: Array<{ code: string }> };
}

test.describe("Project detail", () => {
  test("selecting a project in the table opens that project's detail view", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("project-row-QP-2602").getByRole("link", { name: "EV Purchase Intent Study" }).click();

    await expect(page).toHaveURL(/\/projects\/QP-2602$/);
    await expect(page.getByTestId("project-detail")).toHaveAttribute("data-project-id", "QP-2602");
    await expect(page.getByRole("heading", { level: 1, name: "EV Purchase Intent Study" })).toBeVisible();
    await expect(page.getByTestId("detail-project-id")).toHaveText("QP-2602");
    await expect(page.getByText("Voltaris Mobility")).toBeVisible();
  });

  test("detail metrics are the backend's figures", async ({ page }) => {
    const perf = await backend<Performance>("getProjectPerformance", { projectId: "QP-2605" });
    await page.goto("/projects/QP-2605");

    await expect(page.getByTestId("detail-net-valid")).toHaveText(count(perf.observed.netValidCompletes));
    await expect(page.getByTestId("detail-remaining")).toHaveText(count(perf.observed.remainingSample));
    await expect(page.getByTestId("detail-gross")).toHaveText(count(perf.observed.grossCompletes));
    await expect(page.getByTestId("detail-rejected")).toHaveText(count(perf.observed.rejectedCompletes));
    await expect(page.getByTestId("detail-rejection-rate")).toHaveText(`${oneDecimal(perf.observed.rejectionRatePct)}%`);
    await expect(page.getByTestId("detail-required-pace")).toHaveText(`${oneDecimal(perf.pace.requiredPerDay)}/day`);
    await expect(page.getByTestId("detail-observed-pace")).toHaveText(`${oneDecimal(perf.pace.observedPerDay)}/day`);
    await expect(page.getByTestId("detail-shortfall")).toHaveText(count(perf.projection.projectedShortfall));
    await expect(page.getByTestId("project-detail").getByTestId("risk-badge").first()).toHaveText(perf.risk.label);
    for (const reason of perf.risk.reasons) {
      await expect(page.locator(`[data-testid="risk-reasons"] [data-reason="${reason.code}"]`)).toBeVisible();
    }
  });

  test("deadline-pressure project shows the known fixture values", async ({ page }) => {
    await page.goto("/projects/QP-2602");
    await expect(page.getByTestId("detail-net-valid")).toHaveText("475");
    await expect(page.getByTestId("detail-remaining")).toHaveText("325");
    await expect(page.getByTestId("detail-target")).toHaveText("800");
    await expect(page.getByTestId("detail-completion")).toHaveText("59.4% complete");
    await expect(page.getByTestId("detail-rejection-rate")).toHaveText("3.5%");
    await expect(page.getByTestId("detail-remaining-time")).toHaveText("2.33 days left");
    await expect(page.getByTestId("detail-required-pace")).toHaveText("139.3/day");
    await expect(page.getByTestId("detail-observed-pace")).toHaveText("40.3/day");
    await expect(page.getByTestId("detail-shortfall")).toHaveText("231");
    await expect(page.getByTestId("risk-reasons")).toContainText("231 completes short at the deadline (28.9% of target)");
    // The projection is labelled as illustrative in the card heading and again in its assumptions.
    await expect(page.getByText("Projection is an illustrative constant-pace estimate, not a forecast or guarantee.")).toBeVisible();
    await expect(page.getByText("Illustrative constant-pace estimate, not a forecast or guarantee.", { exact: true })).toBeVisible();
    await expect(page.getByTestId("pace-scope")).toHaveAttribute("data-scope", "FULL_LAUNCH_ONLY");
    await page.screenshot({ path: screenshotPath("desktop-project-detail"), fullPage: true });
  });

  test("delivery trend is drawn from the project's actual snapshots", async ({ page }) => {
    const history = await backend<{ snapshots: Array<{ snapshotId: string; netValidCompletes: number }> }>("getProjectSnapshots", { projectId: "QP-2605" });
    await page.goto("/projects/QP-2605");

    const chart = page.getByTestId("delivery-trend");
    await expect(chart.locator("svg.recharts-surface")).toBeVisible();
    await expect(chart.locator("path.recharts-line-curve")).toHaveCount(2);
    await expect(chart).toContainText("Net valid completes");
    await expect(chart).toContainText("Target (600)");

    // The snapshot table is the chart's table view: one row per backend snapshot, same figures.
    const rows = page.getByTestId("snapshot-table").locator("tbody tr");
    await expect(rows).toHaveCount(history.snapshots.length);
    const last = history.snapshots.at(-1)!;
    await expect(page.getByTestId(`snapshot-row-${last.snapshotId}`)).toContainText(count(last.netValidCompletes));

    // A quality review made net valid completes fall between two snapshots. It is shown, not hidden.
    await expect(page.getByTestId("snapshot-row-QP-2605-S06").getByTestId("snapshot-net-change")).toHaveText("-5");
    await expect(page.getByTestId("snapshot-row-QP-2605-S01").getByTestId("snapshot-net-change")).toHaveText("—");
  });

  test("missing data stays unknown: stale project has no projection and unreported LOI", async ({ page }) => {
    await page.goto("/projects/QP-2606");
    await expect(page.getByTestId("project-detail").getByTestId("risk-badge").first()).toHaveText("Insufficient data");
    await expect(page.getByTestId("project-detail").getByTestId("freshness").first()).toHaveAttribute("data-freshness", "STALE");
    await expect(page.getByTestId("detail-shortfall")).toHaveText("—");
    await expect(page.getByTestId("detail-loi")).toHaveText("Not reported");
    await expect(page.getByTestId("detail-net-valid")).toHaveText("386");
    await expect(page.getByTestId("quota-not-tracked")).toBeVisible();
  });

  test("quota cells show the backend's figures, group by group", async ({ page }) => {
    await page.goto("/projects/QP-2604");
    const ageBand = page.getByTestId("quota-group-age-band");
    await expect(ageBand).toHaveAttribute("data-kind", "MARGINAL");
    await expect(ageBand.getByTestId("quota-group-kind")).toHaveText("Marginal: Age band");
    await expect(ageBand.locator("li")).toHaveCount(3);
    const lagging = ageBand.getByTestId("quota-cell-A55P");
    await expect(lagging).toContainText("102 / 240");
    await expect(lagging).toContainText("42.5%");
    await expect(lagging).toContainText("28.1 points behind overall completion");
    // This group is exclusive and exhaustive, so it is reconciled with the project total.
    await expect(ageBand.getByTestId("quota-reconciliation")).toHaveAttribute("data-applicable", "true");
    await expect(ageBand.getByTestId("quota-reconciliation")).toContainText("cell targets sum to the project target (1,200)");
    await expect(ageBand.getByTestId("quota-reconciliation")).toContainText("cell completes sum to the project's net valid completes (847)");

    // A second group over the same respondents overlaps the first. It stands alone, is not
    // reconciled, and nothing on the page totals cells across the two groups.
    const metro = page.getByTestId("quota-group-metro");
    await expect(metro.locator("li")).toHaveCount(1);
    await expect(metro.getByTestId("quota-cell-METRO")).toContainText("520 / 700");
    await expect(metro.getByTestId("quota-cell-METRO")).toContainText("Soft");
    await expect(metro.getByTestId("quota-reconciliation")).toHaveAttribute("data-applicable", "false");
    await expect(page.getByTestId("quota-cells")).not.toContainText("1,367"); // 847 + 520
    await expect(page.getByTestId("quota-cells")).not.toContainText("1,900"); // 1,200 + 700
  });

  test("marginal and interlocked groups over the same respondents are shown separately", async ({ page }) => {
    const perf = await backend<{ quota: { groups: Array<{ groupId: string; kind: string; cells: Array<{ cellId: string; netValidCompletes: number; target: number }> }> } }>("getProjectPerformance", { projectId: "QP-2601" });
    await page.goto("/projects/QP-2601");
    await expect(page.getByTestId("quota-group-gender")).toHaveAttribute("data-kind", "MARGINAL");
    const interlocked = page.getByTestId("quota-group-gender-age");
    await expect(interlocked).toHaveAttribute("data-kind", "INTERLOCKED");
    await expect(interlocked.getByTestId("quota-group-kind")).toHaveText("Interlocked: Gender × Age");
    for (const group of perf.quota.groups) {
      for (const cell of group.cells) {
        await expect(page.getByTestId(`quota-group-${group.groupId}`).getByTestId(`quota-cell-${cell.cellId}`))
          .toContainText(`${count(cell.netValidCompletes)} / ${count(cell.target)}`);
      }
    }
    await expect(interlocked.getByTestId("quota-cell-F_18_44")).toContainText("168 / 260");
    // Each group reconciles to 635 on its own; the two are never added together.
    await expect(page.getByTestId("quota-cells")).not.toContainText("1,270");
    await page.screenshot({ path: screenshotPath("desktop-quota-groups"), fullPage: true });
  });

  test("vendor figures and stated capacity are the backend's, and unknown stays unknown", async ({ page }) => {
    await page.goto("/projects/QP-2602");
    const panel = page.getByTestId("vendor-panel");
    const first = panel.getByTestId("vendor-row-VN-101");
    await expect(first).toContainText("Panelwise Global");
    await expect(first.locator("td").nth(0)).toHaveText("500");
    await expect(first.locator("td").nth(4)).toHaveText("304");
    await expect(first.locator("td").nth(5)).toHaveText("3.2%");
    // A vendor with a capacity request but no allocation figure and no observation: not zero.
    const unknown = panel.getByTestId("vendor-row-VN-104");
    await expect(unknown.locator("td").nth(0)).toHaveText("Not reported");
    await expect(unknown).toContainText("No observation reported for this vendor yet.");
    await expect(panel.getByTestId("vendor-capacity")).toContainText("120 additional valid completes confirmed");
    await expect(panel.getByTestId("vendor-capacity")).toContainText("80 stated but unconfirmed");
    await expect(panel.getByTestId("vendor-capacity")).toContainText("1 request with no answer yet");
    await expect(panel.getByTestId("commitment-CM-2602-01")).toHaveAttribute("data-status", "CONFIRMED");
    await expect(panel.getByTestId("commitment-CM-2602-03")).toHaveAttribute("data-status", "UNKNOWN");
    await expect(panel.getByTestId("commitment-CM-2602-03")).toContainText("volume not stated");

    await page.goto("/projects/QP-2603");
    await expect(page.getByTestId("vendors-not-tracked")).toBeVisible();
    await expect(page.getByTestId("vendor-panel")).toHaveCount(0);
  });

  test("data availability names what is reported, not reported and not tracked", async ({ page }) => {
    await page.goto("/projects/QP-2606");
    await expect(page.getByTestId("availability-projectSnapshots")).toHaveAttribute("data-status", "AVAILABLE");
    await expect(page.getByTestId("availability-loi")).toHaveAttribute("data-status", "NOT_REPORTED");
    await expect(page.getByTestId("availability-quota")).toHaveAttribute("data-status", "NOT_TRACKED");
    await expect(page.getByTestId("availability-vendor")).toHaveAttribute("data-status", "NOT_TRACKED");
    // Status is a label, never colour alone.
    await expect(page.getByTestId("availability-loi")).toContainText("Not reported");
    await expect(page.getByTestId("availability-quota")).toContainText("Not tracked");

    await page.goto("/projects/QP-2603");
    await expect(page.getByTestId("availability-financials")).toHaveAttribute("data-status", "NOT_PROVIDED");
  });

  test("times are stored in UTC and also shown in the project's time zone", async ({ page }) => {
    await page.goto("/projects/QP-2604");
    await expect(page.getByTestId("detail-deadline")).toHaveText("8 Dec 2026, 18:00 UTC");
    await expect(page.getByTestId("detail-deadline-local")).toContainText("8 Dec 2026, 23:30");
    await expect(page.getByText("Also shown in the project's time zone, Asia/Kolkata.")).toBeVisible();
    await expect(page.getByTestId("freshness-policy")).toContainText("A new snapshot is expected every");

    // The time a figure was observed at source and the time it was recorded here are separate columns.
    const row = page.getByTestId("snapshot-table").locator("tbody tr").last();
    await expect(row.getByTestId("snapshot-observed-at")).toHaveText("3 Dec 2026, 05:00 UTC");
    await expect(row.getByTestId("snapshot-recorded-at")).toHaveText(/\d{1,2} \w{3} 2026, \d{2}:\d{2} UTC/);
    await expect(row).toHaveAttribute("data-status", "ACTIVE");
    // Nothing has been changed in this workspace during the read-only phase.
    await expect(page.getByTestId("audit-empty")).toBeVisible();
  });

  test("completed project shows over-delivery and no live-delivery figures", async ({ page }) => {
    await page.goto("/projects/QP-2608");
    await expect(page.getByTestId("detail-net-valid")).toHaveText("512");
    await expect(page.getByTestId("detail-remaining")).toHaveText("0");
    await expect(page.getByTestId("detail-completion")).toHaveText("102.4% complete");
    await expect(page.getByTestId("detail-remaining-time")).toHaveText("Closed");
    await expect(page.getByTestId("detail-required-pace")).toHaveText("—");
    await expect(page.getByTestId("detail-shortfall")).toHaveText("—");
  });
});
