import { expect, type Locator, type Page } from "@playwright/test";

/** Opens the copilot for a scope with a guided question (or a free-text one) and runs the investigation. */
export async function investigate(page: Page, options: { projectId?: string; guide?: string; question?: string }): Promise<Locator> {
  const params = new URLSearchParams();
  if (options.projectId) { params.set("scope", "project"); params.set("projectId", options.projectId); } else params.set("scope", "portfolio");
  if (options.guide) params.set("guide", options.guide);
  await page.goto(`/copilot?${params.toString()}`);
  const workspace = page.getByTestId("copilot-workspace");
  await expect(workspace).toBeVisible();
  if (options.question) await page.getByTestId("copilot-question").fill(options.question);
  await expect(page.getByTestId("copilot-run")).toBeEnabled();
  await page.getByTestId("copilot-run").click();
  // The page moves to the finished investigation by itself, when the server reports it done.
  await expect(page).toHaveURL(/\/copilot\?inv=inv_[A-Za-z0-9_-]+$/, { timeout: 30_000 });
  const investigation = page.getByTestId("investigation");
  await expect(investigation).toBeVisible();
  return investigation;
}

export const investigationId = (page: Page): string => new URL(page.url()).searchParams.get("inv") ?? "";

/** The proposal card of one action type. */
export const proposalOf = (page: Page, actionType: string): Locator => page.locator(`[data-testid="proposal"][data-action-type="${actionType}"]`);

/** Overwrites a hidden field of a form, as an edited request would. */
export async function setHidden(scope: Locator, name: string, value: string): Promise<void> {
  await scope.locator(`input[type="hidden"][name="${name}"]`).evaluate((input, next) => { (input as HTMLInputElement).value = next; }, value);
}

export const hiddenValue = (scope: Locator, name: string): Promise<string> => scope.locator(`input[type="hidden"][name="${name}"]`).inputValue();
