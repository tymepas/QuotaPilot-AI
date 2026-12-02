import { expect, test } from "@playwright/test";
import { backend, fillRegistration, RUN, screenshotPath, signIn, SNAPSHOT_CSV, storeState } from "./helpers";

// Saved changes through the real stack: browser -> Server Action (session, CSRF, signed
// grant) -> generated Graft client -> Gateway -> backend. Runs ONLY in the "writes" phase,
// which scripts/run-tests.mjs starts only when the Gateway's network isolation is verified.
// The tests run in order, in one worker, on the isolated test store.

test.describe.configure({ mode: "serial" });

test.describe("Saving changes", () => {
  test("this instance accepts changes and is the isolated test store", async ({ page }) => {
    expect(RUN.phase).toBe("writes");
    const health = await backend<{ writes: { enabled: boolean }; dataset: { datasetId: string; storeKind: string } }>("getServiceHealth");
    expect(health.writes.enabled).toBe(true);
    expect(health.dataset).toMatchObject({ datasetId: RUN.datasetId, storeKind: "TEST_STORE" });
    await page.goto("/");
    await expect(page.getByTestId("changes-status")).toHaveAttribute("data-enabled", "true");
    await expect(page.getByTestId("changes-status")).toHaveText("Changes enabled");
  });

  test("registering a project: preview, confirm, and it appears in the Command Centre", async ({ page }) => {
    const before = await storeState();
    await signIn(page, "/projects/new");
    await fillRegistration(page);
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    // A preview saves nothing.
    expect(await storeState()).toEqual(before);

    await expect(page.getByTestId("changes-disabled")).toHaveCount(0);
    await page.getByTestId("confirm-button").click();
    const saved = page.getByTestId("saved-panel");
    await expect(saved).toBeVisible();
    await expect(saved.getByTestId("saved-counts")).toHaveText("1 new");
    await expect(saved.getByTestId("saved-by")).toHaveText(RUN.operatorId);
    await expect(saved).toHaveAttribute("data-event-id", /\S+/);
    await page.screenshot({ path: screenshotPath("desktop-registration-saved"), fullPage: true });

    const after = await storeState();
    expect(after.projectCount).toBe(before.projectCount + 1);
    expect(after.auditEventCount).toBe(before.auditEventCount + 1);

    await saved.getByTestId("saved-link-QP-2701").click();
    await expect(page.getByTestId("project-detail")).toHaveAttribute("data-project-id", "QP-2701");
    await expect(page.getByRole("heading", { level: 1, name: "Pet Food Usage Study" })).toBeVisible();
    // No snapshot yet: unknown, never zero.
    await expect(page.getByTestId("detail-net-valid")).toHaveText("—");
    await expect(page.getByTestId("project-detail").getByTestId("risk-badge").first()).toHaveText("Insufficient data");
    await expect(page.getByTestId("audit-trail").getByTestId("audit-actor").first()).toHaveText(RUN.operatorId);

    await page.goto("/");
    await expect(page.getByTestId("project-table").locator("tbody tr")).toHaveCount(9);
    await expect(page.getByTestId("project-row-QP-2701")).toContainText("Pet Food Usage Study");
    await expect(page.getByTestId("kpi-active-projects")).toHaveText("8");
    await page.screenshot({ path: screenshotPath("desktop-command-centre-after-registration"), fullPage: true });
  });

  test("recording a snapshot recalculates the project's figures", async ({ page }) => {
    await signIn(page, "/projects/QP-2601/snapshots/new");
    const form = page.getByTestId("change-form");
    await form.locator('[name="snapshotAt"]').fill("2026-12-03T08:30");
    await form.locator('[name="grossCompletes"]').fill("662");
    await form.locator('[name="rejectedCompletes"]').fill("21");
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("impact-QP-2601").getByTestId("impact-after")).toContainText("641 of 1,000 net valid");
    await page.getByTestId("confirm-button").click();

    const saved = page.getByTestId("saved-panel");
    await expect(saved.getByTestId("saved-counts")).toHaveText("1 new");
    await expect(saved.getByTestId("impact-QP-2601").getByTestId("impact-before")).toContainText("635 of 1,000 net valid");
    await expect(saved.getByTestId("impact-QP-2601").getByTestId("impact-after")).toContainText("641 of 1,000 net valid");

    await saved.getByTestId("saved-link-QP-2601").click();
    await expect(page.getByTestId("detail-net-valid")).toHaveText("641");
    await expect(page.getByTestId("detail-gross")).toHaveText("662");
    await expect(page.getByTestId("detail-rejected")).toHaveText("21");
    // The new row shows the source's observation time and, separately, when it was recorded here.
    const row = page.getByTestId("snapshot-table").locator("tbody tr").last();
    await expect(row.getByTestId("snapshot-observed-at")).toHaveText("3 Dec 2026, 08:30 UTC");
    await expect(row.getByTestId("snapshot-recorded-at")).not.toHaveText("3 Dec 2026, 08:30 UTC");
    await expect(row.getByTestId("snapshot-net-change")).toHaveText("+6");
    await expect(page.getByTestId("audit-trail").locator('[data-operation="recordSnapshot"]')).toHaveCount(1);

    // The same figures as the backend reports directly.
    const perf = await backend<{ observed: { netValidCompletes: number } }>("getProjectPerformance", { projectId: "QP-2601" });
    expect(perf.observed.netValidCompletes).toBe(641);
    await page.screenshot({ path: screenshotPath("desktop-project-after-snapshot"), fullPage: true });
  });

  test("a correction supersedes the earlier snapshot and keeps it in the history", async ({ page }) => {
    await signIn(page, "/projects/QP-2601/snapshots/new");
    const form = page.getByTestId("change-form");
    await form.locator('[name="snapshotAt"]').fill("2026-12-03T08:30");
    await form.locator('[name="correctsSnapshotId"]').selectOption({ index: 1 }); // the latest current snapshot
    await form.locator('[name="grossCompletes"]').fill("663");
    await form.locator('[name="rejectedCompletes"]').fill("21");
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-counts")).toHaveText("1 corrected.");
    await page.getByTestId("confirm-button").click();
    await expect(page.getByTestId("saved-panel").getByTestId("saved-counts")).toHaveText("1 corrected");

    await page.goto("/projects/QP-2601");
    await expect(page.getByTestId("detail-net-valid")).toHaveText("642");
    await expect(page.getByTestId("snapshot-table").locator('tbody tr[data-status="SUPERSEDED"]')).toHaveCount(1);
    await expect(page.getByTestId("snapshot-table").getByTestId("snapshot-correction")).toHaveCount(1);
  });

  test("importing a CSV file saves every row once; importing it again changes nothing", async ({ page }) => {
    const before = await storeState();
    await signIn(page, "/import");
    await page.getByTestId("import-file").setInputFiles({ name: "snapshots.csv", mimeType: "text/csv", buffer: Buffer.from(SNAPSHOT_CSV) });
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-counts")).toHaveText("2 new.");
    await page.getByTestId("confirm-button").click();
    const saved = page.getByTestId("saved-panel");
    await expect(saved.getByTestId("saved-counts")).toHaveText("2 new");
    await expect(saved.getByTestId("impact-QP-2602").getByTestId("impact-after")).toContainText("483 of 800 net valid");
    const after = await storeState();
    expect(after.snapshotCount).toBe(before.snapshotCount + 2);
    expect(after.importCount).toBe(before.importCount + 1);
    await page.screenshot({ path: screenshotPath("desktop-import-saved"), fullPage: true });

    // The same file again.
    await page.goto("/import");
    await page.getByTestId("import-text").fill(SNAPSHOT_CSV);
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("already-imported")).toContainText(`by ${RUN.operatorId}`);
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-changes-nothing", "true");
    await page.getByTestId("confirm-button").click();
    await expect(page.getByTestId("saved-panel")).toHaveAttribute("data-changes-nothing", "true");
    const final = await storeState();
    expect(final.snapshotCount).toBe(after.snapshotCount);
    expect(final.importCount).toBe(after.importCount);
    // The attempt is recorded, as a repeat of that import and not as a second import.
    expect(final.auditEventCount).toBe(after.auditEventCount + 1);

    await page.goto("/projects/QP-2602");
    await expect(page.getByTestId("detail-net-valid")).toHaveText("483");
    await expect(page.getByTestId("snapshot-table").locator('tbody tr[data-source="CSV"]')).toHaveCount(1);
    const imports = page.getByTestId("audit-trail").locator('[data-operation="importCsv"]');
    await expect(imports).toHaveCount(2);
    await expect(imports.first()).toHaveAttribute("data-event-type", "REPLAY");
    await expect(imports.first().getByTestId("audit-replay")).toHaveText("Repeat: nothing changed");
    await expect(imports.last()).toHaveAttribute("data-event-type", "CHANGE");
    await expect(imports.last().getByTestId("audit-replay")).toHaveCount(0);
  });

  test("a soft launch decision and a stage change are recorded under the operator's name", async ({ page }) => {
    await signIn(page, "/projects/QP-2607");
    const review = page.getByTestId("review-form");
    await review.locator('[name="decision"]').selectOption("HOLD");
    await review.locator('[name="reason"]').fill("Incidence is well below plan; waiting for more completes.");
    await page.getByTestId("review-form-submit").click();
    await expect(page.getByTestId("review-form-saved")).toContainText(`by ${RUN.operatorId}`);
    await expect(page.getByTestId("soft-launch-latest")).toHaveAttribute("data-decision", "HOLD");
    await expect(page.getByTestId("soft-launch-latest")).toContainText("waiting for more completes");

    const stage = page.getByTestId("stage-form");
    await stage.locator('[name="fieldworkStage"]').selectOption("FULL_LAUNCH");
    await stage.locator('[name="effectiveAt"]').fill("2026-12-03T08:00");
    await page.getByTestId("stage-form-submit").click();
    await expect(page.getByTestId("stage-form-saved")).toBeVisible();
    await expect(page.getByTestId("stage-history").locator("li")).toHaveCount(2);
    await expect(page.getByTestId("stage-history").locator("li").last()).toContainText(`Full launch from 3 Dec 2026, 08:00 UTC`);
    await expect(page.getByTestId("stage-history").locator("li").last()).toContainText(`by ${RUN.operatorId}`);
    await page.screenshot({ path: screenshotPath("desktop-soft-launch-recorded"), fullPage: true });
  });

  test("a changed security token still stops a save on a write-enabled instance", async ({ page }) => {
    const before = await storeState();
    await signIn(page, "/projects/new");
    await fillRegistration(page, { projectId: "QP-2799" });
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    await page.getByTestId("confirm-button").locator("xpath=ancestor::form").locator('input[name="csrf"]').evaluate((input) => { (input as HTMLInputElement).value = "forged-token"; });
    await page.getByTestId("confirm-button").click();
    await expect(page.getByTestId("flow-error")).toHaveAttribute("data-error-code", "REQUEST_REJECTED");
    await expect(page.getByTestId("saved-panel")).toHaveCount(0);
    expect(await storeState()).toEqual(before);
  });
});
