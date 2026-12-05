import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, fillRegistration, FIXTURE, screenshotPath, signIn } from "./helpers";

test.describe("Mobile layout", () => {
  test("Command Centre is usable without horizontal overflow", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Fieldwork Command Centre" })).toBeVisible();
    await expect(page.getByTestId("connection-status")).toHaveAttribute("data-state", "connected");

    // Same backend figures as on desktop.
    await expect(page.getByTestId("kpi-net-valid")).toHaveText("3,025");
    await expect(page.getByTestId("kpi-outstanding")).toHaveText("2,275");

    // The wide table is replaced by cards, in the same priority order.
    await expect(page.getByTestId("project-table")).toBeHidden();
    const cards = page.getByTestId("project-cards").locator("> li");
    await expect(cards).toHaveCount(8);
    const order = await cards.evaluateAll((list) => list.map((item) => item.getAttribute("data-testid")?.replace("project-card-", "")));
    expect(order).toEqual(FIXTURE.priorityOrder);
    await expect(page.getByTestId("project-card-QP-2602").getByTestId("risk-badge")).toHaveText("Critical");

    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("mobile-command-centre"), fullPage: true });
  });

  test("navigation menu opens, lists the modules and navigates", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("mobile-menu")).toHaveCount(0);
    await page.getByTestId("mobile-menu-button").click();

    const menu = page.getByTestId("mobile-menu");
    await expect(menu).toBeVisible();
    // Every module is a live link since Phase 3, including the copilot and its recorded actions.
    await expect(menu.getByRole("link", { name: "AI Fieldwork Copilot" })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Recovery Actions" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("mobile-navigation") });

    await menu.getByRole("link", { name: "Project Monitoring" }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByTestId("mobile-menu")).toHaveCount(0);
    await expect(page.getByTestId("project-cards").locator("> li")).toHaveCount(8);
    await expectNoHorizontalOverflow(page);
  });

  test("project detail opens from a card and fits the viewport", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("project-card-QP-2605").getByRole("link").click();
    await expect(page).toHaveURL(/\/projects\/QP-2605$/);
    await expect(page.getByTestId("detail-net-valid")).toHaveText("422");
    await expect(page.getByTestId("detail-rejection-rate")).toHaveText("20.4%");
    await expect(page.getByTestId("delivery-trend").locator("svg.recharts-surface")).toBeVisible();

    // The snapshot table scrolls inside its own container; the page itself does not.
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("mobile-project-detail"), fullPage: true });
  });

  test("quota groups, vendors and the runtime bar fit the viewport", async ({ page }) => {
    await page.goto("/projects/QP-2604");
    await expect(page.getByTestId("quota-group-age-band").getByTestId("quota-cell-A55P")).toContainText("102 / 240");
    await expect(page.getByTestId("vendor-panel")).toBeVisible();
    await expect(page.getByTestId("runtime-mode")).toHaveAttribute("data-clock", "TEST_CLOCK");
    await expect(page.getByTestId("changes-status")).toHaveText("Read-only");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("mobile-quota-and-vendors"), fullPage: true });
  });

  test("sign-in and the registration form are usable on a phone", async ({ page }) => {
    await signIn(page, "/projects/new");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await fillRegistration(page);
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    // Read-only instance: the change can be previewed but not saved.
    await expect(page.getByTestId("confirm-button")).toBeDisabled();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("mobile-registration-preview"), fullPage: true });

    await page.goto("/import");
    await expect(page.getByTestId("import-text")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("Phase 2: monitoring cards, analytical views and the recovery simulator fit a phone", async ({ page }) => {
    await page.goto("/projects?market=United%20States");
    await expect(page.getByTestId("project-cards").locator("> li")).toHaveCount(2);
    await expect(page.getByTestId("scope-net")).toHaveText("632");
    await expectNoHorizontalOverflow(page);
    for (const path of ["/projects/QP-2605/performance", "/projects/QP-2605/quotas", "/projects/QP-2605/vendors", "/projects/QP-2605/quality", "/vendors"]) {
      await page.goto(path);
      await expect(page.getByTestId("project-tabs").or(page.getByRole("heading", { level: 1, name: "Vendor Intelligence" }))).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
    await page.goto("/projects/QP-2602/recovery?run=1&rev=0&use=CM-2602-01&ext=72");
    await expect(page.getByTestId("recovery-notice")).toBeVisible();
    await expect(page.getByTestId("simulation-result")).toHaveAttribute("data-outcome", "FEASIBLE_IF_APPROVED");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("mobile-recovery-simulator"), fullPage: true });
  });

  test("the copilot is usable on a phone: ask, read the evidence, edit a draft", async ({ page }) => {
    await page.goto("/projects/QP-2602");
    await page.getByTestId("copilot-entry").click();
    await expect(page.getByTestId("copilot-project")).toHaveValue("QP-2602");
    await expect(page.getByTestId("copilot-question")).toHaveValue("Why is this project at risk?");
    await expectNoHorizontalOverflow(page);
    await page.getByTestId("copilot-run").click();
    const investigation = page.getByTestId("investigation");
    await expect(investigation).toHaveAttribute("data-status", "COMPLETED", { timeout: 30_000 });
    await expect(investigation).toHaveAttribute("data-mode", "mock");
    await expect(page.getByTestId("copilot-finding").first()).toContainText("Net valid completes are 475 of 800");
    await expect(page.locator('[data-testid="recovery-option"][data-candidate="DEADLINE_EXTENSION"]').getByTestId("option-condition")).toHaveCount(2);
    // Wide tables scroll inside their own box; the page itself never scrolls sideways.
    await expect(page.getByTestId("tool-event")).toHaveCount(9);
    await expectNoHorizontalOverflow(page);
    const draft = page.locator('[data-testid="draft"][data-kind="CLIENT_STATUS_UPDATE"]');
    await draft.getByTestId("draft-body").fill("Edited on a phone.");
    await expect(draft).toHaveAttribute("data-edited", "true");
    // Proposals are listed; this read-only instance says why none can be recorded.
    await expect(page.getByTestId("proposal")).toHaveCount(3);
    await expect(page.getByTestId("proposal-unavailable").first()).toContainText("running read-only");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("mobile-copilot"), fullPage: true });

    await page.goto("/actions");
    await expect(page.getByTestId("actions-page")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("risk explanation, recovery shortfalls and vendor views work on a phone", async ({ page }) => {
    await page.goto("/projects/QP-2604");
    const explainer = page.getByTestId("project-detail").getByTestId("risk-explainer").first();
    await explainer.getByTestId("risk-explainer-toggle").tap();
    const panel = explainer.getByTestId("risk-explanation");
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("risk-explanation-cells")).toContainText("55+ (Age band)");
    const box = await panel.boundingBox();
    const width = page.viewportSize()!.width;
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("final-mobile-risk-explanation") });

    await page.goto("/projects/QP-2604/recovery");
    await expect(page.getByTestId("candidate-shortfall-BASELINE-gap-A55P")).toHaveText("55+ (Age band): 49 short");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("final-mobile-recovery"), fullPage: true });

    await page.goto("/projects/QP-2604/vendors");
    await expect(page.getByTestId("vendor-table")).toContainText("72.6% of allocation");
    await expectNoHorizontalOverflow(page);
  });
});
