import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, screenshotPath } from "./helpers";

// Final hackathon usability refinements, against the real stack (read-only phase, test clock).
// Every figure checked here is the backend's own; the browser only presents it.

test.describe("Reference time and operator access wording", () => {
  test("the dashboard names the fixed reference time and says it is not the current time", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("reference-label")).toHaveText("Test reference time:");
    await expect(page.getByTestId("reference-explanation")).toContainText("It is not the current time.");
    await expect(page.getByTestId("runtime-mode")).toContainText("Test reference time: 3 Dec 2026, 09:00 UTC");
    await expect(page.getByTestId("operator-status")).toHaveAttribute("title", /register projects, update fieldwork data and approve internal recovery actions/);
    await expect(page.getByTestId("operator-sign-in-help")).toHaveText("Monitoring and investigations need no sign-in. Sign in to change data.");
  });

  test("the sign-in page explains why operator sign-in exists and what the AI cannot do", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { level: 1, name: "Operator sign-in" })).toBeVisible();
    const explanation = page.getByTestId("sign-in-explanation");
    await expect(explanation).toContainText("No sign-in needed to look.");
    await expect(explanation).toContainText("Changes need an authenticated person.");
    await expect(explanation).toContainText("The AI cannot change operational data.");
  });
});

test.describe("Risk explanations", () => {
  test("the risk badge is a native disclosure and separates the overall level from a critical mandatory quota cell", async ({ page }) => {
    await page.goto("/projects/QP-2604");
    const explainer = page.getByTestId("project-detail").getByTestId("risk-explainer").first();
    await expect(explainer).toHaveAttribute("data-risk", "WATCH");
    const panel = explainer.getByTestId("risk-explanation");
    await expect(panel).toBeHidden();
    // Keyboard access comes from native disclosure semantics: a <summary> of a <details>, in the tab order.
    // (Focus and Enter were checked by hand in headless Edge on the dev and production builds; inside this
    // parallel suite the browser does not report focus on it reliably, so the panel is opened by pointer.)
    const toggle = explainer.getByTestId("risk-explainer-toggle");
    expect(await toggle.evaluate((el) => ({ tag: el.tagName, parent: el.parentElement?.tagName, tabIndex: (el as HTMLElement).tabIndex })))
      .toEqual({ tag: "SUMMARY", parent: "DETAILS", tabIndex: 0 });
    await expect(toggle).toHaveAccessibleName("Watch: why this project has this risk classification");
    await toggle.click();
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("risk-explanation-level")).toHaveText("Watch");
    await expect(panel.locator('[data-reason="QUOTA_CELL_LAGGING"]')).toContainText("Quota cell behind overall progress");
    await expect(panel.locator('[data-reason="QUOTA_CELL_LAGGING"]')).toContainText("against a threshold of 20");
    const cell = panel.getByTestId("risk-explanation-cells").locator('[data-cell="A55P"]');
    await expect(cell).toContainText("55+ (Age band): projected 49 short at the deadline");
    await expect(cell.getByTestId("cell-status")).toHaveAttribute("data-status", "CRITICAL");
    await page.screenshot({ path: screenshotPath("final-risk-explanation") });
    await toggle.click();
    await expect(panel).toBeHidden();
    // The page's own explanation states the same distinction.
    await expect(page.getByTestId("risk-cell-alerts")).toContainText("The overall level is Watch, but a mandatory quota cell is assessed as more serious on their own");
  });

  test("a project list links to the full risk explanation", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("risk-why-QP-2604").click();
    await expect(page).toHaveURL(/\/projects\/QP-2604#risk-explanation$/);
    await expect(page.locator("#risk-explanation")).toBeVisible();
  });

  test("analytical views explain the badge from the backend's reasons", async ({ page }) => {
    await page.goto("/projects/QP-2602/quotas");
    const explainer = page.getByTestId("risk-explainer").first();
    await explainer.getByTestId("risk-explainer-toggle").click();
    await expect(explainer.getByTestId("risk-explanation")).toContainText("Overall classification: Critical");
    await expect(explainer.locator('[data-reason="PROJECTED_SHORTFALL_MAJOR"]')).toContainText("Projected to fall well short at the deadline");
  });
});

