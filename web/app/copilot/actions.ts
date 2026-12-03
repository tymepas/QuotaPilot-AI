"use server";

// Server Actions of the AI copilot and of internal recovery actions.
//
// Investigating reads only. Starting an investigation is checked for same origin; in live
// mode it also needs an operator session, because it is a paid model request.
//
// Recording an internal action is a change, so it follows the application's trusted path
// and never the agent's: operator session, same origin and CSRF token; the proposal is taken
// from this server's own investigation record and previewed by the backend; the operator is
// shown exactly what would be recorded; and the confirmation is accepted only with the
// review token this server issued for exactly that proposal (lib/server/approvals.ts).
// The backend then checks the approval again under its writer lock. No grant, key or token
// is ever given to a model.

import { revalidatePath } from "next/cache";
import { aiModeView, investigationLimits } from "@/lib/copilot/config";
import { normaliseRequest } from "@/lib/copilot/engine";
import type { ActionFlowState, CopilotError, StartState } from "@/lib/copilot/flow";
import { buildProposalInput } from "@/lib/copilot/proposals";
import type { InvestigationProgress } from "@/lib/copilot/types";
import { validationDetailsSchema } from "@/lib/schemas";
import { consumeApproval, issueApprovalToken, verifyApprovalToken } from "@/lib/server/approvals";
import { AccessError, BackendError, toErrorView } from "@/lib/server/errors";
import { previewRecoveryAction } from "@/lib/server/fieldwork";
import { getInvestigation, investigationProgress, startInvestigation } from "@/lib/server/investigations";
import { recordRecoveryAction, updateRecoveryActionStatus } from "@/lib/server/operations";
import { inChangeOrder } from "@/lib/server/previews";
import { sessionSecret } from "@/lib/server/security";
import { assertSameOrigin, authoriseRequest } from "@/lib/server/session";

const MAX_PROPOSAL_CHARS = 60_000;

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

function toCopilotError(err: unknown): CopilotError {
  const view = toErrorView(err);
  const error: CopilotError = { code: view.code, title: view.title, message: view.message };
  if (err instanceof AccessError && err.code === "SIGN_IN_REQUIRED") error.signInRequired = true;
  if (err instanceof BackendError && err.code === "VALIDATION_FAILED") {
    const details = validationDetailsSchema.safeParse(err.details);
    if (details.success) error.problems = details.data.errors;
  }
  if (view.kind === "UNKNOWN") console.error(`[copilot] unexpected failure (${err instanceof Error ? err.name : "unknown"})`);
  return error;
}

function secret(): Buffer {
  const value = sessionSecret();
  if (!value) throw new AccessError("NOT_CONFIGURED", "Operator access is not set up on this server.");
  return value;
}

// ---------------------------------------------------------------------------------------
// Investigations (read-only)

export async function startInvestigationAction(_previous: StartState, form: FormData): Promise<StartState> {
  try {
    await assertSameOrigin();
    const mode = aiModeView();
    if (!mode.configured) return { status: "error", error: { code: "AI_NOT_CONFIGURED", title: mode.label, message: mode.problem ?? "AI mode is not configured." } };
    // A live investigation is a paid request: it needs the signed-in operator.
    if (mode.mode === "openai") await authoriseRequest(form.get("csrf"));
    const normalised = normaliseRequest({ scope: text(form, "scope"), projectId: text(form, "projectId"), question: text(form, "question") }, investigationLimits());
    if (!normalised.ok) return { status: "error", error: { code: normalised.code, title: "The investigation was not started", message: normalised.message } };
    const started = startInvestigation(normalised.request);
    if (!started.ok) return { status: "error", error: { code: started.code, title: started.title, message: started.message } };
    return { status: "started", investigationId: started.investigationId };
  } catch (err) {
    return { status: "error", error: toCopilotError(err) };
  }
}

/** Progress of a running investigation: the tool calls the application has recorded so far. */
export async function investigationProgressAction(investigationId: string): Promise<InvestigationProgress> {
  try {
    await assertSameOrigin();
  } catch {
    return { investigationId: "", state: "UNKNOWN", elapsedMs: 0, mode: "mock", events: [], phase: "Refused" };
  }
  return investigationProgress(investigationId);
}

// ---------------------------------------------------------------------------------------
// Internal recovery actions (changes: operator only)

/**
 * Prepares a proposal for review. The proposal comes from this server's record of the
 * investigation; the backend validates it and simulates its scenario again; only a valid
 * preview gets a review token.
 */
