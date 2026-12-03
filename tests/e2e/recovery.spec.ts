import { expect, test, type Page } from "@playwright/test";
import { backend, expectNoHorizontalOverflow, screenshotPath } from "./helpers";

// The recovery simulator against the real stack. Scenarios are built through the form and
// simulated by the GraftCode-hosted backend. Every check reads the backend's figures.

type AnyData = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOTICE = "Simulation only. No operational changes have been applied.";

async function storeCounters(): Promise<AnyData> {
  const health = await backend<AnyData>("getServiceHealth");
  const { revision, auditEventCount, projectCount, snapshotCount } = health.dataset;
  return { revision, auditEventCount, projectCount, snapshotCount };
}

async function run(page: Page) {
  await page.getByTestId("run-simulation").click();
  await expect(page.getByTestId("simulation-result").or(page.getByTestId("scenario-refused"))).toBeVisible();
}

test.describe("Recovery simulator", () => {
  test("states that it is a simulation, shows the baseline and deterministic candidates", async ({ page }) => {
    await page.goto("/recovery");
    await expect(page.getByTestId("recovery-projects").locator("tbody tr").first()).toHaveAttribute("data-testid", "recovery-project-QP-2602");
    await page.getByTestId("open-recovery-QP-2602").click();
    await expect(page).toHaveURL(/\/projects\/QP-2602\/recovery$/);
    await expect(page.getByTestId("recovery-notice")).toHaveText(NOTICE);
    await expect(page.getByTestId("rb-projected")).toHaveText("569");
    await expect(page.getByTestId("rb-shortfall")).toHaveText("231");
    await expect(page.getByTestId("rb-required")).toHaveText("139.3/day");
    const candidates = page.getByTestId("candidates").locator("> li");
    await expect(candidates).toHaveCount(4);
    await expect(page.getByTestId("candidate-BASELINE")).toHaveAttribute("data-outcome", "INFEASIBLE");
    await expect(page.getByTestId("candidate-CONFIRMED_CAPACITY")).toHaveAttribute("data-outcome", "INFEASIBLE");
    await expect(page.getByTestId("candidate-LOWEST_KNOWN_COST")).toContainText("Greedy heuristic");
    await expect(page.getByTestId("candidate-DEADLINE_EXTENSION")).toHaveAttribute("data-outcome", "FEASIBLE_IF_APPROVED");
    // No control pretends to approve or execute anything.
    await expect(page.getByRole("button", { name: /approve|apply|execute|confirm/i })).toHaveCount(0);
  });

  test("a candidate loads into the form and simulates: hypothetical extension, feasible only if approved", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery");
    await page.getByTestId("load-DEADLINE_EXTENSION").click();
    const result = page.getByTestId("simulation-result");
    await expect(result).toHaveAttribute("data-outcome", "FEASIBLE_IF_APPROVED");
    await expect(page.getByTestId("simulation-notice")).toHaveText(NOTICE);
    await expect(page.getByLabel("Use CM-2602-01")).toBeChecked();
    await expect(page.getByLabel("Deadline extension")).toHaveValue("72");
    await expect(page.getByTestId("bar-baseline")).toHaveText("690");
    await expect(page.getByTestId("bar-confirmed")).toHaveText("810");
    await expect(page.getByTestId("agg-remaining-confirmed")).toHaveText("0");
    await expect(page.getByTestId("approvals").locator('[data-code="DEADLINE_EXTENSION"]')).toContainText("Client approval to extend the fieldwork deadline by 72 hours");
    await expect(page.getByTestId("sim-deadline")).toContainText("(hypothetical)");
    await expect(page.getByTestId("sim-cost-total")).toHaveText("EUR 492.00");
    // Client approval alone does not make it feasible: budget confirmation is outstanding too, and both are shown.
    await expect(page.getByTestId("simulation-result").getByTestId("outcome-badge").first()).toHaveText("Feasible only with client approval and budget confirmation");
    const conditions = page.getByTestId("outcome-conditions");
    await expect(conditions).toContainText("All 2 conditions must be met; none is enough on its own");
    await expect(conditions.locator('[data-code="CLIENT_APPROVAL"]')).toBeVisible();
    await expect(conditions.locator('[data-code="BUDGET_CONFIRMATION"]')).toContainText("EUR 492");
    await expect(page.getByTestId("candidate-conditions-DEADLINE_EXTENSION")).toHaveText("Needs: client approval + budget confirmation");
    // With a sufficient budget only client approval remains.
    await page.getByLabel("Available budget").fill("600");
    await run(page);
    await expect(page.getByTestId("outcome-conditions").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("simulation-result").getByTestId("outcome-badge").first()).toHaveText("Feasible only if approved");
  });

  test("feasible within recorded assumptions: a confirmed incremental cell commitment closes the hard-cell gap, and only a stated budget makes it fully feasible", async ({ page }) => {
    await page.goto("/projects/QP-2604/recovery");
    await expect(page.getByTestId("recovery-hard-cells")).toContainText("55+");
    await expect(page.getByTestId("commitment-input-CM-2604-01").getByTestId("capacity-basis")).toHaveText("Incremental to normal delivery");
    await page.getByLabel("Use CM-2604-01").check();
    await run(page);
    // Delivery is covered, but the cost is not confirmed against a budget: not labelled fully feasible.
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "FEASIBLE_PENDING_BUDGET");
    await expect(page.getByTestId("outcome-reasons")).toContainText("not confirmed against an available budget");
    await page.getByLabel("Available budget").fill("9000");
    await expect(page.getByLabel("Budget currency")).toHaveValue("INR");
    await run(page);
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "FEASIBLE");
    await expect(page.getByTestId("sim-budget")).toHaveAttribute("data-status", "WITHIN_BUDGET");
    await expect(page.getByTestId("sim-cell-A55P")).toHaveAttribute("data-status", "COVERED_BY_CONFIRMED");
    await expect(page.getByTestId("contribution-CM-2604-01")).toHaveAttribute("data-tier", "CONFIRMED");
    await expect(page.getByTestId("sim-cost-total")).toHaveText("INR 8,400.00");
    await expect(page.getByTestId("constraints-ok")).toBeVisible();
    await page.screenshot({ path: screenshotPath("phase2-recovery-feasible"), fullPage: true });
  });

  test("infeasible: every recorded commitment still leaves a shortfall; the unconfirmed one is conditional", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery");
    await page.getByLabel("Use CM-2602-01").check();
    await page.getByLabel("Use CM-2602-02").check();
    await run(page);
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "INFEASIBLE");
    await expect(page.getByTestId("contribution-CM-2602-01")).toHaveAttribute("data-tier", "CONFIRMED");
    await expect(page.getByTestId("contribution-CM-2602-02")).toHaveAttribute("data-tier", "CONDITIONAL");
    await expect(page.getByTestId("contribution-CM-2602-02")).toContainText("84 gross completes");
    await expect(page.getByTestId("agg-confirmed")).toHaveText("+120");
    await expect(page.getByTestId("agg-conditional")).toHaveText("+200");
    await expect(page.getByTestId("agg-remaining-confirmed")).toHaveText("111");
    await expect(page.getByTestId("agg-remaining-conditional")).toHaveText("31");
    await expect(page.getByTestId("outcome-reasons")).toContainText("The total remains 31 short even with every counted addition.");
    await expect(page.getByTestId("approvals").locator('[data-code="CONFIRM_CAPACITY"]')).toContainText("SampleHarbor");
    await page.screenshot({ path: screenshotPath("phase2-recovery-infeasible"), fullPage: true });
  });

  test("exceeding recorded capacity is a constraint violation, and the excess is not counted", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery");
    await page.getByLabel("Use CM-2602-01").check();
    await page.getByLabel("Completes from CM-2602-01").fill("150");
    await run(page);
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "CONSTRAINT_VIOLATION");
    const issue = page.locator('[data-testid="constraint-issue"][data-code="CAPACITY_EXCEEDED"]');
    await expect(issue).toHaveAttribute("data-blocking", "true");
    await expect(issue).toContainText("Only 120 are counted; 30 exceed the recorded capacity.");
    await expect(page.getByTestId("agg-confirmed")).toHaveText("+120");
  });

  test("a budget below the known cost is a violation; no budget is unknown, not unlimited", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery");
    await page.getByLabel("Use CM-2602-01").check();
    await run(page);
    await expect(page.getByTestId("sim-budget")).toHaveAttribute("data-status", "NOT_PROVIDED");
    await expect(page.getByTestId("sim-budget")).toContainText("unknown, not unlimited");
    await page.getByLabel("Available budget").fill("400");
    await expect(page.getByLabel("Budget currency")).toHaveValue("EUR");
    await run(page);
    await expect(page.getByTestId("sim-budget")).toHaveAttribute("data-status", "OVER_BUDGET");
    await expect(page.getByTestId("sim-budget")).toContainText("over by EUR 92.00");
    await expect(page.locator('[data-testid="constraint-issue"][data-code="OVER_BUDGET"]')).toHaveAttribute("data-blocking", "true");
    await page.screenshot({ path: screenshotPath("phase2-recovery-over-budget"), fullPage: true });
  });

  test("unknown capacity counts as nothing; a request to an additional supplier stays conditional with unknown cost", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery");
    await page.getByLabel("Use CM-2602-03").check();
    await page.getByLabel("Request 1 vendor").selectOption("VN-102");
    await page.getByLabel("Request 1 completes").fill("40");
    await run(page);
    await expect(page.getByTestId("contribution-CM-2602-03")).toHaveAttribute("data-tier", "NOT_COUNTED");
    await expect(page.locator('[data-testid="constraint-issue"][data-code="CAPACITY_UNKNOWN"]')).toHaveAttribute("data-blocking", "false");
    await expect(page.getByTestId("contribution-request-1")).toHaveAttribute("data-tier", "CONDITIONAL");
    await expect(page.getByTestId("contribution-request-1")).toContainText("additional supplier");
    await expect(page.getByTestId("sim-cost")).toHaveAttribute("data-status", "UNKNOWN");
    await expect(page.getByTestId("approvals").locator('[data-code="ADD_SUPPLIER"]')).toContainText("OpinionGrid");
    await expect(page.getByTestId("agg-confirmed")).toHaveText("+0");
    await expect(page.getByTestId("agg-conditional")).toHaveText("+40");
  });

  test("a hypothetical quota relaxation is reported against the current specification too", async ({ page }) => {
    await page.goto("/projects/QP-2604/recovery");
    await page.getByLabel("Quota cell to relax").selectOption("A55P");
    await page.getByLabel("Relaxed cell target").fill("190");
    await run(page);
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "FEASIBLE_IF_APPROVED");
    await expect(page.getByTestId("sim-cell-A55P")).toContainText("hypothetical");
    await expect(page.getByTestId("current-specification")).toContainText("Under the current specification \"55+\" would still be short");
    await expect(page.getByTestId("approvals").locator('[data-code="QUOTA_RELAXATION"]')).toContainText("from 240 to 190");
  });

  test("a confirmed commitment that is already part of normal delivery is never added to the projection", async ({ page }) => {
    await page.goto("/projects/QP-2605/recovery");
    const row = page.getByTestId("commitment-input-CM-2605-01");
    await expect(row).toHaveAttribute("data-eligibility", "NOT_COUNTABLE");
    await expect(row.getByTestId("capacity-basis")).toHaveText("Already in normal delivery");
    await page.getByLabel("Use CM-2605-01").check();
    await run(page);
    await expect(page.getByTestId("contribution-CM-2605-01")).toHaveAttribute("data-tier", "NOT_COUNTED");
    await expect(page.locator('[data-testid="constraint-issue"][data-code="CAPACITY_ALREADY_IN_BASELINE"]')).toHaveAttribute("data-blocking", "false");
    await expect(page.getByTestId("bar-baseline")).toHaveText("593");
    await expect(page.getByTestId("bar-confirmed")).toHaveText("593");
    await expect(page.getByTestId("agg-confirmed")).toHaveText("+0");
  });

  test("missing data: a stale project cannot be assessed and says what evidence is needed", async ({ page }) => {
    await page.goto("/projects/QP-2606/recovery");
    await expect(page.getByTestId("rb-projected")).toHaveText("Not projected");
    await expect(page.getByTestId("candidate-DATA_REQUIRED")).toHaveAttribute("data-outcome", "INDETERMINATE");
    await expect(page.getByTestId("candidate-DATA_REQUIRED")).toContainText("Obtain current observations");
    await page.goto("/projects/QP-2608/recovery");
    await expect(page.getByTestId("recovery-not-applicable")).toContainText("Fieldwork is closed");
  });

  test("an invalid scenario is refused by the backend with each problem named", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery?run=1&rev=0&rv_1=VN-101&rn_1=-5&ext=999");
    const refused = page.getByTestId("scenario-refused");
    await expect(refused).toHaveAttribute("data-code", "INVALID_SCENARIO");
    await expect(refused).toContainText("actions[0].completes");
    await expect(refused).toContainText("actions[1].hours");
    await expect(page.getByTestId("simulation-result")).toHaveCount(0);
  });

  test("simulating changes nothing: same revision, records and audit trail before and after", async ({ page }) => {
    const before = await storeCounters();
    await page.goto("/projects/QP-2602/recovery");
    await page.getByLabel("Use CM-2602-01").check();
    await page.getByLabel("Use CM-2602-02").check();
    await page.getByLabel("Deadline extension").selectOption("48");
    await page.getByLabel("Available budget").fill("1000");
    await run(page);
    await expect(page.getByTestId("simulation-result")).toBeVisible();
    await page.goto("/projects/QP-2604/recovery?run=1&use=CM-2604-01&n_CM-2604-01=500");
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "CONSTRAINT_VIOLATION");
    expect(await storeCounters()).toEqual(before);
  });

  test("the simulator fits the desktop width", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery?run=1&use=CM-2602-01&use=CM-2602-02&ext=72");
    await expect(page.getByTestId("simulation-result")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
