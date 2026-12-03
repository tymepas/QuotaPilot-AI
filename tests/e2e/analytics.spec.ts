import { expect, test } from "@playwright/test";
import { backend, count, expectNoHorizontalOverflow, FIXTURE, screenshotPath } from "./helpers";

// Phase 2 analytical views against the real stack: production web build, generated Graft
// client, isolated test Gateway and test store. Values are checked, not only visibility.

type AnyData = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

test.describe("Command Centre: operational intelligence", () => {
  test("shows the portfolio KPIs with reporting coverage, as the backend calculated them", async ({ page }) => {
    const intel = await backend<AnyData>("getPortfolioIntelligence", { filtersJson: "{}" });
    await page.goto("/");
    const k = intel.kpis;
    await expect(page.getByTestId("kpi-gross")).toHaveText(count(k.grossCompletes.value));
    await expect(page.getByTestId("kpi-gross")).toHaveText("3,207");
    await expect(page.getByTestId("kpi-rejections")).toHaveText("182");
    await expect(page.getByTestId("kpi-pending")).toHaveText("26");
    await expect(page.getByTestId("kpi-pending-coverage")).toContainText("1 of 7 active projects reporting");
    await expect(page.getByTestId("kpi-upcoming-deadlines")).toHaveText("1");
    await expect(page.getByTestId("kpi-critical-cells")).toHaveText("2");
    await expect(page.getByTestId("kpi-intervention")).toHaveText(String(k.projectsRequiringIntervention.count));
    await expect(page.getByTestId("kpi-status-split")).toContainText("1 critical · 3 watch or at risk (2 at risk, 1 watch) · 1 with insufficient data · 1 in soft launch review · 1 on track");
  });

  test("lists the rule-based attention queue with evidence and a link to the analysis", async ({ page }) => {
    await page.goto("/");
    const items = page.getByTestId("attention-item");
    await expect(items).toHaveCount(8);
    const first = items.first();
    await expect(first).toHaveAttribute("data-project", "QP-2602");
    await expect(first).toHaveAttribute("data-severity", "CRITICAL");
    await expect(first).toContainText("Deadline in 2.33 days with projected shortfall");
    await expect(first.getByTestId("attention-evidence")).toContainText("Observed 0.289");
    await expect(page.locator('[data-testid="attention-item"][data-code="HARD_QUOTA_CELL_BEHIND_PACE"]').first()).toContainText("Male, 18-44");
    await expect(page.getByText("Rule-based priority queue from deterministic findings")).toBeVisible();
    await first.getByTestId("attention-link").click();
    await expect(page).toHaveURL(/\/projects\/QP-2602\/recovery$/);
    await expect(page.getByTestId("recovery-notice")).toHaveText("Simulation only. No operational changes have been applied.");
    await page.goto("/");
    await page.screenshot({ path: screenshotPath("phase2-command-centre"), fullPage: true });
  });
});