export async function reviewActionAction(_previous: ActionFlowState, form: FormData): Promise<ActionFlowState> {
  try {
    const session = await authoriseRequest(form.get("csrf"));
    const investigation = getInvestigation(text(form, "investigationId"));
    if (!investigation) {
      return { status: "error", error: { code: "INVESTIGATION_NOT_FOUND", title: "The investigation is no longer available", message: "This server no longer holds that investigation (it was restarted, or the investigation is too old). Run it again to prepare an action." } };
    }
    const built = buildProposalInput(investigation, text(form, "proposalId"));
    if (!built.ok) return { status: "error", error: { code: built.code, title: "This proposal cannot be reviewed", message: built.message } };

    const preview = await previewRecoveryAction(JSON.stringify(built.input));
    const data = preview.data;
    if (!data.valid || !data.proposal || !data.proposalJson) {
      return {
        status: "error",
        error: { code: data.errors[0]?.code ?? "VALIDATION_FAILED", title: "The proposal no longer holds", message: data.errors[0]?.message ?? "The backend did not accept the proposal against the current data.", problems: data.errors },
      };
    }
    const issued = issueApprovalToken(secret(), {
      proposalJson: data.proposalJson, sessionId: session.sid, operatorId: session.operatorId,
      store: { revision: data.store.revision, storeGeneration: data.store.storeGeneration, mode: preview.meta.mode, storeKind: preview.meta.storeKind },
    });
    return {
      status: "review",
      review: {
        proposal: data.proposal,
        proposalJson: data.proposalJson,
        token: issued.token,
        expiresAt: new Date(issued.expiresAtMs).toISOString(),
        actionTypeLabel: data.actionTypeLabel ?? data.proposal.actionType,
        project: data.project ?? null,
        simulated: data.revalidation?.simulated ?? false,
        outcomeStatus: data.revalidation?.outcome?.status ?? null,
        outstandingConditions: data.outstandingConditions ?? [],
        uncertainties: data.revalidation?.uncertainties ?? [],
        requiredExternalApprovals: data.requiredExternalApprovals ?? [],
        storeRevision: data.store.revision,
        notice: data.notice,
      },
    };
  } catch (err) {
    return { status: "error", error: toCopilotError(err) };
  }
}

/**
 * Records a reviewed proposal. The proposal text comes back from the browser, so nothing is
 * signed until the review token proves that this operator session reviewed exactly this text.
 */
export async function confirmActionAction(_previous: ActionFlowState, form: FormData): Promise<ActionFlowState> {
  try {
    const session = await authoriseRequest(form.get("csrf"));
    const proposalJson = form.get("proposalJson");
    if (typeof proposalJson !== "string" || proposalJson.length === 0 || proposalJson.length > MAX_PROPOSAL_CHARS) {
      return { status: "error", error: { code: "INVALID_INPUT", title: "Nothing was recorded", message: "The reviewed proposal was missing from the request. Review it again." } };
    }
    const approval = verifyApprovalToken(secret(), form.get("approvalToken"), { proposalJson, sessionId: session.sid, operatorId: session.operatorId });
    const result = await inChangeOrder(async () => {
      // Used from here on, whatever the backend answers: another attempt needs a new review.
      consumeApproval(approval);
      // The backend decides, under its writer lock, whether the approval still holds: same store
      // generation, same revision, unexpired, unused. This server makes no such check itself.
      return recordRecoveryAction(proposalJson, JSON.stringify(approval), session.operatorId);
    });
    revalidatePath("/", "layout");
    const { action } = result.data;
    return {
      status: "saved",
      saved: {
        actionId: action.actionId, actionTypeLabel: action.actionTypeLabel, projectId: action.projectId, internalStatus: action.status,
        eventId: result.data.eventId, recordedAt: result.data.recordedAt, recordedBy: result.data.recordedBy, revision: result.data.revision, notice: result.data.notice,
      },
    };
  } catch (err) {
    return { status: "error", error: toCopilotError(err) };
  }
}

/** Moves a recorded action along its internal lifecycle. It changes the tracking record only. */
export async function updateActionStatusAction(_previous: ActionFlowState, form: FormData): Promise<ActionFlowState> {
  try {
    const session = await authoriseRequest(form.get("csrf"));
    const payload = JSON.stringify({ actionId: text(form, "actionId"), status: text(form, "status"), expectedStatus: text(form, "expectedStatus"), note: text(form, "note") });
    const result = await inChangeOrder(() => updateRecoveryActionStatus(payload, session.operatorId));
    revalidatePath("/", "layout");
    const { action } = result.data;
    return {
      status: "saved",
      saved: {
        actionId: action.actionId, actionTypeLabel: action.actionTypeLabel, projectId: action.projectId, internalStatus: action.status,
        eventId: result.data.eventId, recordedAt: result.data.recordedAt, recordedBy: result.data.recordedBy, revision: result.data.revision, notice: result.data.notice,
      },
    };
  } catch (err) {
    return { status: "error", error: toCopilotError(err) };
  }
}
