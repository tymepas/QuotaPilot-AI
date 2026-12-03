import { expect, test } from "@playwright/test";
import { canConnect, lanAddresses, screenshotPath } from "./helpers";

// This project runs against a second app instance whose Gateway address is a closed port.
// The app must say so truthfully and show no figures at all.

test.describe("Gateway unavailable", () => {
  test("the Command Centre shows a truthful error state and no fabricated metrics", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    const panel = page.getByTestId("error-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("data-error-kind", "GATEWAY_UNAVAILABLE");
    await expect(panel).toContainText("Fieldwork backend is not reachable");
    await expect(panel).toContainText("npm run gateway:start");
    // Transport details are not leaked to the page.
    await expect(panel).not.toContainText("ECONNREFUSED");

    for (const id of ["kpi-active-projects", "kpi-total-target", "kpi-net-valid", "kpi-outstanding", "kpi-attention", "project-table", "risk-distribution"]) {
      await expect(page.getByTestId(id)).toHaveCount(0);
    }
    await expect(page.getByTestId("connection-status")).toHaveAttribute("data-state", "unavailable");
    await page.screenshot({ path: screenshotPath("desktop-gateway-unavailable"), fullPage: true });
  });

  test("project pages show the same error state", async ({ page }) => {
    await page.goto("/projects");
    await expect(page.getByTestId("error-panel")).toHaveAttribute("data-error-kind", "GATEWAY_UNAVAILABLE");
    await expect(page.getByTestId("project-table")).toHaveCount(0);

    await page.goto("/projects/QP-2602");
    await expect(page.getByTestId("error-panel")).toHaveAttribute("data-error-kind", "GATEWAY_UNAVAILABLE");
    await expect(page.getByTestId("project-detail")).toHaveCount(0);
    // Phase 2 analytical views and the simulator: the same truthful state, no figures, no candidate plans.
    for (const path of ["/projects/QP-2602/performance", "/projects/QP-2602/quotas", "/projects/QP-2602/vendors", "/projects/QP-2602/quality", "/projects/QP-2602/recovery", "/vendors", "/recovery"]) {
      await page.goto(path);
      await expect(page.getByTestId("error-panel"), path).toHaveAttribute("data-error-kind", "GATEWAY_UNAVAILABLE");
    }
    await expect(page.getByTestId("candidates")).toHaveCount(0);
    await page.goto("/projects/QP-2602/recovery?run=1&use=CM-2602-01");
    await expect(page.getByTestId("error-panel")).toHaveAttribute("data-error-kind", "GATEWAY_UNAVAILABLE");
    await expect(page.getByTestId("simulation-result")).toHaveCount(0);
  });

  test("this second web server also listens on the loopback address only", async ({ baseURL }) => {
    const port = Number(new URL(baseURL ?? "").port);
    expect(port).toBe(3101);
    expect(await canConnect("127.0.0.1", port)).toBe(true);
    for (const address of lanAddresses()) expect(await canConnect(address, port), `reachable on ${address}`).toBe(false);
  });

  test("the health endpoint reports the failure with HTTP 503", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(503);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.graft.ok).toBe(false);
    expect(body.mcp).toMatchObject({ ok: false, toolCount: 0 });
  });

  test("the copilot and the recorded actions show the same truthful state, and nothing is investigated", async ({ page }) => {
    await page.goto("/copilot?scope=project&projectId=QP-2602&guide=project-risk");
    await expect(page.getByRole("heading", { level: 1, name: "AI Fieldwork Copilot" })).toBeVisible();
    await expect(page.getByTestId("error-panel")).toHaveAttribute("data-error-kind", "GATEWAY_UNAVAILABLE");
    // No form to run, no findings, no recommendation, no draft, no proposal.
    for (const testId of ["copilot-workspace", "copilot-run", "investigation", "copilot-finding", "recovery-option", "draft", "proposal"]) {
      await expect(page.getByTestId(testId), testId).toHaveCount(0);
    }
    await page.goto("/actions");
    await expect(page.getByTestId("error-panel")).toHaveAttribute("data-error-kind", "GATEWAY_UNAVAILABLE");
    await expect(page.getByTestId("actions-table")).toHaveCount(0);
    await page.goto("/actions/RA-0001");
    await expect(page.getByTestId("error-panel")).toHaveAttribute("data-error-kind", "GATEWAY_UNAVAILABLE");
    await expect(page.getByTestId("action-detail")).toHaveCount(0);
  });
});
