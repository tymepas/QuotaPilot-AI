import { expect, test } from "@playwright/test";
import { backend, RUN, screenshotPath } from "./helpers";

// Runs in the "persistence" phase: scripts/run-tests.mjs has stopped the Gateway after
// changes.spec.ts and started a new process on the same test store, without a reset.
// A new web server was started too. Everything that was saved must still be shown.

test.describe("After a Gateway restart", () => {
  test("the registered project and the recalculated figures are still there", async ({ page }) => {
    expect(RUN.phase).toBe("persistence");
    const health = await backend<{ dataset: { datasetId: string; projectCount: number } }>("getServiceHealth");
    expect(health.dataset).toMatchObject({ datasetId: RUN.datasetId, projectCount: 9 });

    await page.goto("/");
    await expect(page.getByTestId("project-table").locator("tbody tr")).toHaveCount(9);
    await expect(page.getByTestId("project-row-QP-2701")).toContainText("Pet Food Usage Study");

    await page.goto("/projects/QP-2601");
    await expect(page.getByTestId("detail-net-valid")).toHaveText("642");
    await expect(page.getByTestId("snapshot-table").locator('tbody tr[data-status="SUPERSEDED"]')).toHaveCount(1);

    await page.goto("/projects/QP-2602");
    await expect(page.getByTestId("detail-net-valid")).toHaveText("483");
  });

  test("the recorded decision, stage and change history are still there", async ({ page }) => {
    await page.goto("/projects/QP-2607");
    await expect(page.getByTestId("stage-history").locator("li")).toHaveCount(2);
    await expect(page.getByTestId("audit-trail").locator('[data-operation="recordSoftLaunchReview"]')).toHaveCount(1);
    await expect(page.getByTestId("audit-trail").locator('[data-operation="updateFieldworkStage"]')).toHaveCount(1);
    for (const actor of await page.getByTestId("audit-trail").getByTestId("audit-actor").allTextContents()) expect(actor).toBe(RUN.operatorId);
    await page.screenshot({ path: screenshotPath("desktop-after-restart"), fullPage: true });
  });
});