test.describe("Project monitoring: filters, search and sorting", () => {
  const rows = (page: import("@playwright/test").Page) => page.getByTestId("monitor-table").locator("tbody tr");
  const ids = (page: import("@playwright/test").Page) => rows(page).evaluateAll((list) => list.map((r) => r.getAttribute("data-testid")!.replace("monitor-row-", "")));

  test("a market filter scopes the rows AND the totals", async ({ page }) => {
    await page.goto("/projects");
    await expect(rows(page)).toHaveCount(8);
    await expect(page.getByTestId("scope-target")).toHaveText("5,300");
    await page.getByTestId("filter-market").selectOption("United States");
    await page.getByTestId("apply-filters").click();
    await expect(page).toHaveURL(/market=United\+States/);
    // Wait for the new page's rows before reading them: the URL changes before the document does.
    await expect(rows(page)).toHaveCount(2);
    expect(await ids(page)).toEqual(["QP-2605", "QP-2603"]);
    await expect(page.getByTestId("scope-projects")).toHaveText("2");
    await expect(page.getByTestId("scope-target")).toHaveText("1,000");
    await expect(page.getByTestId("scope-net")).toHaveText("632");
    await expect(page.getByTestId("scope-description")).toContainText("Projects matching the filters (2 of 8)");
    for (const item of await page.getByTestId("attention-item").all()) {
      expect(["QP-2605", "QP-2603"]).toContain(await item.getAttribute("data-project"));
    }
    await page.screenshot({ path: screenshotPath("phase2-monitoring-filtered"), fullPage: true });
    await page.getByTestId("reset-filters").click();
    await expect(rows(page)).toHaveCount(8);
  });

  test("search, deadline window, stage and risk filters", async ({ page }) => {
    await page.goto("/projects?search=snack");
    expect(await ids(page)).toEqual(["QP-2604"]);
    await page.goto("/projects?deadlineWithinDays=3");
    expect(await ids(page)).toEqual(["QP-2602"]);
    await page.goto("/projects?stage=COMPLETED");
    expect(await ids(page)).toEqual(["QP-2608"]);
    await expect(page.getByTestId("scope-target")).toHaveText("0");
    await page.goto("/projects?risk=AT_RISK");
    expect((await ids(page)).sort()).toEqual(["QP-2603", "QP-2605"]);
    await page.goto("/projects?freshness=STALE");
    expect(await ids(page)).toEqual(["QP-2606"]);
  });

  test("sorting by a column header puts unknown values last", async ({ page }) => {
    await page.goto("/projects");
    expect(await ids(page)).toEqual(FIXTURE.priorityOrder);
    await page.getByTestId("sort-projectedShortfall").click();
    await expect(page).toHaveURL(/sort=projectedShortfall&direction=ASC/);
    // The re-rendered header now offers the opposite direction; wait for it before clicking again.
    await expect(page.getByTestId("sort-projectedShortfall")).toHaveAttribute("href", /direction=DESC/);
    await page.getByTestId("sort-projectedShortfall").click();
    await expect(page).toHaveURL(/direction=DESC/);
    await expect(rows(page).first()).toHaveAttribute("data-testid", "monitor-row-QP-2602");
    const order = await ids(page);
    expect(order[0]).toBe("QP-2602");
    await expect(page.getByTestId("monitor-row-QP-2602").getByTestId("monitor-shortfall")).toHaveText("231");
    // Projects with no projection (stale, soft launch, completed) come last, whatever the direction.
    expect(order.slice(-3).sort()).toEqual(["QP-2606", "QP-2607", "QP-2608"]);
  });

  test("optional IR and LOI columns show expected against observed", async ({ page }) => {
    await page.goto("/projects");
    await expect(page.getByTestId("monitor-row-QP-2604").getByTestId("monitor-quota-risk")).toHaveText("1 critical mandatory quota cell");
    await expect(page.getByTestId("monitor-row-QP-2601").getByTestId("monitor-quota-risk")).toHaveCount(0);
    await page.goto("/projects?detail=1");
    await expect(page.getByTestId("monitor-row-QP-2607").getByTestId("monitor-loi")).toContainText("19.5 min");
    await expect(page.getByTestId("monitor-row-QP-2607").getByTestId("monitor-loi")).toContainText("expected 12 min");
    await expect(page.getByTestId("monitor-row-QP-2606").getByTestId("monitor-loi")).toContainText("Not reported");
    await expect(page.getByTestId("monitor-row-QP-2603").getByTestId("monitor-ir")).toContainText("expected 20.0%");
  });

  test("an invented filter value is refused by the backend, not ignored", async ({ page }) => {
    await page.goto("/projects?risk=TERRIBLE");
    await expect(page.getByTestId("filters-refused")).toContainText("filter problem");
  });
});

