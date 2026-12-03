import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { issueApprovalToken } from "../../web/lib/server/approvals";
import { hiddenValue, investigate, investigationId, proposalOf, setHidden } from "./copilot-helpers";
import { backend, expectNoHorizontalOverflow, RUN, screenshotPath, signIn, storeState } from "./helpers";

// From investigation to a human-approved internal action, in the browser, on the isolated
// test instance with changes ENABLED. Runs first in the writes phase, in order, on the
// freshly reset test store, so its figures are the seed's.
//
// The copilot proposes. Only the signed-in operator reviews, confirms or rejects. What is
// recorded is an internal follow-up: these tests check that nothing else changes.

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
test.describe.configure({ mode: "serial" });

const QUESTION = { projectId: "QP-2602", guide: "recovery-no-extension" };

/** Runs the investigation, signs in, and returns to it: the investigation is kept by the server. */
async function investigateAsOperator(page: Page): Promise<string> {
  await investigate(page, QUESTION);
  const id = investigationId(page);
  await signIn(page, `/copilot?inv=${id}`);
  await expect(page.getByTestId("investigation")).toHaveAttribute("data-investigation-id", id);
  return id;
}

async function review(page: Page, actionType: string) {
  const card = proposalOf(page, actionType);
  await card.getByTestId("proposal-review").click();
  const panel = card.getByTestId("action-review");
  await expect(panel).toBeVisible();
  return { card, panel };
}

