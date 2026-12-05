import { expect, test } from "@playwright/test";
import { fillRegistration, RUN, screenshotPath, signIn, storeState } from "./helpers";

// Operator identification at the web server: who may open the pages that record changes,
// and which requests the server acts on. Reading fieldwork data needs no sign-in.

const PROTECTED = ["/projects/new", "/import", "/projects/QP-2601/snapshots/new"];

test.describe("Operator access", () => {
  test("reading needs no sign-in, and the pages say which workspace and clock they show", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("project-table")).toBeVisible();
    await expect(page.getByTestId("operator-status")).toHaveAttribute("data-signed-in", "false");
    const mode = page.getByTestId("runtime-mode");
    await expect(mode).toHaveAttribute("data-mode", "test");
    await expect(mode).toHaveAttribute("data-clock", "TEST_CLOCK");
    // Final demo usability: the fixed clock is named "reference time" in plain language.
    await expect(mode).toContainText("Test reference time: 3 Dec 2026, 09:00 UTC");
    await expect(mode).not.toContainText("Live system clock");
  });

  for (const path of PROTECTED) {
    test(`${path} sends a visitor who is not signed in to the sign-in page`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=${encodeURIComponent(path).replaceAll(".", "\\.")}$`));
      await expect(page.getByRole("heading", { level: 1, name: "Operator sign-in" })).toBeVisible();
      await expect(page.getByTestId("change-form")).toHaveCount(0);
    });
  }

  test("a wrong access code is refused and signs nobody in", async ({ page }) => {
    await page.goto("/sign-in?next=%2Fprojects%2Fnew");
    await page.getByLabel("Operator access code").fill("WRONG-CODE0-AAAAA-BBBBB");
    await page.getByTestId("sign-in-submit").click();
    await expect(page.getByTestId("sign-in-error")).toHaveText("That access code is not correct.");
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(page.getByTestId("operator-status")).toHaveAttribute("data-signed-in", "false");
    await page.goto("/projects/new");
    await expect(page).toHaveURL(/\/sign-in\?next=/);
  });

  test("signing in opens the requested page as the server's operator, and signing out closes it again", async ({ page, context }) => {
    await signIn(page, "/projects/new");
    await expect(page).toHaveURL(/\/projects\/new$/);
    await expect(page.getByRole("heading", { level: 1, name: "Register a project for monitoring" })).toBeVisible();
    await expect(page.getByTestId("registration-note")).toContainText("Registration only starts monitoring.");
    await expect(page.getByTestId("registration-note")).toContainText("It does not create, script, host or launch a survey.");

    // The session cookie cannot be read by page scripts and is not sent on cross-site requests.
    const session = (await context.cookies()).find((cookie) => cookie.name === "qp_session");
    expect(session).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/" });
    expect(await page.evaluate(() => document.cookie)).not.toContain("qp_session");
    await page.screenshot({ path: screenshotPath("desktop-register-project"), fullPage: true });

    await page.getByTestId("sign-out").click();
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
    await expect(page.getByTestId("operator-status")).toHaveAttribute("data-signed-in", "false");
    await page.goto("/projects/new");
    await expect(page).toHaveURL(/\/sign-in\?next=/);
  });

  test("the sign-in destination cannot be pointed at another site", async ({ page }) => {
    await signIn(page, "https://example.com/phish");
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  });

  test("a session cookie that was edited is not accepted", async ({ page, context }) => {
    await signIn(page, "/");
    const session = (await context.cookies()).find((cookie) => cookie.name === "qp_session")!;
    const [body, signature] = session.value.split(".");
    const forgedBody = Buffer.from(JSON.stringify({ sid: "forged-session-id-000000", op: "admin", exp: Date.now() + 3_600_000 })).toString("base64url");
    // The edited signature must really differ: a signature that already ends in "AA" (about 1 in 256) would otherwise be unchanged.
    const editedSignature = `${signature.slice(0, -2)}${signature.endsWith("AA") ? "BA" : "AA"}`;
    expect(editedSignature).not.toBe(signature);
    for (const value of [`${forgedBody}.${signature}`, `${body}.${editedSignature}`, forgedBody]) {
      await context.addCookies([{ ...session, value }]);
      await page.goto("/projects/new");
      await expect(page, value.slice(0, 12)).toHaveURL(/\/sign-in\?next=/);
      await expect(page.getByTestId("operator-status")).toHaveAttribute("data-signed-in", "false");
    }
  });

  test("a form whose security token was changed is refused before anything reaches the backend", async ({ page }) => {
    const before = await storeState();
    await signIn(page, "/projects/new");
    await fillRegistration(page);
    await page.getByTestId("change-form").locator('input[name="csrf"]').evaluate((input) => { (input as HTMLInputElement).value = "forged-token"; });
    await page.getByTestId("preview-button").click();

    const error = page.getByTestId("flow-error");
    await expect(error).toHaveAttribute("data-error-code", "REQUEST_REJECTED");
    await expect(error).toContainText("security token was missing or wrong");
    await expect(page.getByTestId("preview-panel")).toHaveCount(0);
    await expect(page.getByTestId("confirm-button")).toHaveCount(0);
    expect(await storeState()).toEqual(before);
  });

  test("a form submitted after the session ended is refused and asks the operator to sign in again", async ({ page, context }) => {
    await signIn(page, "/projects/new");
    await fillRegistration(page);
    await context.clearCookies({ name: "qp_session" });
    await page.getByTestId("preview-button").click();

    const error = page.getByTestId("flow-error");
    await expect(error).toHaveAttribute("data-error-code", "SIGN_IN_REQUIRED");
    await expect(error.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByTestId("preview-panel")).toHaveCount(0);
  });

  test("this phase runs on the isolated test store", async () => {
    expect(RUN.datasetId).toMatch(/^quotapilot-test-e2e-/);
  });
});
