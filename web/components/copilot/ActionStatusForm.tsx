"use client";

// Moves a recorded action along its internal lifecycle. Operator only. It changes the
// tracking record and nothing else: completing the internal task is not the client's, the
// vendor's or anyone else's decision.

import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { useActionState } from "react";
import { updateActionStatusAction } from "@/app/copilot/actions";
import { inputClass } from "@/components/forms";
import { ACTION_IDLE } from "@/lib/copilot/flow";
import type { ActionStatus } from "@/lib/schemas";

const LABELS: Record<ActionStatus, string> = { OPEN: "Open", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled" };
const BUTTONS: Record<ActionStatus, string> = { OPEN: "Reopen", IN_PROGRESS: "Mark in progress", COMPLETED: "Mark internal task completed", CANCELLED: "Cancel this action" };

export function ActionStatusForm({ actionId, status, allowed, csrfToken }: { actionId: string; status: ActionStatus; allowed: ActionStatus[]; csrfToken: string }) {
  const [state, formAction, pending] = useActionState(updateActionStatusAction, ACTION_IDLE);
  if (allowed.length === 0) return <p data-testid="action-status-closed" className="text-sm text-slate-600">This action is {LABELS[status].toLowerCase()}. Its internal status can no longer change.</p>;
  return (
    <form action={formAction} data-testid="action-status-form" className="flex flex-col gap-3">
      <input type="hidden" name="csrf" value={csrfToken} />
      <input type="hidden" name="actionId" value={actionId} />
      <input type="hidden" name="expectedStatus" value={status} />
      <div>
        <label htmlFor="action-note" className="block text-sm font-medium text-slate-800">Note <span className="font-normal text-slate-500">(required to cancel)</span></label>
        <textarea id="action-note" name="note" data-testid="action-note" rows={2} maxLength={500} className={`${inputClass} resize-y`} placeholder="What happened, for the history. For example: request sent to the client by email; awaiting a reply." />
      </div>
      <div className="flex flex-wrap gap-2">
        {allowed.map((next) => (
          <button
            key={next} type="submit" name="status" value={next} data-testid={`action-set-${next}`} disabled={pending}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold disabled:opacity-60 ${next === "CANCELLED" ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50" : "bg-teal-700 text-white hover:bg-teal-800"}`}
          >
            {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
            {BUTTONS[next]}
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-600">This records the state of your own follow-up. It does not record an external approval, and it changes no deadline, quota, commitment or budget.</p>
      {state.status === "error" ? (
        <div role="alert" data-testid="action-status-error" data-code={state.error.code} className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <p className="flex items-center gap-1.5 font-semibold"><CircleAlert aria-hidden className="size-4" />{state.error.title}</p>
          <p className="mt-0.5">{state.error.problems?.[0]?.message ?? state.error.message}</p>
        </div>
      ) : null}
      {state.status === "saved" ? (
        <p role="status" data-testid="action-status-saved" className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-950">
          <CircleCheck aria-hidden className="size-4" />Internal status recorded as {state.saved.internalStatus.replace("_", " ").toLowerCase()} by {state.saved.recordedBy} (store revision {state.saved.revision}).
        </p>
      ) : null}
    </form>
  );
}