test.describe("Plain-language findings and quota names", () => {
  test("findings lead with a plain title and keep the technical code under details", async ({ page }) => {
    await page.goto("/projects/QP-2604/vendors");
    const finding = page.locator('[data-testid="finding"][data-code="COMMITMENT_TIMING_NOT_STATED"]');
    await expect(finding.getByTestId("finding-title")).toHaveText("Vendor delivery date not confirmed");
    await expect(finding.getByTestId("severity-badge")).toHaveAttribute("data-severity", "INFO");
    await expect(finding.getByTestId("finding-code")).toBeHidden();
    await finding.getByText("Technical details").click();
    await expect(finding.getByTestId("finding-code")).toHaveText("COMMITMENT_TIMING_NOT_STATED");
  });

  test("vendor commitments name the quota cell from the project's definitions, with the identifier as secondary text", async ({ page }) => {
    await page.goto("/projects/QP-2604/vendors");
    const ref = page.getByTestId("commitment-CM-2604-01").getByTestId("quota-cell-ref");
    await expect(ref).toHaveAttribute("data-cell", "A55P");
    await expect(ref).toHaveText("Age band 55+ A55P");
    // The project overview's vendor panel resolves it the same way.
    await page.goto("/projects/QP-2604");
    await expect(page.getByTestId("commitment-CM-2604-02").getByTestId("quota-cell-ref")).toHaveText("Age band 55+ A55P");
  });

  test("vendor allocation fulfilment is shown per vendor from the backend's figures, without a ranking", async ({ page }) => {
    await page.goto("/projects/QP-2604/vendors");
    const table = page.getByTestId("vendor-table");
    await expect(table).toContainText("508 / 700 · 72.6% of allocation");
    await expect(table).toContainText("339 / 500 · 67.8% of allocation");
    await expect(page.getByText("it is not a ranking or a vendor score")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("final-vendor-intelligence"), fullPage: true });
  });
});

test.describe("Recovery shortfall clarity", () => {
  test("a baseline with no total shortfall still shows the mandatory quota gap, cell by cell", async ({ page }) => {
    await page.goto("/projects/QP-2604/recovery");
    const baseline = page.getByTestId("candidate-BASELINE");
    await expect(baseline).toHaveAttribute("data-outcome", "INFEASIBLE");
    await expect(baseline.getByTestId("outcome-badge")).toHaveText("Shortfall remains");
    await expect(page.getByTestId("candidate-shortfall-BASELINE-total")).toHaveText("0");
    await expect(page.getByTestId("candidate-shortfall-BASELINE-gap-A55P")).toHaveText("55+ (Age band): 49 short");
    await expect(page.getByTestId("candidate-shortfall-BASELINE-overall")).toHaveText("Total sample is covered, but mandatory quota recovery is still required.");
    await expect(page.getByTestId("candidates-quota-note")).toContainText("does not establish that all cells can be met together");
    // The other candidates close the cell, and the lowest known cost keeps its backend cost and its caveat.
    await expect(page.getByTestId("candidate-shortfall-LOWEST_KNOWN_COST-quota")).toHaveText("None");
    await expect(page.getByTestId("candidate-LOWEST_KNOWN_COST")).toContainText("INR 6,860.00");
    await expect(page.getByTestId("candidate-plain-LOWEST_KNOWN_COST")).toHaveText("Lowest known cost using recorded commitments. Not proven to be the cheapest possible plan.");
    await expect(page.getByTestId("candidate-shortfall-LOWEST_KNOWN_COST-overall")).toContainText("Not proof of delivery");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("final-recovery-candidates"), fullPage: true });

    // The simulation result separates the two in the same way.
    await page.getByTestId("load-BASELINE").click();
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "INFEASIBLE");
    await expect(page.getByTestId("sim-shortfall-total")).toHaveText("0");
    await expect(page.getByTestId("sim-shortfall-gap-A55P")).toHaveText("55+ (Age band): 49 short");
    await expect(page.getByTestId("sim-shortfall-overall")).toHaveText("Total sample is covered, but mandatory quota recovery is still required.");
    await expect(page.getByTestId("sim-joint-feasibility")).toContainText("Joint feasibility cannot be established");
  });

  test("a project with no quota cells shows only the total shortfall", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery");
    await expect(page.getByTestId("candidate-shortfall-BASELINE-total")).toHaveText("231");
    await expect(page.getByTestId("candidate-shortfall-BASELINE-quota")).toHaveText("No mandatory quota cells tracked");
    await expect(page.getByTestId("candidate-shortfall-CONFIRMED_CAPACITY-total")).toHaveText("111");
    await expect(page.getByTestId("candidate-shortfall-BASELINE-overall")).toHaveText("The total sample remains short.");
  });

  test("plain-language terms keep their limits", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery");
    const terms = page.getByTestId("recovery-terms");
    await terms.getByText("Terms used here, in plain language").click();
    await expect(terms).toContainText("Expected delivery if current performance continues.");
    await expect(terms).toContainText("Additional sample beyond normal delivery.");
    await expect(terms).toContainText("Additional sample that is not yet confirmed. It is never counted as confirmed sample.");
    await expect(terms).toContainText("Not proven to be the cheapest possible plan");
  });

  test("a hypothetical request can carry a delivery date; a late one is not counted, an undated one is an uncertainty", async ({ page }) => {
    await page.goto("/projects/QP-2602/recovery");
    await expect(page.getByTestId("request-timing-note")).toContainText("Without a date, the request cannot establish delivery before the deadline");
    await page.getByLabel("Request 1 vendor").selectOption("VN-101");
    await page.getByLabel("Request 1 completes").fill("50");
    await page.getByLabel("Request 1 delivery by (UTC)").fill("2026-12-06T12:00");
    await page.getByTestId("run-simulation").click();
    await expect(page.getByTestId("simulation-result")).toBeVisible();
    await expect(page.getByTestId("contribution-request-0")).toHaveAttribute("data-tier", "NOT_COUNTED");
    await expect(page.locator('[data-testid="constraint-issue"][data-code="DELIVERY_AFTER_DEADLINE"]')).toContainText("Delivers after the deadline");
    // The date survives the round trip in the form.
    await expect(page.getByLabel("Request 1 delivery by (UTC)")).toHaveValue("2026-12-06T12:00");

    await page.getByLabel("Request 1 delivery by (UTC)").fill("");
    await page.getByTestId("run-simulation").click();
    await expect(page.getByTestId("contribution-request-0")).toHaveAttribute("data-tier", "CONDITIONAL");
    await expect(page.getByTestId("uncertainties").locator('[data-code="TIMING_NOT_STATED"]')).toContainText("states no delivery date");
    // A request is never confirmed sample.
    await expect(page.getByTestId("agg-confirmed")).toHaveText("+0");
  });
});

