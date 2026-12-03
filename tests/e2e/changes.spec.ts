import { expect, test, type Page } from "@playwright/test";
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

// ---------------------------------------------------------------------------------------
// A confirmation saves exactly what was previewed.
//
// The confirm request comes back from the browser, so its hidden fields are under the
// browser's control. The web server signs them only when they carry the token it issued for
// a valid preview of exactly that payload, in this operator session, against the store as it
// still is. Each test below changes what the browser sends and proves, on this write-enabled
// instance, that nothing is saved. (Expiry cannot be waited for in a browser test; it is
// covered with an explicit clock in tests/unit/web-preview-binding.test.ts.)

interface SnapshotRow { snapshotId: string; snapshotAt: string; status: string; grossCompletes: number; rejectedCompletes: number }

/** The latest current snapshot of a project, straight from the backend. */
async function latestSnapshot(projectId: string): Promise<SnapshotRow> {
  const history = await backend<{ snapshots: SnapshotRow[] }>("getProjectSnapshots", { projectId });
  return history.snapshots.filter((s) => s.status === "ACTIVE").at(-1)!;
}

/** A valid next observation for a project: five minutes after its latest one, one more gross complete. */
async function nextObservation(projectId: string): Promise<{ at: string; gross: number; rejected: number; latest: SnapshotRow }> {
  const latest = await latestSnapshot(projectId);
  const at = new Date(Date.parse(latest.snapshotAt) + 5 * 60_000).toISOString().slice(0, 16);
  return { at, gross: latest.grossCompletes + 1, rejected: latest.rejectedCompletes, latest };
}

/** Fills the snapshot form of a project with its next valid observation and previews it. */
async function previewNextSnapshot(page: Page, projectId: string): Promise<{ at: string; gross: number; rejected: number; latest: SnapshotRow }> {
  const next = await nextObservation(projectId);
  await page.goto(`/projects/${projectId}/snapshots/new`);
  const form = page.getByTestId("change-form");
  await form.locator('[name="snapshotAt"]').fill(next.at);
  await form.locator('[name="grossCompletes"]').fill(String(next.gross));
  await form.locator('[name="rejectedCompletes"]').fill(String(next.rejected));
  await page.getByTestId("preview-button").click();
  await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
  await expect(page.getByTestId("confirm-button")).toBeEnabled();
  return next;
}

const confirmField = (page: Page, name: string) => page.getByTestId("confirm-button").locator("xpath=ancestor::form").locator(`input[name="${name}"]`);
const readField = (page: Page, name: string) => confirmField(page, name).inputValue();
async function writeField(page: Page, name: string, value: string): Promise<void> {
  await confirmField(page, name).evaluate((input, next) => { (input as HTMLInputElement).value = next; }, value);
}

/** Submits the confirm form as it now stands and expects the server to refuse it with `code`, saving nothing. */
async function expectRefused(page: Page, code: string, before: Awaited<ReturnType<typeof storeState>>): Promise<void> {
  await page.getByTestId("confirm-button").click();
  await expect(page.getByTestId("flow-error")).toHaveAttribute("data-error-code", code);
  await expect(page.getByTestId("confirm-button")).toBeEnabled();
  await expect(page.getByTestId("saved-panel")).toHaveCount(0);
  expect(await storeState(), `store after a confirmation refused with ${code}`).toEqual(before);
}

