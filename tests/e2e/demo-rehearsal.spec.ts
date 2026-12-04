import { expect, test } from "@playwright/test";
import { investigate, investigationId, proposalOf } from "./copilot-helpers";
import { backend, expectNoHorizontalOverflow, RUN, screenshotPath, signIn, storeState } from "./helpers";

// Phase 4: a rehearsal of the hackathon demonstration (docs/DEMO_SCRIPT.md), scene by scene, in
// the browser, on the isolated test instance. It runs FIRST in the writes phase, on the freshly
// reset store, so it sees the seed's figures: the same ones the demo workspace shows at revision 0.
//
// It records nothing. The proposal is reviewed and then rejected; recording an action is
// rehearsed by copilot-actions.spec.ts, which runs next. Figures are compared with the backend,
// read through native MCP at test time, rather than written into the test.

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
test.describe.configure({ mode: "serial" });

const PROJECT = "QP-2602";

test.describe("Demonstration rehearsal (docs/DEMO_SCRIPT.md)", () => {
  test("the whole script, from the command centre to a reviewed proposal, with nothing recorded", async ({ page }) => {
    test.setTimeout(120_000);
    expect(RUN.phase).toBe("writes");
    const before = await storeState();
    const forecast = await backend<Json>("getDeliveryForecast", { projectId: PROJECT });
    const projectBefore = (await backend<Json>("getProjectDetails", { projectId: PROJECT })).project;

    // Scene 1. Command centre: the connection is real and QP-2602 leads the attention queue.
    await page.goto("/");
    await expect(page.getByTestId("connection-status")).toContainText("Gateway connected");
    const first = page.getByTestId("attention-item").first();
    await expect(first).toHaveAttribute("data-project", PROJECT);
    await expect(first).toHaveAttribute("data-severity", "CRITICAL");
    // Evidence lines read as values, not raw unit names (Phase 4 formatting), and no field name leaks.
    await expect(page.getByTestId("attention-item").filter({ hasText: "threshold" }).first()).toContainText(/Observed [\d.]+%? · threshold [\d.]+%?( \(|$)/);
    await expect(page.locator("main")).not.toContainText("projectsReporting");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("demo-01-command-centre") });

    // Scene 2. Project overview: delivery, remaining sample and the baseline forecast, as the backend reports them.
    await page.goto(`/projects/${PROJECT}`);
    await expect(page.getByTestId("forecast-card")).toBeVisible();
    await expect(page.getByTestId("forecast-raw")).toHaveText(String(forecast.baseline.rawProjectedNetAtDeadline));
    await expect(page.getByTestId("forecast-shortfall")).toHaveText(String(forecast.baseline.projectedShortfall));
    await expect(page.getByTestId("forecast-explanation")).toContainText(`${forecast.observed.netValidCompletes} of ${forecast.observed.targetSample}`);
    await page.screenshot({ path: screenshotPath("demo-02-project-overview") });

    // Scene 3. The copilot, in mock mode, with real native MCP tool calls.
    const investigation = await investigate(page, { projectId: PROJECT, guide: "recovery-no-extension" });
    const id = investigationId(page);
    await expect(investigation).toHaveAttribute("data-mode", "mock");
    await expect(investigation).toHaveAttribute("data-status", "COMPLETED");
    await expect(page.getByTestId("copilot-mode-banner")).toContainText("No language model was called");
    const calls = await page.getByTestId("tool-event").count();
    expect(calls).toBeGreaterThan(0);
    await expect(page.getByTestId("copilot-real-mcp")).toContainText(String(calls));
    // The summary answers the question in plain words, and keeps the simulator's code for traceability.
    const summary = page.getByTestId("investigation-summary");
    await expect(summary).toContainText("No simulated scenario without a hypothetical change");
    await expect(summary).toContainText("(FEASIBLE_IF_APPROVED): it needs client approval and budget confirmation, which have not been given");
    await page.getByTestId("investigation").scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshotPath("demo-03-copilot-summary") });
    // Every option card states its outstanding conditions; the material uncertainties are listed, not hidden.
    const extension = page.locator('[data-testid="recovery-option"]').filter({ hasText: "deadline extension" });
    await expect(extension.getByTestId("option-condition")).toHaveCount(2);
    await expect(page.getByTestId("uncertainties")).toContainText("respondents are distinct");
    await page.getByTestId("recovery-options").scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshotPath("demo-04-copilot-options") });
    await page.getByTestId("tool-activity").scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshotPath("demo-05-tool-activity") });

    // Scene 4. The deterministic simulator: a two-vendor scenario states its distinct-respondent assumption openly.
    await page.goto(`/projects/${PROJECT}/recovery`);
    await page.locator('a[data-testid^="load-"][href*="CM-2602-02"]').first().click();
    await expect(page.getByTestId("simulation-result")).toBeVisible();
    await expect(page.getByTestId("sim-assumptions")).toBeVisible();
    await expect(page.getByTestId("sim-assumptions")).toContainText("distinct respondents; the recorded data does not establish respondent uniqueness across vendors");
    await page.goto(`/projects/${PROJECT}/recovery`);
    await page.getByTestId("load-DEADLINE_EXTENSION").click();
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "FEASIBLE_IF_APPROVED");
    await expect(page.getByTestId("sim-budget")).toContainText("unknown, not unlimited");
    await expectNoHorizontalOverflow(page);
    await page.getByTestId("simulation-result").scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshotPath("demo-06-simulator-extension") });

    // Scene 5. Human approval: sign in, return to the same investigation, review the exact proposal.
    await signIn(page, `/copilot?inv=${id}`);
    await expect(page.getByTestId("investigation")).toHaveAttribute("data-investigation-id", id);
    const card = proposalOf(page, "REQUEST_DEADLINE_EXTENSION");
    await card.getByTestId("proposal-review").click();
    const panel = card.getByTestId("action-review");
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("review-notice")).toContainText("Internal follow-up record only");
    await expect(panel.getByTestId("review-external")).toContainText("client · pending");
    await expect(panel.getByTestId("review-revision")).toContainText(`Store revision ${before.revision}`);
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshotPath("demo-07-action-review") });

    // In the rehearsal the proposal is rejected: nothing is recorded and nothing changes.
    await panel.getByTestId("action-reject").click();
    await expect(card).toHaveAttribute("data-state", "rejected");
    expect(await storeState()).toEqual(before);
    expect((await backend<Json>("getProjectDetails", { projectId: PROJECT })).project).toEqual(projectBefore);
    await page.goto("/actions");
    await expect(page.getByTestId("actions-page")).toHaveAttribute("data-total", "0");
    await page.screenshot({ path: screenshotPath("demo-08-actions-empty") });
  });
});
