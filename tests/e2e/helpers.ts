import fs from "node:fs";
import net from "node:net";
import os from "node:os";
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

/** The isolated run this test process belongs to (set by scripts/run-tests.mjs). */
export const RUN = {
  phase: process.env.QUOTAPILOT_TEST_PHASE ?? "",
  datasetId: process.env.QUOTAPILOT_TEST_DATASET_ID ?? "",
  operatorId: "test-operator",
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

/**
 * The access code of this run's throw-away operator. It is read by the test process from
 * the run's temporary security folder and is never printed. The folder is deleted when the run ends.
 */
function operatorAccessCode(): string {
  return fs.readFileSync(path.join(process.env.QUOTAPILOT_SECURITY_DIR!, "operator-access-code.txt"), "utf8").trim();
}

/** Signs in through the real sign-in page and lands on `next`. */
export async function signIn(page: Page, next = "/"): Promise<void> {
  await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Operator access code").fill(operatorAccessCode());
  await page.getByTestId("sign-in-submit").click();
  await expect(page.getByTestId("operator-status")).toHaveAttribute("data-signed-in", "true");
  await expect(page.getByTestId("operator-id")).toHaveText(RUN.operatorId);
}

/** Counters of the backend's store. They change whenever anything is saved. */
export async function storeState(): Promise<{ revision: number; projectCount: number; snapshotCount: number; auditEventCount: number; importCount: number }> {
  const health = await backend<{ dataset: { revision: number; projectCount: number; snapshotCount: number; auditEventCount: number; importCount: number } }>("getServiceHealth");
  const { revision, projectCount, snapshotCount, auditEventCount, importCount } = health.dataset;
  return { revision, projectCount, snapshotCount, auditEventCount, importCount };
}

/** A valid registration of a survey that is already in full launch at the test clock's time. */
export const REGISTRATION = {
  projectId: "QP-2701", projectName: "Pet Food Usage Study", clientName: "Pawline", market: "Canada", marketCode: "CA",
  audience: "Dog and cat owners, 18+", fieldworkStage: "FULL_LAUNCH", startAt: "2026-11-30T12:00", fullLaunchAt: "2026-11-30T12:00",
  deadlineAt: "2026-12-12T22:00", clientDeliveryAt: "2026-12-15T17:00", timezone: "America/Toronto",
  targetSample: "300", expectedIncidencePct: "30", expectedLoiMinutes: "10", currency: "CAD",
};

/** Fills the registration form's plain fields. */
export async function fillRegistration(page: Page, values: Partial<typeof REGISTRATION> = {}): Promise<void> {
  const form = page.getByTestId("change-form");
  for (const [name, value] of Object.entries({ ...REGISTRATION, ...values })) {
    const field = form.locator(`[name="${name}"]`);
    if (name === "fieldworkStage") await field.selectOption(value);
    else await field.fill(value);
  }
}

export const SNAPSHOT_CSV = "project_id,snapshot_at,gross_completes,rejected_completes\nQP-2602,2026-12-03T08:00:00Z,500,17\nQP-2604,2026-12-03T08:00:00Z,880,18\n";

/** True when a TCP connection to host:port is accepted within a short time. */
export function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (result: boolean) => { socket.destroy(); resolve(result); };
    socket.setTimeout(2000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** This machine's own non-loopback IPv4 addresses (its LAN, VPN and virtual-switch addresses). */
export function lanAddresses(): string[] {
  return Object.values(os.networkInterfaces()).flat().filter((entry) => entry && !entry.internal && entry.family === "IPv4").map((entry) => entry!.address);
}
