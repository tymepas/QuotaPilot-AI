// Page-level access helpers for the pages that record changes. Server-side only.

import { redirect } from "next/navigation";
import { toErrorView, type ErrorView } from "./errors";
import { getServiceHealth } from "./fieldwork";
import { securityConfigured } from "./security";
import { csrfTokenFor, getSession, type Session } from "./session";

export interface OperatorContext {
  session: Session;
  csrfToken: string;
}

/** Sends the visitor to the sign-in page unless an operator session exists. */
export async function requireOperator(returnTo: string): Promise<OperatorContext> {
  const session = await getSession();
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(returnTo)}`);
  return { session, csrfToken: csrfTokenFor(session) };
}

export interface ChangeAvailability {
  /** True when the backend instance accepts authorised changes. */
  enabled: boolean;
  /** Why changes are unavailable, in plain words; null when enabled. */
  reason: string | null;
  mode: string | null;
  clockMode: string | null;
  referenceTime: string | null;
  error: ErrorView | null;
}

/** Whether a change could be saved right now, as reported by the backend instance itself. */
export async function changeAvailability(): Promise<ChangeAvailability> {
  try {
    const health = await getServiceHealth();
    const { writes, mode, clock } = health.data;
    const serverReady = securityConfigured();
    return {
      enabled: writes.enabled && serverReady,
      reason: !writes.enabled
        ? "This fieldwork service instance is running read-only. Changes are enabled only when the Gateway's network isolation is verified. Run \"npm run network:check\" for the current state and the one-time fix. You can still preview a change."
        : !serverReady
          ? "This web server has no operator security material. Run \"npm run operator:set-code\", then restart the Gateway and the dashboard."
          : null,
      mode,
      clockMode: clock.mode,
      referenceTime: clock.referenceTime,
      error: null,
    };
  } catch (err) {
    return { enabled: false, reason: "The fieldwork backend is not reachable.", mode: null, clockMode: null, referenceTime: null, error: toErrorView(err) };
  }
}

export { safeReturnPath } from "./paths";
