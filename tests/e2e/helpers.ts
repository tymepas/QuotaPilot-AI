import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { McpSession } from "../support/mcp-client";

/** Known values of the deterministic synthetic fixture (seed 20261205, reference time 2026-12-03T09:00:00Z). */
export const FIXTURE = {
  referenceTime: "3 Dec 2026, 09:00 UTC",
  priorityOrder: ["QP-2602", "QP-2605", "QP-2603", "QP-2606", "QP-2607", "QP-2604", "QP-2601", "QP-2608"],
  riskLabels: {
    "QP-2602": "Critical",
    "QP-2605": "At risk",
    "QP-2603": "At risk",
    "QP-2606": "Insufficient data",
    "QP-2607": "Soft launch review",
    "QP-2604": "Watch",
    "QP-2601": "On track",
    "QP-2608": "Completed",
  } as Record<string, string>,
};

export const screenshotPath = (name: string) => path.join(__dirname, "..", "..", "test-results", "screenshots", `${name}.png`);

/** Reads data straight from the Gateway over MCP, bypassing the web app, to compare with what the page shows. */
export async function backend<T = Record<string, unknown>>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
  const session = new McpSession();
  await session.initialize();
  const envelope = await session.callEnvelope<T>(tool, args);
  if (!envelope.ok) throw new Error(`backend error ${envelope.error.code}`);
  return envelope.data;
}

export const count = (value: number) => new Intl.NumberFormat("en-GB").format(value);
export const oneDecimal = (value: number) => new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);

/** The page must never scroll sideways. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}
