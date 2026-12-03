"use client";

// Proposed internal actions and their human approval.
//
// The copilot proposes; it cannot approve. An operator reviews exactly what the backend
// would record (the backend validated it and simulated its scenario again), then either
// confirms it or rejects it. Rejecting records nothing. Confirming records an internal
// follow-up only: no message is sent, no sample is deployed, and no deadline, quota,
// commitment or budget is changed.

import { CircleAlert, CircleCheck, ClipboardCheck, Loader2, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { confirmActionAction, reviewActionAction } from "@/app/copilot/actions";
import { ACTION_IDLE, type ActionFlowState, type ActionReview, type CopilotError } from "@/lib/copilot/flow";
import type { EvidenceItem, ProposalView } from "@/lib/copilot/types";
import { formatDateTime } from "@/lib/format";

interface Props {
  investigationId: string;
  proposals: ProposalView[];
  evidence: EvidenceItem[];
  /** Present when an operator is signed in. */
  csrfToken: string | null;
  signInHref: string;
  /** Why actions cannot be recorded on this instance (read-only Gateway), or null. */
  unavailableReason: string | null;
}

const PARAMETER_LABELS: Record<string, string> = {
  vendorId: "Vendor", commitmentId: "Commitment", quotaCellId: "Quota cell", completes: "Completes", extensionHours: "Extension (hours)", newTarget: "New target",
  amount: "Amount", currency: "Currency", note: "Note",
};

function ErrorBox({ error, testId }: { error: CopilotError; testId: string }) {
  return (
    <div role="alert" data-testid={testId} data-code={error.code} className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
      <p className="flex items-center gap-1.5 font-semibold"><CircleAlert aria-hidden className="size-4" />{error.title}</p>
      <p className="mt-0.5">{error.message}</p>
      {error.problems && error.problems.length > 0 ? (
        <ul className="mt-1 list-disc pl-5 text-xs">{error.problems.slice(0, 5).map((p, i) => <li key={`${p.code}-${i}`}><span className="font-mono">{p.code}</span> · {p.message}</li>)}</ul>
      ) : null}
      <p className="mt-1 font-mono text-xs">Code: {error.code}</p>
    </div>
  );
}

function Review({ review, csrfToken, onReject, state, formAction, pending }: {
  review: ActionReview; csrfToken: string; onReject: () => void; state: ActionFlowState; formAction: (form: FormData) => void; pending: boolean;
}) {
  const p = review.proposal;
  return (
    <div data-testid="action-review" data-action-type={p.actionType} className="mt-3 rounded-lg border border-teal-300 bg-teal-50/50 p-4">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-teal-950"><ClipboardCheck aria-hidden className="size-4" />Review: this is exactly what would be recorded</h4>
      <p data-testid="review-notice" className="mt-1 text-xs text-teal-950/80">{review.notice}</p>
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs font-medium text-slate-600">Internal task</dt><dd data-testid="review-type" className="font-semibold text-slate-900">{review.actionTypeLabel}</dd></div>
        <div><dt className="text-xs font-medium text-slate-600">Project</dt><dd data-testid="review-project" className="font-semibold text-slate-900">{review.project ? `${review.project.projectName} · ${review.project.projectId}` : p.projectId}</dd></div>
        <div className="sm:col-span-2"><dt className="text-xs font-medium text-slate-600">Description</dt><dd data-testid="review-description" className="text-slate-900">{p.description}</dd></div>
        {Object.entries(p.parameters).map(([key, value]) => (
          <div key={key}><dt className="text-xs font-medium text-slate-600">{PARAMETER_LABELS[key] ?? key}</dt><dd data-testid={`review-parameter-${key}`} className="font-mono text-slate-900">{String(value)}</dd></div>
        ))}
        {review.project ? <div><dt className="text-xs font-medium text-slate-600">Project deadline (unchanged by this record)</dt><dd data-testid="review-deadline" className="text-slate-900">{formatDateTime(review.project.deadlineAt)}</dd></div> : null}
        <div><dt className="text-xs font-medium text-slate-600">Checked against</dt><dd data-testid="review-revision" className="text-slate-900">Store revision {review.storeRevision}{review.simulated ? `; scenario simulated again: ${review.outcomeStatus}` : "; no scenario involved"}</dd></div>
      </dl>
      <div className="mt-3">
        <p className="text-xs font-semibold text-slate-800">Evidence recorded with the action</p>
        <ul data-testid="review-evidence" className="mt-1 flex flex-col gap-0.5 text-xs text-slate-700">
          {p.evidence.map((e) => <li key={e.ref}><span className="font-mono text-teal-800">{e.ref}</span> · {e.label}: <span className="font-semibold">{e.value === null ? "Not reported" : String(e.value)}{e.unit && e.unit !== "UTC" && e.unit !== "%" ? ` ${e.unit}` : e.unit === "%" ? "%" : ""}</span> <span className="text-slate-500">({e.tool})</span></li>)}
        </ul>
      </div>
      {review.requiredExternalApprovals.length > 0 ? (
        <div className="mt-3">
          <p className="text-xs font-semibold text-slate-800">External decisions that stay pending after recording</p>
          <ul data-testid="review-external" className="mt-1 flex flex-col gap-0.5 text-xs text-slate-700">
            {review.requiredExternalApprovals.map((d) => <li key={`${d.kind}-${d.code}`} data-kind={d.kind}><span className="font-semibold">{d.kind.toLowerCase()} · pending:</span> {d.message}</li>)}
          </ul>
        </div>
      ) : null}
      {review.outstandingConditions.length > 0 || review.uncertainties.length > 0 ? (
        <div className="mt-3">
          <p className="text-xs font-semibold text-slate-800">Outstanding conditions and uncertainties of the simulated scenario</p>
          <ul data-testid="review-conditions" className="mt-1 list-disc pl-5 text-xs text-slate-700">
            {review.outstandingConditions.map((c) => <li key={c.code}>{c.message}</li>)}
            {review.uncertainties.map((u) => <li key={`${u.code}-${u.message}`}>{u.message}</li>)}
          </ul>
        </div>
      ) : null}
      <p className="mt-3 text-xs text-slate-700">
        Your confirmation approves recording this internal follow-up under your operator ID. It is not a client, vendor or commercial approval.
        This review can be confirmed until {formatDateTime(review.expiresAt)}; after that, or if the data changes first, it must be reviewed again.
      </p>
      {state.status === "error" ? <div className="mt-3"><ErrorBox error={state.error} testId="action-confirm-error" /></div> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <form action={formAction}>
          <input type="hidden" name="csrf" value={csrfToken} />
          <input type="hidden" name="proposalJson" value={review.proposalJson} />
          <input type="hidden" name="approvalToken" value={review.token} />
          <button type="submit" data-testid="action-confirm" disabled={pending} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:bg-slate-300 disabled:text-slate-600">
            {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <ShieldCheck aria-hidden className="size-4" />}
            Confirm and record internal action
          </button>
        </form>
        <button type="button" data-testid="action-reject" onClick={onReject} disabled={pending} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          <X aria-hidden className="size-4" />Reject: record nothing
        </button>
      </div>
    </div>
  );
}

function ProposalCard({ proposal, investigationId, evidence, csrfToken, signInHref, unavailableReason }: Omit<Props, "proposals"> & { proposal: ProposalView }) {
  const [reviewState, reviewAction, reviewing] = useActionState(reviewActionAction, ACTION_IDLE);
  const [confirmState, confirmAction, confirming] = useActionState(confirmActionAction, ACTION_IDLE);
  // A rejected review is discarded in the browser. Nothing was recorded, so nothing is undone.
  const [rejectedToken, setRejectedToken] = useState<string | null>(null);
  const review = reviewState.status === "review" && reviewState.review.token !== rejectedToken ? reviewState.review : null;
  const saved = confirmState.status === "saved" ? confirmState.saved : null;
  const rejected = reviewState.status === "review" && reviewState.review.token === rejectedToken;

  return (
    <li data-testid="proposal" data-action-type={proposal.actionType} data-approvable={proposal.approvable} data-state={saved ? "saved" : review ? "review" : rejected ? "rejected" : "proposed"} className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900">{proposal.actionTypeLabel}</h3>
          <p data-testid="proposal-description" className="mt-1 text-sm text-slate-800">{proposal.description}</p>
        </div>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">Proposed by the copilot · not approved</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        {Object.entries(proposal.parameters).map(([key, value]) => <span key={key}><span className="text-slate-500">{PARAMETER_LABELS[key] ?? key}:</span> <span className="font-mono text-slate-800">{String(value)}</span></span>)}
        {proposal.simulationRef ? <span>Simulation <a href={`#tool-${proposal.simulationRef}`} className="font-mono text-teal-800 hover:underline">{proposal.simulationRef}</a></span> : null}
        <span className="flex flex-wrap items-center gap-1">Evidence {proposal.evidenceRefs.map((ref) => {
          const item = evidence.find((e) => e.ref === ref);
          return <a key={ref} href={`#evidence-${ref}`} title={item?.label ?? ref} className="rounded border border-slate-300 px-1 font-mono text-[11px] text-teal-800 hover:bg-teal-50">{ref}</a>;
        })}</span>
      </div>
      {proposal.externalDecision ? <p data-testid="proposal-external" className="mt-2 text-xs text-slate-700"><span className="font-semibold">External decision still required:</span> {proposal.externalDecision}</p> : null}

      {saved ? (
        <div role="status" data-testid="action-saved" data-action-id={saved.actionId} className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
          <p className="flex items-center gap-1.5 font-semibold"><CircleCheck aria-hidden className="size-4" />Internal action {saved.actionId} recorded</p>
          <p className="mt-0.5">Recorded by <span data-testid="saved-by">{saved.recordedBy}</span> at {formatDateTime(saved.recordedAt)} as store revision <span data-testid="saved-revision">{saved.revision}</span>. Internal status: {saved.internalStatus.replace("_", " ").toLowerCase()}.</p>
          <p className="mt-0.5 text-xs">{saved.notice}</p>
          <Link href={`/actions/${saved.actionId}`} data-testid="saved-action-link" className="mt-1.5 inline-block text-xs font-semibold text-teal-800 hover:underline">Open the recorded action and its history</Link>
        </div>
      ) : review && csrfToken ? (
        <Review review={review} csrfToken={csrfToken} onReject={() => setRejectedToken(review.token)} state={confirmState} formAction={confirmAction} pending={confirming} />
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {rejected ? <p role="status" data-testid="action-rejected" className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800">Proposal rejected. Nothing was recorded and no data was changed.</p> : null}
          {reviewState.status === "error" ? <ErrorBox error={reviewState.error} testId="action-review-error" /> : null}
          {!proposal.approvable ? (
            <p data-testid="proposal-blocked" className="text-xs font-medium text-amber-900">{proposal.blockedReason}</p>
          ) : unavailableReason ? (
            <p data-testid="proposal-unavailable" className="text-xs font-medium text-amber-900">{unavailableReason}</p>
          ) : csrfToken ? (
            <form action={reviewAction}>
              <input type="hidden" name="csrf" value={csrfToken} />
              <input type="hidden" name="investigationId" value={investigationId} />
              <input type="hidden" name="proposalId" value={proposal.id} />
              <button type="submit" data-testid="proposal-review" disabled={reviewing} className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3 py-1.5 text-sm font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-60">
                {reviewing ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <ClipboardCheck aria-hidden className="size-4" />}
                {rejected ? "Review again" : "Review this internal action"}
              </button>
            </form>
          ) : (
            <p data-testid="proposal-sign-in" className="text-xs text-slate-700">
              Only a signed-in operator can review and record an internal action. <Link href={signInHref} className="font-semibold text-teal-700 hover:text-teal-800">Sign in to review</Link>
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export function ProposalsPanel(props: Props) {
  if (props.proposals.length === 0) return null;
  return (
    <section data-testid="proposals" aria-label="Proposed internal actions" className="rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="border-b border-slate-100 px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-900">Proposed internal actions</h2>
        <p className="mt-1 text-xs text-slate-600">
          The copilot proposes; a signed-in operator decides. Recording an action creates an internal follow-up record. It sends nothing and changes no deadline, quota, vendor commitment or budget.
        </p>
      </div>
      <ul className="flex flex-col gap-3 px-5 py-4">{props.proposals.map((p) => <ProposalCard key={p.id} {...props} proposal={p} />)}</ul>
    </section>
  );
}
