import { expect, test } from "@playwright/test";
import { backend, count, FIXTURE, oneDecimal, screenshotPath } from "./helpers";

interface Portfolio {
  activeProjectCount: number;
  needsAttentionCount: number;
  sample: { totalTargetSample: number; netValidCompletes: number; outstandingSample: number; completionPct: number };
  riskDistribution: Array<{ level: string; count: number }>;
}
interface ProjectRow {
  projectId: string;
  projectName: string;
  riskLabel: string;
  remainingSample: number | null;
  observedPerDay: number | null;
  requiredPerDay: number | null;
  projectedShortfall: number | null;
}

test.describe("Command Centre", () => {
  test("application opens with branding, navigation and a live connection", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("QuotaPilot AI");
    await expect(page.getByRole("heading", { level: 1, name: "Fieldwork Command Centre" })).toBeVisible();

    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Command Centre" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Project Monitoring" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Register Project" })).toHaveAttribute("href", "/projects/new");
    await expect(nav.getByRole("link", { name: "Import Data" })).toHaveAttribute("href", "/import");
    // Phase 2 modules are live links.
    await expect(nav.getByRole("link", { name: "Vendor Intelligence" })).toHaveAttribute("href", "/vendors");
    await expect(nav.getByRole("link", { name: "Recovery Simulator" })).toHaveAttribute("href", "/recovery");
    // Phase 3 modules are live links too; nothing is listed as merely planned any more.
    await expect(nav.getByRole("link", { name: "AI Fieldwork Copilot" })).toHaveAttribute("href", "/copilot");
    await expect(nav.getByRole("link", { name: "Recovery Actions" })).toHaveAttribute("href", "/actions");
    await expect(nav.getByText("Planned modules")).toHaveCount(0);

    // The status indicator reports a real Graft call and a real MCP tools/list.
    const status = page.getByTestId("connection-status");
    await expect(status).toHaveAttribute("data-state", "connected");
    await expect(status).toContainText("Graft + MCP (32 tools)");
    await expect(page.getByText("Synthetic demonstration data")).toBeVisible();
  });

  test("portfolio metrics are the backend's figures", async ({ page }) => {
    const portfolio = await backend<Portfolio>("getPortfolioOverview");
    await page.goto("/");

    await expect(page.getByTestId("kpi-active-projects")).toHaveText(count(portfolio.activeProjectCount));
    await expect(page.getByTestId("kpi-total-target")).toHaveText(count(portfolio.sample.totalTargetSample));
    await expect(page.getByTestId("kpi-net-valid")).toHaveText(count(portfolio.sample.netValidCompletes));
    await expect(page.getByTestId("kpi-outstanding")).toHaveText(count(portfolio.sample.outstandingSample));
    await expect(page.getByTestId("kpi-attention")).toHaveText(count(portfolio.needsAttentionCount));
    await expect(page.getByTestId("kpi-completion-pct")).toHaveText(`${oneDecimal(portfolio.sample.completionPct)}%`);
    for (const item of portfolio.riskDistribution) {
      await expect(page.getByTestId(`risk-count-${item.level}`)).toHaveText(String(item.count));
    }
  });

  test("portfolio metrics match the known deterministic fixture values", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("kpi-active-projects")).toHaveText("7");
    await expect(page.getByTestId("kpi-total-target")).toHaveText("5,300");
    await expect(page.getByTestId("kpi-net-valid")).toHaveText("3,025");
    await expect(page.getByTestId("kpi-outstanding")).toHaveText("2,275");
    await expect(page.getByTestId("kpi-attention")).toHaveText("4");
    await expect(page.getByTestId("kpi-completion-pct")).toHaveText("57.1%");
    await expect(page.getByTestId("reference-time")).toHaveText(FIXTURE.referenceTime);
    await expect(page.getByTestId("portfolio-freshness")).toContainText("6 fresh, 0 overdue, 1 stale, 0 without data");
    // The clock is named: a fixed test or demo clock is never presented as live time.
    await expect(page.getByTestId("reference-clock-mode")).toHaveAttribute("data-clock", "TEST_CLOCK");
    // Stale projects stay in the totals, with their share stated beside the total.
    await expect(page.getByTestId("kpi-stale-share")).toContainText("Includes 314 (13.8%) from 1");
    for (const [level, expected] of Object.entries({
      CRITICAL: "1", AT_RISK: "2", INSUFFICIENT_DATA: "1", SOFT_LAUNCH_REVIEW: "1", WATCH: "1", ON_TRACK: "1", COMPLETED: "1",
    })) {
      await expect(page.getByTestId(`risk-count-${level}`)).toHaveText(expected);
    }
    await expect(page.getByTestId("next-deadlines").getByRole("link")).toHaveCount(3);
    await page.screenshot({ path: screenshotPath("desktop-command-centre"), fullPage: true });
  });

  test("project table lists the synthetic projects in backend priority order", async ({ page }) => {
    const { projects } = await backend<{ projects: ProjectRow[] }>("listProjects");
    await page.goto("/");

    const rows = page.getByTestId("project-table").locator("tbody tr");
    await expect(rows).toHaveCount(8);
    const shownOrder = await rows.evaluateAll((list) => list.map((row) => row.getAttribute("data-testid")?.replace("project-row-", "")));
    expect(shownOrder).toEqual(FIXTURE.priorityOrder);
    expect(shownOrder).toEqual(projects.map((p) => p.projectId));

    // At desktop width every column fits: the table does not scroll sideways inside its card.
    const tableOverflow = await page
      .getByTestId("project-table")
      .evaluate((table) => Math.round(table.getBoundingClientRect().width - (table.parentElement?.clientWidth ?? 0)));
    expect(tableOverflow, "table wider than its container, in px").toBeLessThanOrEqual(0);

    for (const project of projects) {
      const row = page.getByTestId(`project-row-${project.projectId}`);
      await expect(row.getByRole("link", { name: project.projectName })).toBeVisible();
      await expect(row.getByTestId("risk-badge")).toHaveText(FIXTURE.riskLabels[project.projectId]);
      await expect(row.getByTestId("cell-outstanding")).toHaveText(project.remainingSample === null ? "—" : count(project.remainingSample));
    }
  });

  test("table figures match known fixture values, and unknown values are not shown as zero", async ({ page }) => {
    await page.goto("/");
    const critical = page.getByTestId("project-row-QP-2602");
    await expect(critical).toContainText("475 / 800");
    await expect(critical).toContainText("59.4%");
    await expect(critical.getByTestId("cell-outstanding")).toHaveText("325");
    await expect(critical.getByTestId("cell-observed-pace")).toHaveText("40.3/day");
    await expect(critical.getByTestId("cell-required-pace")).toHaveText("139.3/day");
    await expect(critical.getByTestId("cell-shortfall")).toHaveText("231");

    await expect(page.getByTestId("project-row-QP-2601").getByTestId("cell-shortfall")).toHaveText("None");

    // Stale data: last known delivery is shown, but no projection is invented.
    const stale = page.getByTestId("project-row-QP-2606");
    await expect(stale.getByTestId("freshness")).toHaveAttribute("data-freshness", "STALE");
    await expect(stale.getByTestId("cell-shortfall")).toHaveText("—");
    await expect(stale.getByTestId("cell-outstanding")).toHaveText("314");

    // Completed fieldwork has no required pace.
    await expect(page.getByTestId("project-row-QP-2608").getByTestId("cell-required-pace")).toHaveText("—");
  });

  test("project monitoring page shows the same project list", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Project Monitoring" }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByRole("heading", { level: 1, name: "Project Monitoring" })).toBeVisible();
    // Phase 2: the monitoring page has its own filterable, sortable table of the same projects, in the same priority order.
    await expect(page.getByTestId("monitor-table").locator("tbody tr")).toHaveCount(8);
    const ids = await page.getByTestId("monitor-table").locator("tbody tr").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-testid")?.replace("monitor-row-", "")));
    expect(ids).toEqual(FIXTURE.priorityOrder);
  });
});
