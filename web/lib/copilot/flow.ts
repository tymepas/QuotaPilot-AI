// State passed between the copilot's client components and its server actions.
// Plain data only: it crosses the server/client boundary.

import type { ActionProposal, ActionSaved, Problem } from "../schemas";

export interface CopilotError {
  code: string;
  title: string;
  message: string;
  signInRequired?: boolean;
  problems?: Problem[];
}

export type StartState =
  | { status: "idle" }
  | { status: "started"; investigationId: string }
  | { status: "error"; error: CopilotError };

export const START_IDLE: StartState = { status: "idle" };

/** What the operator reviews before recording an internal action: exactly what would be saved. */
export interface ActionReview {
  proposal: ActionProposal;
  /** The canonical proposal text the backend returned. Sent back unchanged on confirmation. */
  proposalJson: string;
  /** Issued by the server for this review; checked before anything is signed. */
  token: string;
  expiresAt: string;
  actionTypeLabel: string;
  project: { projectId: string; projectName: string; clientName: string; deadlineAt: string } | null;
  simulated: boolean;
  outcomeStatus: string | null;
  outstandingConditions: Array<{ code: string; message: string }>;
  uncertainties: Array<{ code: string; message: string }>;
  requiredExternalApprovals: Array<{ kind: string; code: string; message: string; status: string }>;
  storeRevision: number;
  notice: string;
}

export type ActionFlowState =
  | { status: "idle" }
  | { status: "review"; review: ActionReview }
  | { status: "saved"; saved: Pick<ActionSaved, "eventId" | "recordedAt" | "recordedBy" | "revision" | "notice"> & { actionId: string; actionTypeLabel: string; projectId: string; internalStatus: string } }
  | { status: "error"; error: CopilotError };

export const ACTION_IDLE: ActionFlowState = { status: "idle" };
