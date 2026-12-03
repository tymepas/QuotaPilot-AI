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

  test("the recorded recovery actions, their status, history and audit events are still there", async ({ page }) => {
    const list = await backend<{ totalRecorded: number; countsByStatus: Record<string, number> }>("listRecoveryActions", { filtersJson: "{}" });
    expect(list).toMatchObject({ totalRecorded: 3, countsByStatus: { OPEN: 2, IN_PROGRESS: 1, COMPLETED: 0, CANCELLED: 0 } });

    await page.goto("/actions");
    const ids = await page.getByTestId("action-row").evaluateAll((rows) => rows.map((row) => `${(row as HTMLElement).dataset.actionId}:${(row as HTMLElement).dataset.status}`));
    expect(ids).toEqual(["RA-0003:OPEN", "RA-0002:OPEN", "RA-0001:IN_PROGRESS"]);
    await expect(page.getByTestId("actions-in-progress")).toHaveText("1");

    await page.goto("/actions/RA-0001");
    await expect(page.getByTestId("action-detail")).toHaveAttribute("data-status", "IN_PROGRESS");
    await expect(page.getByTestId("action-approved-by")).toHaveText(RUN.operatorId);
    await expect(page.getByTestId("action-history-entry")).toHaveCount(2);
    await expect(page.getByTestId("action-history-entry").nth(1)).toContainText("Request sent to the account lead for the client; awaiting a reply.");
    const operations = await page.getByTestId("action-audit-event").evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.operation));
    expect(operations).toEqual(["recordRecoveryAction", "updateRecoveryActionStatus"]);
    // Still an internal record: the external decisions are pending and the deadline is the registered one.
    await expect(page.getByTestId("external-decision")).toHaveCount(2);
    await expect(page.getByTestId("action-project-deadline")).toHaveText("5 Dec 2026, 17:00 UTC");
    await page.screenshot({ path: screenshotPath("phase3-action-after-restart"), fullPage: true });
  });
});
