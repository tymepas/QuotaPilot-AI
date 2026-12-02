// State passed between a change form and its server actions (preview, then confirm).
// Plain data only: it crosses the server/client boundary.

import type { Preview, Problem, Saved } from "./schemas";

export interface FlowError {
  code: string;
  title: string;
  message: string;
  /** Row or field problems the backend reported, when the change failed validation. */
  problems?: Problem[];
  problemCount?: number;
  signInRequired?: boolean;
}

export type FlowState =
  | { status: "idle" }
  /** The backend's preview of exactly `args`. Confirming sends the same `args` again, unchanged. */
  | { status: "preview"; preview: Preview; args: string[] }
  | { status: "saved"; saved: Saved }
  | { status: "error"; error: FlowError };

export const IDLE: FlowState = { status: "idle" };

export interface SignInState {
  error: string | null;
}