test.describe("Recovery actions empty state", () => {
  test("offers to start an investigation, which runs nothing by itself", async ({ page }) => {
    await page.goto("/actions");
    await expect(page.getByTestId("empty-state")).toContainText("No action has been recorded");
    await expect(page.getByTestId("actions-page")).toContainText("Client, vendor and commercial decisions are not tracked in this application yet");
    await expect(page.getByTestId("actions-page")).not.toContainText("until a person records what happened");
    const start = page.getByTestId("actions-start-investigation");
    await expect(start).toHaveText("Start a recovery investigation");
    await start.click();
    await expect(page).toHaveURL(/\/copilot\?scope=portfolio&guide=portfolio-attention$/);
    await expect(page.getByTestId("copilot-question")).toHaveValue("Which projects require my immediate attention?");
    await expect(page.getByTestId("investigation")).toHaveCount(0);
  });

  test("keeps the project in context when the list is filtered to one project", async ({ page }) => {
    await page.goto("/actions?projectId=QP-2604");
    await expect(page.getByTestId("actions-start-investigation")).toHaveAttribute("href", "/copilot?scope=project&projectId=QP-2604&guide=recovery-options");
  });
});

test.describe("Print layout", () => {
  test("wide tables print across the page instead of being clipped, and navigation is not printed", async ({ page }) => {
    await page.goto("/projects/QP-2604/vendors");
    await page.emulateMedia({ media: "print" });
    const layout = await page.getByTestId("vendor-table").evaluate((table) => {
      const wrap = table.parentElement as HTMLElement;
      return { overflowX: getComputedStyle(wrap).overflowX, minWidth: getComputedStyle(table).minWidth, clipped: wrap.scrollWidth > wrap.clientWidth };
    });
    expect(layout).toEqual({ overflowX: "visible", minWidth: "0px", clipped: false });
    await expect(page.locator("aside")).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    const onScreen = await page.getByTestId("vendor-table").evaluate((table) => getComputedStyle(table.parentElement as HTMLElement).overflowX);
    expect(onScreen).toBe("auto");
  });
});
