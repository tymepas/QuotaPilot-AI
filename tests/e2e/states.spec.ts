import { expect, test } from "@playwright/test";

test.describe("Loading, empty-result and client failure states", () => {
  test("a loading state is shown while a project is being fetched", async ({ page }) => {
    const target = /\/projects\/QP-2603(\?|$)/;
    const isPrefetch = (headers: Record<string, string>) =>
      "next-router-prefetch" in headers || "next-router-segment-prefetch" in headers || headers.purpose === "prefetch";

    // Next.js prefetches a link's loading shell when the link scrolls into view or is hovered.
    // Count those requests so the click happens only after the shell has arrived.
    let prefetchStarted = 0;
    let prefetchFinished = 0;
    const matches = (url: string, headers: Record<string, string>) => target.test(url) && isPrefetch(headers);
    page.on("request", (request) => { if (matches(request.url(), request.headers())) prefetchStarted += 1; });
    page.on("requestfinished", (request) => { if (matches(request.url(), request.headers())) prefetchFinished += 1; });
    page.on("requestfailed", (request) => { if (matches(request.url(), request.headers())) prefetchFinished += 1; });

    // Hold the navigation's own data request so the loading state can be observed deterministically.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(target, async (route) => {
      if (!isPrefetch(route.request().headers())) await held;
      await route.continue();
    });

    await page.goto("/");
    await expect(page.getByTestId("project-table")).toBeVisible();

    const link = page.getByTestId("project-row-QP-2603").getByRole("link", { name: "B2B Cloud Infrastructure Decision-Makers" });
    await link.scrollIntoViewIfNeeded();
    await link.hover();
    // Settled = at least one prefetch, none in flight, and no new one between two checks.
    let lastFinished = -1;
    await expect
      .poll(() => {
        const settled = prefetchStarted > 0 && prefetchFinished === prefetchStarted && prefetchFinished === lastFinished;
        lastFinished = prefetchFinished;
        return settled;
      }, { intervals: [250], timeout: 10_000 })
      .toBe(true);

    await link.click();
    await expect(page.getByTestId("detail-loading")).toBeVisible();
    await expect(page.getByTestId("project-detail")).toHaveCount(0);

    release();
    await expect(page.getByTestId("project-detail")).toHaveAttribute("data-project-id", "QP-2603");
    await expect(page.getByTestId("detail-loading")).toHaveCount(0);
  });

  test("the connection indicator shows checking, then the real result", async ({ page }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/health", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/");
    const status = page.getByTestId("connection-status");
    await expect(status).toHaveAttribute("data-state", "checking");
    await expect(status).toHaveText("Checking Gateway…");
    release();
    await expect(status).toHaveAttribute("data-state", "connected");
  });

  test("the connection indicator reports failure when the health check cannot be reached", async ({ page }) => {
    await page.route("**/api/health", (route) => route.abort("connectionrefused"));
    await page.goto("/");
    const status = page.getByTestId("connection-status");
    await expect(status).toHaveAttribute("data-state", "unavailable");
    await expect(status).toHaveText("Gateway unreachable");
  });

  // The route streams (it has a loading boundary), so the HTTP status is sent before the backend
  // answers and stays 200. Next.js marks the page noindex instead. What matters here is that the
  // backend's NOT_FOUND / INVALID_INPUT error becomes a not-found state and never an empty project.
  test("an unknown project ID shows a not-found state, not an empty project", async ({ page }) => {
    await page.goto("/projects/QP-9999");
    await expect(page.getByTestId("not-found")).toBeVisible();
    await expect(page.getByTestId("not-found")).toContainText("does not exist in the fieldwork backend");
    await expect(page.getByTestId("project-detail")).toHaveCount(0);
    await expect(page.getByTestId("error-panel")).toHaveCount(0);
    // Next.js can emit the tag more than once (stream and metadata); one is enough.
    await expect(page.locator('meta[name="robots"][content="noindex"]').first()).toBeAttached();
  });

  test("an invalid project ID is rejected by the backend and shown as not found", async ({ page }) => {
    await page.goto("/projects/not-a-project");
    await expect(page.getByTestId("not-found")).toBeVisible();
    await expect(page.getByTestId("project-detail")).toHaveCount(0);
    await expect(page.getByTestId("error-panel")).toHaveCount(0);
  });

  test("the health endpoint reports a remote Graft call and MCP discovery, with no secrets", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.graft).toMatchObject({ ok: true, executedRemotely: true, service: "quotapilot-fieldwork" });
    expect(body.graft.remotePid).not.toBe(body.webServer.pid);
    expect(body.graft.remoteNodeVersion).toMatch(/^v22\./);
    expect(body.mcp.ok).toBe(true);
    expect(body.mcp.tools.sort()).toEqual(
      ["getPortfolioOverview", "getProjectDetails", "getProjectPerformance", "getProjectSnapshots", "getServiceHealth", "listProjects"]);
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{8,}\./);
    expect(text).not.toMatch(/sk-[A-Za-z0-9_-]{16,}/);
    expect(text).not.toMatch(/GC_PROJECT_KEY|OPENAI_API_KEY/);
  });
});
