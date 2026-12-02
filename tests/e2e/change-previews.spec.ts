import { expect, test } from "@playwright/test";
import { fillRegistration, screenshotPath, signIn, SNAPSHOT_CSV, storeState } from "./helpers";

// Register, record and import workflows up to the point of saving, against a Gateway whose
// changes are OFF (how every instance runs until its network isolation is verified).
// A preview is validated and recalculated by the backend and saves nothing; the confirm
// step says plainly that saving is not available. Saved changes are covered by
// changes.spec.ts, which runs only behind the verified network gate.

test.describe("Change previews on a read-only instance", () => {
  test("the instance says it is read-only", async ({ page }) => {
    await page.goto("/");
    const status = page.getByTestId("changes-status");
    await expect(status).toHaveAttribute("data-enabled", "false");
    await expect(status).toHaveText("Read-only");
  });

  test("registration: a valid form previews the backend's starting position and cannot be saved here", async ({ page }) => {
    const before = await storeState();
    await signIn(page, "/projects/new");
    await fillRegistration(page);
    await page.getByTestId("preview-button").click();

    const preview = page.getByTestId("preview-panel");
    await expect(preview).toHaveAttribute("data-valid", "true");
    await expect(preview).toContainText("Nothing has been saved.");
    await expect(page.getByTestId("preview-counts")).toHaveText("1 new.");
    const impact = page.getByTestId("impact-QP-2701");
    await expect(impact.getByTestId("impact-before")).toHaveText("Not registered yet");
    // No snapshot yet: delivery is unknown ("—"), never zero, and the project is not on track.
    await expect(impact.getByTestId("impact-after").getByTestId("risk-badge")).toHaveText("Insufficient data");
    await expect(impact.getByTestId("impact-after")).toContainText("— of 300 net valid");
    await expect(impact.getByTestId("impact-after")).not.toContainText("0 of 300");

    await expect(page.getByTestId("changes-disabled")).toContainText("Saving is not available.");
    await expect(page.getByTestId("changes-disabled")).toContainText("npm run network:check");
    await expect(page.getByTestId("confirm-button")).toBeDisabled();
    await page.screenshot({ path: screenshotPath("desktop-registration-preview-read-only"), fullPage: true });

    // Editing the form after a preview withdraws the confirm step until it is previewed again.
    await page.getByTestId("change-form").locator('[name="targetSample"]').fill("350");
    await expect(page.getByTestId("preview-stale")).toBeVisible();
    await expect(page.getByTestId("confirm-button")).toHaveCount(0);
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("impact-QP-2701").getByTestId("impact-after")).toContainText("— of 350 net valid");

    expect(await storeState()).toEqual(before);
  });

  test("registration: problems are listed by field and nothing can be confirmed", async ({ page }) => {
    await signIn(page, "/projects/new");
    await fillRegistration(page, { deadlineAt: "2026-11-01T00:00", timezone: "Mars/Olympus_Mons" });
    await page.getByTestId("preview-button").click();

    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "false");
    const problems = page.getByTestId("problem-list");
    await expect(problems.locator('[data-problem-code="INVALID_TIMEZONE"]')).toContainText("timezone");
    await expect(problems.locator("tbody tr").filter({ hasText: "deadlineAt" })).toHaveCount(1);
    await expect(page.getByTestId("confirm-button")).toHaveCount(0);
    await expect(page.getByTestId("impact")).toHaveCount(0);

    // A survey that is already monitored cannot be registered again under the same ID.
    await fillRegistration(page, { projectId: "QP-2601" });
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("problem-list").locator("tbody tr")).toHaveCount(1);
    await expect(page.getByTestId("problem-list").locator("tbody tr")).toContainText("projectId");
  });

  test("registration: quota groups are entered as marginal or interlocked and validated by the backend", async ({ page }) => {
    await signIn(page, "/projects/new");
    await fillRegistration(page);
    await expect(page.getByTestId("quota-editor-empty")).toBeVisible();

    await page.getByTestId("add-quota-group").click();
    await page.getByTestId("group-0-id").fill("region");
    await page.getByTestId("group-0-name").fill("Region");
    await page.getByTestId("group-0-dimensions").fill("Region");
    await page.getByTestId("group-0-cell-0-id").fill("EAST");
    await page.getByTestId("group-0-cell-0-label").fill("East");
    await page.getByTestId("group-0-cell-0-attribute-0").fill("East");
    await page.getByTestId("group-0-cell-0-target").fill("150");
    await page.getByTestId("group-0-cell-1-id").fill("WEST");
    await page.getByTestId("group-0-cell-1-label").fill("West");
    await page.getByTestId("group-0-cell-1-attribute-0").fill("West");
    await page.getByTestId("group-0-cell-1-target").fill("100");
    await page.getByTestId("preview-button").click();

    // An exhaustive, non-overlapping group must add up to the project target: 150 + 100 is not 300.
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "false");
    await expect(page.getByTestId("problem-list")).toContainText("quotaGroups");

    await page.getByTestId("group-0-cell-1-target").fill("150");
    await expect(page.getByTestId("preview-stale")).toBeVisible();

    // A second, interlocked group over two dimensions. Adding a row is an edit too.
    await page.getByTestId("add-quota-group").click();
    await page.getByTestId("group-1-id").fill("gender-age");
    await page.getByTestId("group-1-name").fill("Gender by age");
    await page.getByTestId("group-1-kind").selectOption("INTERLOCKED");
    await page.getByTestId("group-1-dimensions").fill("Gender, Age");
    const cells = [["F_YOUNG", "Women 18-44", "Female", "18-44", "80"], ["F_OLDER", "Women 45+", "Female", "45+", "70"], ["M_YOUNG", "Men 18-44", "Male", "18-44", "80"], ["M_OLDER", "Men 45+", "Male", "45+", "70"]];
    await page.getByTestId("group-1-add-cell").click();
    await page.getByTestId("group-1-add-cell").click();
    for (const [index, [id, label, gender, age, target]] of cells.entries()) {
      await page.getByTestId(`group-1-cell-${index}-id`).fill(id);
      await page.getByTestId(`group-1-cell-${index}-label`).fill(label);
      await page.getByTestId(`group-1-cell-${index}-attribute-0`).fill(gender);
      await page.getByTestId(`group-1-cell-${index}-attribute-1`).fill(age);
      await page.getByTestId(`group-1-cell-${index}-target`).fill(target);
    }
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    await expect(page.getByTestId("confirm-button")).toBeDisabled();
    await page.screenshot({ path: screenshotPath("desktop-registration-quota-groups"), fullPage: true });
  });

  test("snapshot: the preview shows the figures recalculated by the backend, and the project is unchanged", async ({ page }) => {
    const before = await storeState();
    await signIn(page, "/projects/QP-2601");
    await page.getByTestId("record-snapshot-link").click();
    await expect(page).toHaveURL(/\/projects\/QP-2601\/snapshots\/new$/);
    await expect(page.getByTestId("snapshot-entry")).toHaveAttribute("data-project-id", "QP-2601");
    await expect(page.getByTestId("snapshot-entry")).toContainText("Every count is cumulative since fieldwork started");

    const form = page.getByTestId("change-form");
    await form.locator('[name="snapshotAt"]').fill("2026-12-03T08:30");
    await form.locator('[name="grossCompletes"]').fill("662");
    await form.locator('[name="rejectedCompletes"]').fill("21");
    await form.locator('[name="starts"]').fill("2060");
    await page.getByTestId("preview-button").click();

    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    const impact = page.getByTestId("impact-QP-2601");
    await expect(impact.getByTestId("impact-before")).toContainText("635 of 1,000 net valid");
    await expect(impact.getByTestId("impact-after")).toContainText("641 of 1,000 net valid"); // 662 gross - 21 confirmed rejections
    await expect(impact.getByTestId("impact-after")).toContainText("Latest snapshot 3 Dec 2026, 08:30 UTC");
    await expect(page.getByTestId("confirm-button")).toBeDisabled();
    await expect(page.getByTestId("changes-disabled")).toBeVisible();
    await page.screenshot({ path: screenshotPath("desktop-snapshot-preview-read-only"), fullPage: true });

    // Impossible counts and a time that has not happened yet are refused, field by field.
    await form.locator('[name="rejectedCompletes"]').fill("700");
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "false");
    await expect(page.getByTestId("problem-list").locator('[data-problem-code="EXCEEDS_GROSS"]')).toContainText("rejectedCompletes");
    await form.locator('[name="rejectedCompletes"]').fill("21");
    await form.locator('[name="snapshotAt"]').fill("2026-12-04T12:00");
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("problem-list").locator('[data-problem-code="IN_THE_FUTURE"]')).toContainText("fixed reference clock");

    await page.goto("/projects/QP-2601");
    await expect(page.getByTestId("detail-net-valid")).toHaveText("635");
    expect(await storeState()).toEqual(before);
  });

  test("snapshot: quota cells and vendors of the project are offered, and an empty box is not sent as zero", async ({ page }) => {
    await signIn(page, "/projects/QP-2604/snapshots/new");
    await expect(page.getByTestId("snapshot-quota-section")).toContainText("never added together");
    await expect(page.getByTestId("snapshot-quota-section").locator('input[name^="quota:"]').first()).toHaveAttribute("placeholder", "Not reported");
    await expect(page.getByTestId("snapshot-vendor-section").locator('input[name^="vendor:"]').first()).toBeVisible();

    const form = page.getByTestId("change-form");
    await form.locator('[name="snapshotAt"]').fill("2026-12-03T08:00");
    await form.locator('[name="grossCompletes"]').fill("880");
    await form.locator('[name="rejectedCompletes"]').fill("18");
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    // Only the project snapshot would be created: no quota or vendor observation was invented from the empty boxes.
    await expect(page.getByTestId("preview-counts")).toHaveText("1 new.");
  });

  test("CSV import: templates, row-level validation and a preview of a clean file", async ({ page }) => {
    const before = await storeState();
    await signIn(page, "/import");
    await expect(page.getByTestId("import-page")).toContainText("A file is saved completely or not at all.");

    // One template per kind of observation, each downloadable, with its columns listed.
    await expect(page.getByTestId("import-kind").locator("option")).toHaveCount(5);
    await expect(page.getByTestId("template-columns")).toContainText("gross_completes");
    const download = page.getByTestId("template-download");
    await expect(download).toHaveAttribute("download", /\.csv$/);
    expect(decodeURIComponent((await download.getAttribute("href")) ?? "")).toContain("project_id,snapshot_at,");
    await page.getByTestId("import-kind").selectOption("quota-observations");
    await expect(page.getByTestId("template-columns")).toContainText("quota_cell_id");
    await page.getByTestId("import-kind").selectOption("project-snapshots");

    // A file with bad rows: every problem is listed with its row number, and nothing can be confirmed.
    await page.getByTestId("import-text").fill(`${SNAPSHOT_CSV}QP-9999,yesterday,-4,\n`);
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "false");
    await expect(page.getByTestId("preview-panel")).toContainText("3 data rows read.");
    const rows = page.getByTestId("problem-list").locator("tbody tr");
    expect(await rows.count()).toBeGreaterThan(0);
    for (const cell of await rows.locator("td:first-child").allTextContents()) expect(cell).toBe("4"); // the header is row 1
    await expect(page.getByTestId("confirm-button")).toHaveCount(0);
    await page.screenshot({ path: screenshotPath("desktop-import-invalid"), fullPage: true });

    // The clean file, loaded from disk.
    await page.getByTestId("import-file").setInputFiles({ name: "snapshots.csv", mimeType: "text/csv", buffer: Buffer.from(SNAPSHOT_CSV) });
    await expect(page.getByTestId("import-file-note")).toContainText('Loaded "snapshots.csv"');
    await expect(page.getByTestId("preview-stale")).toBeVisible();
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "true");
    await expect(page.getByTestId("preview-panel")).toContainText("2 data rows read.");
    await expect(page.getByTestId("preview-counts")).toHaveText("2 new.");
    await expect(page.getByTestId("impact-QP-2602").getByTestId("impact-after")).toContainText("483 of 800 net valid");
    await expect(page.getByTestId("impact-QP-2604").getByTestId("impact-after")).toContainText("862 of");
    await expect(page.getByTestId("confirm-button")).toBeDisabled();
    await page.screenshot({ path: screenshotPath("desktop-import-preview-read-only"), fullPage: true });

    // A file that matches no template is refused; columns are never guessed.
    await page.getByTestId("import-text").fill("id,when,completes\nQP-2602,today,500\n");
    await page.getByTestId("preview-button").click();
    await expect(page.getByTestId("preview-panel")).toHaveAttribute("data-valid", "false");

    expect(await storeState()).toEqual(before);
  });

  test("soft launch decision and stage change: offered to a signed-in operator, not saveable on a read-only instance", async ({ page }) => {
    await page.goto("/projects/QP-2607");
    await expect(page.getByTestId("soft-launch-panel")).toBeVisible();
    await expect(page.getByTestId("soft-launch-no-review")).toBeVisible();
    await expect(page.getByTestId("review-form")).toHaveCount(0);
    await expect(page.getByTestId("sign-in-to-record").first()).toBeVisible();

    await signIn(page, "/projects/QP-2607");
    await expect(page.getByTestId("review-form")).toContainText("It does not launch, pause or change the survey anywhere.");
    await expect(page.getByTestId("review-form-submit")).toBeDisabled();
    await expect(page.getByTestId("review-form").getByTestId("changes-disabled")).toBeVisible();
    await expect(page.getByTestId("stage-panel")).toContainText("Recording it here does not make it happen.");
    await expect(page.getByTestId("stage-form-submit")).toBeDisabled();
  });
});