test.describe("Human-approved internal recovery actions", () => {
  test("the investigation survives sign-in, and only then can a proposal be reviewed", async ({ page }) => {
    expect(RUN.phase).toBe("writes");
    await investigate(page, QUESTION);
    await expect(page.getByTestId("proposal")).toHaveCount(3);
    await expect(page.getByTestId("proposal-review")).toHaveCount(0);
    const id = investigationId(page);
    await proposalOf(page, "REQUEST_DEADLINE_EXTENSION").getByTestId("proposal-sign-in").getByRole("link").click();
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await signIn(page, `/copilot?inv=${id}`);
    await expect(page.getByTestId("investigation")).toHaveAttribute("data-investigation-id", id);
    await expect(page.getByTestId("proposal-review")).toHaveCount(3);
  });

  test("rejecting a reviewed proposal records nothing", async ({ page }) => {
    const before = await storeState();
    await investigateAsOperator(page);
    const { card, panel } = await review(page, "REQUEST_DEADLINE_EXTENSION");
    // The operator sees exactly what would be recorded, as the backend validated it.
    await expect(panel.getByTestId("review-type")).toHaveText("Request deadline extension");
    await expect(panel.getByTestId("review-project")).toHaveText("EV Purchase Intent Study · QP-2602");
    await expect(panel.getByTestId("review-parameter-extensionHours")).toHaveText("72");
    await expect(panel.getByTestId("review-deadline")).toHaveText("5 Dec 2026, 17:00 UTC");
    await expect(panel.getByTestId("review-revision")).toHaveText(`Store revision ${before.revision}; scenario simulated again: FEASIBLE_IF_APPROVED`);
    await expect(panel.getByTestId("review-notice")).toContainText("Internal follow-up record only");
    await expect(panel.getByTestId("review-external")).toContainText("client · pending");
    await expect(panel.getByTestId("review-external")).toContainText("Recording this task does not extend the deadline");
    await expect(panel.getByTestId("review-conditions")).toContainText("Client approval of the hypothetical deadline extension");
    await expect(panel.getByTestId("review-evidence").locator("li")).not.toHaveCount(0);
    await expect(panel).toContainText("It is not a client, vendor or commercial approval.");
    // Reviewing saved nothing.
    expect(await storeState()).toEqual(before);
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshotPath("phase3-action-review") });

    await panel.getByTestId("action-reject").click();
    await expect(card).toHaveAttribute("data-state", "rejected");
    await expect(card.getByTestId("action-rejected")).toHaveText("Proposal rejected. Nothing was recorded and no data was changed.");
    await expect(card.getByTestId("action-review")).toHaveCount(0);
    expect(await storeState()).toEqual(before);
    await page.goto("/actions");
    await expect(page.getByTestId("actions-page")).toHaveAttribute("data-total", "0");
    await expect(page.getByTestId("empty-state")).toContainText("No action has been recorded");
  });

  test("confirming records the internal action, attributed, with its audit event, and changes no fieldwork data", async ({ page }) => {
    const before = await storeState();
    const projectBefore = (await backend<Json>("getProjectDetails", { projectId: "QP-2602" })).project;
    const recoveryBefore = await backend<Json>("getRecoveryOptions", { projectId: "QP-2602" });
    await investigateAsOperator(page);
    const { card, panel } = await review(page, "REQUEST_DEADLINE_EXTENSION");
    await panel.getByTestId("action-confirm").click();

    const saved = card.getByTestId("action-saved");
    await expect(saved).toBeVisible();
    await expect(saved).toHaveAttribute("data-action-id", "RA-0001");
    await expect(saved).toContainText("Internal action RA-0001 recorded");
    await expect(saved.getByTestId("saved-by")).toHaveText(RUN.operatorId);
    await expect(saved.getByTestId("saved-revision")).toHaveText(String(before.revision + 1));
    await expect(saved).toContainText("Nothing is sent, no sample is deployed");
    await expect(card).toHaveAttribute("data-state", "saved");
    // One revision and one audit event; no project, snapshot or import was added.
    expect(await storeState()).toEqual({ ...before, revision: before.revision + 1, auditEventCount: before.auditEventCount + 1 });
    // The deadline did not move, no commitment appeared, and the recovery picture is what it was.
    expect((await backend<Json>("getProjectDetails", { projectId: "QP-2602" })).project).toEqual(projectBefore);
    const recoveryAfter = await backend<Json>("getRecoveryOptions", { projectId: "QP-2602" });
    expect(recoveryAfter.commitments).toEqual(recoveryBefore.commitments);
    expect(recoveryAfter.candidates.map((c: Json) => c.result.outcome.status)).toEqual(recoveryBefore.candidates.map((c: Json) => c.result.outcome.status));

    // The recorded action, with its evidence, approval and history.
    await saved.getByTestId("saved-action-link").click();
    const detail = page.getByTestId("action-detail");
    await expect(detail).toHaveAttribute("data-action-id", "RA-0001");
    await expect(detail).toHaveAttribute("data-status", "OPEN");
    await expect(page.getByRole("heading", { level: 1, name: "Request deadline extension" })).toBeVisible();
    await expect(page.getByTestId("action-internal-notice")).toContainText("Internal follow-up record only");
    await expect(page.getByTestId("action-parameter-extensionHours")).toHaveText("72");
    await expect(page.getByTestId("action-approved-by")).toHaveText(RUN.operatorId);
    await expect(page.getByTestId("action-approved-revision")).toHaveText(String(before.revision));
    await expect(page.getByTestId("action-project-deadline")).toHaveText("5 Dec 2026, 17:00 UTC");
    await expect(page.getByTestId("action-scenario").getByTestId("outcome-badge")).toHaveAttribute("data-outcome", "FEASIBLE_IF_APPROVED");
    await expect(page.getByTestId("action-scenario-shortfall")).toHaveText("0");
    await expect(page.getByTestId("action-evidence-row")).not.toHaveCount(0);
    // The client's and the commercial approval are still pending: recording is not approval.
    await expect(page.locator('[data-testid="external-decision"][data-kind="CLIENT"]')).toContainText("Pending · client");
    await expect(page.locator('[data-testid="external-decision"][data-kind="COMMERCIAL"]')).toContainText("Pending · commercial");
    await expect(page.getByTestId("action-history-entry")).toHaveCount(1);
    await expect(page.getByTestId("action-history-entry")).toContainText(`by ${RUN.operatorId}`);
    await expect(page.getByTestId("action-audit-event")).toHaveCount(1);
    await expect(page.getByTestId("action-audit-event")).toHaveAttribute("data-operation", "recordRecoveryAction");
    await expect(page.getByTestId("action-audit-event")).toHaveAttribute("data-seq", String(before.auditEventCount + 1));
    await expect(page.getByTestId("action-audit-event")).toContainText("Internal recovery action recorded");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: screenshotPath("phase3-action-recorded"), fullPage: true });

    // The project's own history shows the same event, and nothing else about the project changed.
    await page.goto("/projects/QP-2602");
    await expect(page.getByTestId("project-detail")).toContainText("Internal recovery action recorded");
  });

  test("the tracking view lists, filters and updates the internal status with a history", async ({ page }) => {
    await signIn(page, "/actions");
    await expect(page.getByTestId("actions-page")).toHaveAttribute("data-total", "1");
    await expect(page.getByTestId("actions-open")).toHaveText("1");
    await expect(page.getByTestId("actions-pending-decisions")).toHaveText("2");
    const row = page.locator('[data-testid="action-row"][data-action-id="RA-0001"]');
    await expect(row).toHaveAttribute("data-status", "OPEN");
    await expect(row.getByTestId("action-type")).toHaveText("Request deadline extension");
    await expect(row.getByTestId("action-approved-by")).toHaveText(RUN.operatorId);
    await expect(row).toContainText("EV Purchase Intent Study");
    await expect(row).toContainText("Simulated outcome at approval: feasible if approved");
    await expect(row.getByTestId("external-decision")).toHaveCount(2);
    await page.screenshot({ path: screenshotPath("phase3-action-tracking"), fullPage: true });

    // Filters are applied by the backend.
    await page.getByTestId("actions-filter-status").selectOption("COMPLETED");
    await page.getByTestId("actions-filter-apply").click();
    await expect(page).toHaveURL(/status=COMPLETED/);
    await expect(page.getByTestId("empty-state")).toContainText("No action matches these filters");
    await expect(page.getByTestId("actions-shown")).toHaveText("0");
    await page.getByTestId("actions-filter-clear").click();
    await page.getByTestId("actions-filter-project").selectOption("QP-2602");
    await page.getByTestId("actions-filter-apply").click();
    await expect(page.getByTestId("action-row")).toHaveCount(1);

    const before = await storeState();
    const deadlineBefore = (await backend<Json>("getProjectDetails", { projectId: "QP-2602" })).project.deadlineAt;
    await row.getByTestId("action-link").click();
    await expect(page.getByTestId("action-status-form")).toBeVisible();
    // Cancelling needs a reason; without one nothing is saved.
    await page.getByTestId("action-set-CANCELLED").click();
    await expect(page.getByTestId("action-status-error")).toContainText("A note is required when an action is cancelled.");
    expect(await storeState()).toEqual(before);

    await page.getByTestId("action-note").fill("Request sent to the account lead for the client; awaiting a reply.");
    await page.getByTestId("action-set-IN_PROGRESS").click();
    await expect(page.getByTestId("action-detail")).toHaveAttribute("data-status", "IN_PROGRESS");
    await expect(page.getByTestId("action-history-entry")).toHaveCount(2);
    await expect(page.getByTestId("action-history-entry").nth(1)).toContainText("Open to In progress");
    await expect(page.getByTestId("action-history-entry").nth(1)).toContainText("Request sent to the account lead for the client; awaiting a reply.");
    await expect(page.getByTestId("action-audit-event")).toHaveCount(2);
    await expect(page.getByTestId("action-audit-event").nth(1)).toHaveAttribute("data-operation", "updateRecoveryActionStatus");
    expect(await storeState()).toEqual({ ...before, revision: before.revision + 1, auditEventCount: before.auditEventCount + 1 });
    // Progress on the internal task is not an external decision: both are still pending, the deadline is unchanged.
    await expect(page.getByTestId("external-decision")).toHaveCount(2);
    expect((await backend<Json>("getProjectDetails", { projectId: "QP-2602" })).project.deadlineAt).toBe(deadlineBefore);
    await page.goto("/actions?status=IN_PROGRESS");
    await expect(page.locator('[data-testid="action-row"][data-action-id="RA-0001"]')).toHaveAttribute("data-status", "IN_PROGRESS");
  });

  test("a signed-out visitor can read a recorded action but not change it", async ({ page }) => {
    await page.goto("/actions/RA-0001");
    await expect(page.getByTestId("action-detail")).toHaveAttribute("data-status", "IN_PROGRESS");
    await expect(page.getByTestId("action-status-form")).toHaveCount(0);
    await expect(page.getByTestId("action-status-sign-in")).toBeVisible();
  });

  test("a confirmation whose proposal or token was edited is refused and records nothing", async ({ page }) => {
    await investigateAsOperator(page);
    const before = await storeState();

    // 1. The proposal text is changed after the review: more money than the operator saw.
    const budget = await review(page, "REQUEST_BUDGET_APPROVAL");
    const original = await hiddenValue(budget.panel, "proposalJson");
    const edited = JSON.parse(original);
    expect(edited.parameters).toEqual({ amount: 492, currency: "EUR" });
    edited.parameters.amount = 49_200;
    await setHidden(budget.panel, "proposalJson", JSON.stringify(edited));
    await budget.panel.getByTestId("action-confirm").click();
    await expect(budget.panel.getByTestId("action-confirm-error")).toHaveAttribute("data-code", "APPROVAL_MISMATCH");
    await expect(budget.panel.getByTestId("action-confirm-error")).toContainText("not the proposal that was reviewed");
    expect(await storeState()).toEqual(before);

    // 2. A token this server did not issue.
    const vendor = await review(page, "REQUEST_VENDOR_CAPACITY_CONFIRMATION");
    const token = await hiddenValue(vendor.panel, "approvalToken");
    await setHidden(vendor.panel, "approvalToken", `${token.slice(0, -4)}AAAA`);
    await vendor.panel.getByTestId("action-confirm").click();
    await expect(vendor.panel.getByTestId("action-confirm-error")).toHaveAttribute("data-code", "APPROVAL_INVALID");
    expect(await storeState()).toEqual(before);

    // 3. No token at all.
    await page.reload();
    const again = await review(page, "REQUEST_VENDOR_CAPACITY_CONFIRMATION");
    await setHidden(again.panel, "approvalToken", "");
    await again.panel.getByTestId("action-confirm").click();
    await expect(again.panel.getByTestId("action-confirm-error")).toHaveAttribute("data-code", "APPROVAL_REQUIRED");
    expect(await storeState()).toEqual(before);
    await page.goto("/actions");
    await expect(page.getByTestId("actions-shown")).toHaveText("1");
  });

  test("an expired review is refused although its token is genuine", async ({ page, context }) => {
    await investigateAsOperator(page);
    const before = await storeState();
    const { panel } = await review(page, "REQUEST_VENDOR_CAPACITY_CONFIRMATION");
    const proposalJson = await hiddenValue(panel, "proposalJson");

    // A token made with this server's own secret for this session and this exact proposal,
    // dated eleven minutes ago: everything about it is valid except its age. The run's
    // throw-away secret is read by this test process only and is never printed.
    const secret = Buffer.from(fs.readFileSync(path.join(process.env.QUOTAPILOT_SECURITY_DIR!, "session-secret"), "utf8").trim(), "utf8");
    const cookie = (await context.cookies()).find((c) => c.name === "qp_session")!;
    const session = JSON.parse(Buffer.from(cookie.value.split(".")[0], "base64url").toString("utf8")) as { sid: string; op: string };
    const health = await backend<Json>("getServiceHealth");
    const expired = issueApprovalToken(secret, {
      proposalJson, sessionId: session.sid, operatorId: session.op,
      store: { revision: health.dataset.revision, storeGeneration: health.dataset.storeGeneration, mode: "test", storeKind: "TEST_STORE" },
    }, Date.now() - 11 * 60_000);
    expect(expired.expiresAtMs).toBeLessThan(Date.now());
    await setHidden(panel, "approvalToken", expired.token);
    await panel.getByTestId("action-confirm").click();
    await expect(panel.getByTestId("action-confirm-error")).toHaveAttribute("data-code", "APPROVAL_EXPIRED");
    await expect(panel.getByTestId("action-confirm-error")).toContainText("too old to confirm");
    expect(await storeState()).toEqual(before);
  });

  test("when the data changes after a review, the backend refuses the stale approval", async ({ page }) => {
    await investigateAsOperator(page);
    const before = await storeState();
    // Two proposals are reviewed against the same store revision.
    const budget = await review(page, "REQUEST_BUDGET_APPROVAL");
    const vendor = await review(page, "REQUEST_VENDOR_CAPACITY_CONFIRMATION");
    await expect(budget.panel.getByTestId("review-revision")).toContainText(`Store revision ${before.revision}`);

    // The first is recorded: the store moves to the next revision.
    await vendor.panel.getByTestId("action-confirm").click();
    await expect(vendor.card.getByTestId("action-saved")).toHaveAttribute("data-action-id", "RA-0002");
    const after = await storeState();
    expect(after.revision).toBe(before.revision + 1);

    // The second was approved for the old revision. The backend says so, under its writer lock.
    await budget.panel.getByTestId("action-confirm").click();
    const error = budget.card.getByTestId("action-confirm-error");
    await expect(error).toHaveAttribute("data-code", "STALE_APPROVAL");
    await expect(error).toContainText("The data changed after this approval was given");
    expect(await storeState()).toEqual(after);

    // The investigation itself is now out of date: a new review of its proposals is refused too.
    await page.reload();
    await proposalOf(page, "REQUEST_DEADLINE_EXTENSION").getByTestId("proposal-review").click();
    const stale = proposalOf(page, "REQUEST_DEADLINE_EXTENSION").getByTestId("action-review-error");
    await expect(stale).toHaveAttribute("data-code", "PROPOSAL_STALE");
    await expect(stale).toContainText("Run the investigation again");
    expect(await storeState()).toEqual(after);

    await page.goto("/actions");
    await expect(page.getByTestId("actions-shown")).toHaveText("2");
    const ids = await page.getByTestId("action-row").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.actionId));
    expect(ids).toEqual(["RA-0002", "RA-0001"]);
  });

  test("a new investigation on the current data can be approved again", async ({ page }) => {
    const before = await storeState();
    await investigateAsOperator(page);
    const { card, panel } = await review(page, "REQUEST_BUDGET_APPROVAL");
    await expect(panel.getByTestId("review-parameter-amount")).toHaveText("492");
    await expect(panel.getByTestId("review-parameter-currency")).toHaveText("EUR");
    await panel.getByTestId("action-confirm").click();
    await expect(card.getByTestId("action-saved")).toHaveAttribute("data-action-id", "RA-0003");
    expect((await storeState()).revision).toBe(before.revision + 1);
    // No budget was changed by approving a request for budget approval.
    expect((await backend<Json>("getProjectDetails", { projectId: "QP-2602" })).project.budget).toBe(5200);
  });
});