test.describe("A confirmation is bound to its preview", () => {
  test("a snapshot: a valid preview confirms once; changed, missing and invented confirmations save nothing", async ({ page }) => {
    await signIn(page, "/");
    const next = await previewNextSnapshot(page, "QP-2605");
    const before = await storeState();
    const token = await readField(page, "previewToken");
    const payload = await readField(page, "arg0");

    // The token is the server's: three parts, and nothing of the payload or the session in it.
    expect(token.split(".")).toHaveLength(3);
    expect(token.startsWith("p1.")).toBe(true);
    const decoded = Buffer.from(token.split(".")[1], "base64url").toString("utf8");
    expect(decoded).not.toContain("grossCompletes");
    expect(decoded).not.toContain("QP-2605");
    expect(JSON.parse(payload)).toMatchObject({ projectId: "QP-2605", grossCompletes: String(next.gross) });

    // 1. The hidden payload is changed after the preview: a different figure.
    await writeField(page, "arg0", JSON.stringify({ ...JSON.parse(payload), grossCompletes: String(next.gross + 500) }));
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    // 2. A different project in the hidden payload.
    await writeField(page, "previewToken", token);
    await writeField(page, "arg0", JSON.stringify({ ...JSON.parse(payload), projectId: "QP-2603" }));
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    // 3. The same data with one character added.
    await writeField(page, "previewToken", token);
    await writeField(page, "arg0", `${payload} `);
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    // 4. A confirmation with no preview token at all.
    await writeField(page, "arg0", payload);
    await writeField(page, "previewToken", "");
    await expectRefused(page, "PREVIEW_REQUIRED", before);

    // 5. An invented token, and the real one with its last character changed.
    await writeField(page, "arg0", payload);
    await writeField(page, "previewToken", "approved");
    await expectRefused(page, "PREVIEW_INVALID", before);
    await writeField(page, "arg0", payload);
    await writeField(page, "previewToken", `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`);
    await expectRefused(page, "PREVIEW_INVALID", before);

    // None of the attempts reached the backend: the project's figures are untouched.
    expect((await latestSnapshot("QP-2605")).snapshotId).toBe(next.latest.snapshotId);

    // 6. Exactly what was previewed, with the token that was issued for it, is saved.
    await writeField(page, "arg0", payload);
    await writeField(page, "previewToken", token);
    await page.getByTestId("confirm-button").click();
    await expect(page.getByTestId("saved-panel").getByTestId("saved-counts")).toHaveText("1 new");
    const after = await storeState();
    expect(after).toMatchObject({ revision: before.revision + 1, snapshotCount: before.snapshotCount + 1, auditEventCount: before.auditEventCount + 1 });
    expect(await latestSnapshot("QP-2605")).toMatchObject({ grossCompletes: next.gross, rejectedCompletes: next.rejected });

    // 7. Replay: the same token and payload are sent again from a later preview. Nothing more is saved.
    await previewNextSnapshot(page, "QP-2605");
    await writeField(page, "previewToken", token);
    await writeField(page, "arg0", payload);
    await expectRefused(page, "PREVIEW_USED", after);
  });

  test("a correction: changing the corrected figure or dropping the correction after the preview saves nothing", async ({ page }) => {
    await signIn(page, "/projects/QP-2605/snapshots/new");
    const latest = await latestSnapshot("QP-2605");
    const form = page.getByTestId("change-form");
    await form.locator('[name="snapshotAt"]').fill(latest.snapshotAt.slice(0, 16));
    await form.locator('[name="correctsSnapshotId"]').selectOption(latest.snapshotId);
    await form.locator('[name="grossCompletes"]').fill(String(latest.grossCompletes + 1));
    await form.locator('[name="rejectedCompletes"]').fill(String(latest.rejectedCompletes));
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-counts")).toHaveText("1 corrected.");
    const before = await storeState();
    const token = await readField(page, "previewToken");
    const payload = JSON.parse(await readField(page, "arg0")) as Record<string, unknown>;
    expect(payload.correctsSnapshotId).toBe(latest.snapshotId);

    await writeField(page, "arg0", JSON.stringify({ ...payload, grossCompletes: String(latest.grossCompletes + 40) }));
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    // The correction turned into an ordinary snapshot at another time.
    await writeField(page, "previewToken", token);
    await writeField(page, "arg0", JSON.stringify({ ...payload, correctsSnapshotId: "", snapshotAt: new Date(Date.parse(latest.snapshotAt) + 60_000).toISOString() }));
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    // The stored observation was neither corrected nor superseded.
    expect(await latestSnapshot("QP-2605")).toMatchObject({ snapshotId: latest.snapshotId, grossCompletes: latest.grossCompletes, status: "ACTIVE" });
  });

  test("a registration: another project in the hidden payload is not registered", async ({ page }) => {
    await signIn(page, "/projects/new");
    await fillRegistration(page, { projectId: "QP-2899", projectName: "Previewed Study" });
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    const before = await storeState();
    const token = await readField(page, "previewToken");
    const payload = JSON.parse(await readField(page, "arg0")) as Record<string, unknown>;

    await writeField(page, "arg0", JSON.stringify({ ...payload, projectId: "QP-2898", projectName: "Never Previewed Study", targetSample: "90000" }));
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    // A snapshot's token cannot confirm a registration, and a registration's token cannot confirm anything else.
    await writeField(page, "previewToken", token);
    await writeField(page, "arg0", JSON.stringify({ ...payload, targetSample: "301" }));
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    const listed = (await backend<{ projects: Array<{ projectId: string }> }>("listProjects")).projects.map((p) => p.projectId);
    expect(listed).not.toContain("QP-2898");
    expect(listed).not.toContain("QP-2899");
  });

  test("a CSV import: another file or another template in the hidden fields is not imported", async ({ page }) => {
    const next = await nextObservation("QP-2603");
    const csv = `project_id,snapshot_at,gross_completes,rejected_completes\nQP-2603,${next.at}:00Z,${next.gross},${next.rejected}\n`;
    await signIn(page, "/import");
    await page.getByTestId("import-text").fill(csv);
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-counts")).toHaveText("1 new.");
    const before = await storeState();
    const token = await readField(page, "previewToken");
    const kind = await readField(page, "arg0");
    const file = await readField(page, "arg1");
    expect(kind).toBe("project-snapshots");

    // A different figure in the file.
    await writeField(page, "arg1", file.replace(`,${next.gross},`, `,${next.gross + 700},`));
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    // An extra row that was never previewed.
    await writeField(page, "previewToken", token);
    await writeField(page, "arg1", `${file}QP-2605,${next.at}:00Z,9999,1\n`);
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    // The same file under another template.
    await writeField(page, "previewToken", token);
    await writeField(page, "arg1", file);
    await writeField(page, "arg0", "vendor-observations");
    await expectRefused(page, "PREVIEW_MISMATCH", before);

    expect((await storeState()).importCount).toBe(before.importCount);
    expect((await latestSnapshot("QP-2603")).snapshotId).toBe(next.latest.snapshotId);
  });

  test("another session: a preview made before signing out cannot be confirmed after signing in again", async ({ page }) => {
    await signIn(page, "/");
    await previewNextSnapshot(page, "QP-2603");
    const earlierToken = await readField(page, "previewToken");
    const earlierPayload = await readField(page, "arg0");

    await page.getByTestId("sign-out").click();
    await expect(page.getByTestId("operator-status")).toHaveAttribute("data-signed-in", "false");
    await signIn(page, "/");

    // The same change previewed again in the new session gets a token of its own.
    await previewNextSnapshot(page, "QP-2603");
    const before = await storeState();
    expect(await readField(page, "arg0")).toBe(earlierPayload);
    expect(await readField(page, "previewToken")).not.toBe(earlierToken);

    await writeField(page, "previewToken", earlierToken);
    await expectRefused(page, "PREVIEW_OTHER_SESSION", before);
  });

  test("changed data: a preview made before another change was saved must be previewed again", async ({ page, context }) => {
    await signIn(page, "/");
    const previewed = await previewNextSnapshot(page, "QP-2603");
    const start = await storeState();

    // Meanwhile, in another tab of the same session, a change to another project is saved.
    const other = await context.newPage();
    await previewNextSnapshot(other, "QP-2605");
    await other.getByTestId("confirm-button").click();
    await expect(other.getByTestId("saved-panel").getByTestId("saved-counts")).toHaveText("1 new");
    await other.close();
    const afterOther = await storeState();
    expect(afterOther.revision).toBe(start.revision + 1);

    // The first preview was calculated against data that has since changed. It is not saved.
    await expectRefused(page, "PREVIEW_STALE", afterOther);
    expect((await latestSnapshot("QP-2603")).snapshotId).toBe(previewed.latest.snapshotId);

    // Previewing again, against the current data, makes it confirmable.
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    await expect(page.getByTestId("flow-error")).toHaveCount(0);
    await page.getByTestId("confirm-button").click();
    await expect(page.getByTestId("saved-panel").getByTestId("saved-counts")).toHaveText("1 new");
    expect(await storeState()).toMatchObject({ revision: afterOther.revision + 1, snapshotCount: afterOther.snapshotCount + 1 });
    expect(await latestSnapshot("QP-2603")).toMatchObject({ grossCompletes: previewed.gross });
    await page.screenshot({ path: screenshotPath("desktop-confirmation-after-fresh-preview"), fullPage: true });
  });
});