test.describe("Project analytics views", () => {
  test("tabs navigate between a project's views", async ({ page }) => {
    await page.goto("/projects/QP-2602");
    await expect(page.getByTestId("tab-overview")).toHaveAttribute("aria-current", "page");
    for (const [tab, heading] of [["performance", "Survey performance"], ["quotas", "Quota intelligence"], ["vendors", "Vendor intelligence"], ["quality", "Quality and history"], ["recovery", "Recovery simulator"]]) {
      await page.getByTestId(`tab-${tab}`).click();
      await expect(page).toHaveURL(new RegExp(`/projects/QP-2602/${tab}$`));
      await expect(page.getByRole("heading", { level: 2, name: heading })).toBeVisible();
      await expect(page.getByTestId(`tab-${tab}`)).toHaveAttribute("aria-current", "page");
    }
  });

  test("overview: the explainable forecast shows its working", async ({ page }) => {
    const forecast = await backend<AnyData>("getDeliveryForecast", { projectId: "QP-2602" });
    await page.goto("/projects/QP-2602");
    const card = page.getByTestId("forecast-card");
    await expect(card).toHaveAttribute("data-state", "BASELINE");
    await expect(page.getByTestId("forecast-raw")).toHaveText(count(forecast.baseline.rawProjectedNetAtDeadline));
    await expect(page.getByTestId("forecast-raw")).toHaveText("569");
    await expect(page.getByTestId("forecast-shortfall")).toHaveText("231");
    await expect(page.getByTestId("forecast-explanation")).toContainText("475 + 40.3/day x 2.33 days = 569");
    await page.goto("/projects/QP-2601");
    await expect(page.getByTestId("forecast-capped")).toHaveText("1,000 / 1,000");
    await expect(page.getByTestId("forecast-raw")).toHaveText("1,213");
    await page.goto("/projects/QP-2604");
    // The total is on track, but the mandatory 55+ cell is not: the summary says delivery is not established.
    await expect(page.getByTestId("forecast-outlook")).toHaveAttribute("data-status", "AGGREGATE_ON_TRACK_HARD_QUOTA_SHORT");
    await expect(page.getByTestId("forecast-outlook")).toHaveAttribute("data-mandatory-quota-risk", "true");
    await expect(page.getByTestId("mandatory-quota-risk")).toContainText("55+ (Age band), projected 49 short");
    await expect(page.getByTestId("forecast-quota")).toHaveAttribute("data-feasibility", "SOME_PROJECTED_SHORT");
    await expect(page.getByTestId("forecast-quota")).toContainText("55+ 49 short");
  });

  test("survey performance: incidence windows, definitions, checkpoints and calendar days", async ({ page }) => {
    await page.goto("/projects/QP-2603/performance");
    await expect(page.getByTestId("incidence-recent")).toHaveText("9.9%");
    await expect(page.getByTestId("incidence-earlier")).toHaveText("18.5%");
    await expect(page.getByTestId("incidence-panel")).toHaveAttribute("data-compatible", "true");
    await expect(page.locator('[data-testid="finding"][data-code="INCIDENCE_DECLINING"]')).toContainText("8.6 points lower");
    await expect(page.locator('[data-testid="finding"][data-code="INCIDENCE_DECLINING"]')).toContainText("Possible factors to investigate (not established causes)");
    await expect(page.getByTestId("incidence-chart").locator(".recharts-line")).toHaveCount(2);
    await expect(page.getByTestId("checkpoint-30")).toHaveAttribute("data-reached", "true");
    await expect(page.getByTestId("checkpoint-30")).toContainText("QP-2603-S04");
    await expect(page.getByTestId("checkpoint-70")).toHaveAttribute("data-reached", "false");
    // 3 December in New York has no observation yet at the reference time: shown as no figure, not zero.
    await expect(page.getByTestId("day-2026-12-03")).toHaveAttribute("data-kind", "NO_OBSERVATION");
    await expect(page.getByTestId("day-2026-12-03")).toContainText("No figure");
    await page.screenshot({ path: screenshotPath("phase2-survey-performance"), fullPage: true });
  });

  test("survey performance: multi-day intervals are not daily delivery, and missing outcomes are named", async ({ page }) => {
    await page.goto("/projects/QP-2608/performance");
    await expect(page.getByTestId("day-2026-11-16")).toHaveAttribute("data-kind", "NO_OBSERVATION");
    await expect(page.getByTestId("day-2026-11-17")).toHaveAttribute("data-kind", "MULTI_DAY_INTERVAL");
    await expect(page.getByTestId("day-2026-11-17")).toContainText("over 2 days");
    await expect(page.getByTestId("day-2026-11-17")).toContainText("Estimate: 58.5/day average, not daily delivery");
    await page.goto("/projects/QP-2601/performance");
    await expect(page.getByTestId("traffic-outcomes")).toHaveAttribute("data-complete", "false");
    await expect(page.getByTestId("outcome-technicalFailures")).toContainText("Not reported");
    await expect(page.getByTestId("outcome-inProgress")).toHaveAttribute("data-exact", "false");
    await expect(page.getByTestId("outcome-inProgress")).toContainText("at most");
    await page.goto("/projects/QP-2607/performance");
    await expect(page.getByTestId("loi-panel")).toHaveAttribute("data-above", "true");
    await expect(page.getByTestId("loi-observed")).toHaveText("19.5 min");
    await expect(page.getByTestId("loi-deviation")).toHaveText("+7.5 min (62.5%)");
  });

  test("quotas: interlocked matrix, hard versus soft cells, joint feasibility and target covered but unmet", async ({ page }) => {
    await page.goto("/projects/QP-2605/quotas");
    await expect(page.getByTestId("matrix-cell-M_18_44")).toHaveAttribute("data-status", "CRITICAL");
    await expect(page.getByTestId("matrix-cell-M_18_44")).toContainText("41 / 150");
    await expect(page.getByTestId("matrix-cell-M_18_44")).toContainText("99 projected short");
    await expect(page.getByTestId("outstanding-hard").locator("tbody tr").first()).toHaveAttribute("data-testid", "outstanding-M_18_44");
    await page.screenshot({ path: screenshotPath("phase2-quota-matrix"), fullPage: true });

    await page.goto("/projects/QP-2604/quotas");
    await expect(page.getByTestId("joint-feasibility")).toContainText("Joint feasibility: not established.");
    await expect(page.getByTestId("quota-cell-METRO")).toHaveAttribute("data-enforcement", "SOFT");
    await expect(page.getByTestId("quota-cell-A55P")).toHaveAttribute("data-status", "CRITICAL");
    await expect(page.getByTestId("quota-cell-A55P").getByTestId("cell-projection")).toContainText("49 short");
    await expect(page.getByTestId("cell-vendors-A55P")).toContainText("separate grain, not added to the cell");

    await page.goto("/projects/QP-2608/quotas");
    await expect(page.getByTestId("quota-delivery-status")).toHaveAttribute("data-status", "TARGET_COVERED_HARD_QUOTA_UNMET");
    await expect(page.getByTestId("quota-cell-A18_34")).toHaveAttribute("data-status", "CLOSED_UNMET");
  });

  test("vendors: comparison with its basis, missing data stated, capacity kept apart", async ({ page }) => {
    await page.goto("/projects/QP-2605/vendors");
    await expect(page.locator('[data-testid="finding"][data-code="VENDOR_REJECTION_ABOVE_PEERS"]')).toContainText("SampleHarbor has a confirmed rejection rate of 29.7%");
    await expect(page.getByTestId("rejection-VN-103")).toContainText("+22.4 pts");
    await expect(page.getByTestId("vendor-row-VN-103").getByTestId("vendor-rejection")).toContainText("29.7%");
    await page.screenshot({ path: screenshotPath("phase2-vendors"), fullPage: true });
    await page.goto("/projects/QP-2602/vendors");
    await expect(page.getByTestId("vendor-row-VN-104")).toHaveAttribute("data-reporting", "false");
    await expect(page.locator('[data-testid="finding"][data-code="VENDOR_NOT_REPORTING"]')).toContainText("Missing data is not treated as poor performance");
    await expect(page.getByTestId("commitment-CM-2602-01")).toHaveAttribute("data-status", "CONFIRMED");
    await expect(page.getByTestId("commitment-CM-2602-02")).toContainText("per gross complete");
    await expect(page.getByTestId("commitment-CM-2602-03")).toContainText("Unknown");
    await expect(page.getByTestId("commitment-CM-2602-01").getByTestId("capacity-basis")).toHaveAttribute("data-basis", "INCREMENTAL");
    await page.goto("/projects/QP-2605/vendors");
    await expect(page.getByTestId("commitment-CM-2605-01").getByTestId("capacity-basis")).toHaveText("Already in normal delivery");
    await page.goto("/projects/QP-2602/vendors");
    await page.goto("/vendors");
    await expect(page.getByTestId("portfolio-vendor-VN-101")).toContainText("Valid completes across reporting projects: 889");
  });

  test("quality: replacement inside the outstanding sample, reopened quota cells and vendor attribution", async ({ page }) => {
    await page.goto("/projects/QP-2605/quality");
    await expect(page.getByTestId("quality-net")).toHaveText("422");
    await expect(page.getByTestId("quality-outstanding")).toHaveText("178");
    await expect(page.getByTestId("quality-replacement")).toHaveText("108");
    await expect(page.getByTestId("quality-pending")).toHaveText("26");
    await expect(page.getByTestId("reopened-M_18_44")).toContainText("-3");
    await expect(page.getByTestId("quality-intervals").locator('tr[data-fell="true"]')).toHaveCount(1);
    await expect(page.getByTestId("quality-vendors")).toContainText("2 of 2 allocated vendor(s) report rejections");
    await expect(page.getByTestId("quality-chart").locator(".recharts-line-dots circle")).toHaveCount(7);
    await page.screenshot({ path: screenshotPath("phase2-quality"), fullPage: true });
  });

  test("every analytical view fits the desktop width", async ({ page }) => {
    for (const path of ["/projects", "/vendors", "/recovery", "/projects/QP-2605/performance", "/projects/QP-2605/quotas", "/projects/QP-2605/vendors", "/projects/QP-2605/quality"]) {
      await page.goto(path);
      await expectNoHorizontalOverflow(page);
    }
  });
});
