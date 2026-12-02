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
    await expect(page.getByText("Illustrative constant-pace estimate, not a forecast or guarantee.")).toBeVisible();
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

  test("quota cells of the single tracked dimension show the backend's figures", async ({ page }) => {
    await page.goto("/projects/QP-2604");
    const lagging = page.getByTestId("quota-cell-A55P");
    await expect(lagging).toContainText("102 / 240");
    await expect(lagging).toContainText("42.5%");
    await expect(lagging).toContainText("28.1 points behind overall completion");
    await expect(page.getByTestId("quota-cells").locator("li")).toHaveCount(3);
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
