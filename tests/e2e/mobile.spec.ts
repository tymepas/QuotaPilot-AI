import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, FIXTURE, screenshotPath } from "./helpers";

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
    await expect(menu.getByText("Planned modules")).toBeVisible();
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
});
