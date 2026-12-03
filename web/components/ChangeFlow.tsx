"use client";

// The two-step shape of every data change: preview, then confirm.
//
//   1. "Preview" sends the form to the backend, which validates it and calculates what the
//      change WOULD do on a throw-away copy. Nothing is saved.
//   2. "Confirm and save" sends exactly the previewed data again, with the token the server
//      issued for that preview. The server refuses anything that is not what was previewed,
//      authorises the rest for the signed-in operator, and the backend saves it atomically.
//
// Every figure shown here was calculated by the backend.

import { CircleAlert, CircleCheck, Info, LoaderCircle, LockKeyhole, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatCount, formatDateTime, formatPace, formatPct, STAGE_LABELS } from "@/lib/format";
import { IDLE, type FlowError, type FlowState } from "@/lib/flow";
import type { ImpactSummary, Preview, Problem, Saved } from "@/lib/schemas";
import { primaryButton, secondaryButton } from "./forms";
import { FreshnessBadge, RiskBadge } from "./status";

type Action = (previous: FlowState, form: FormData) => Promise<FlowState>;

const projectHref = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;

export function ProblemList({ problems, total, tone }: { problems: Problem[]; total: number; tone: "error" | "warning" }) {
  if (problems.length === 0) return null;
  const hasRows = problems.some((problem) => problem.row !== null && problem.row !== undefined);
  const style = tone === "error" ? "border-red-200 bg-red-50" : "border-amber-200 bg-amber-50";
  return (
    <div data-testid={tone === "error" ? "problem-list" : "warning-list"} className={`overflow-x-auto rounded-lg border ${style}`}>
      <table className="w-full min-w-[480px] border-collapse text-left text-sm">
        <caption className="px-3 pt-2 text-left text-xs font-semibold text-slate-800">
          {tone === "error" ? `${formatCount(total)} problem${total === 1 ? "" : "s"} to fix` : `${formatCount(total)} warning${total === 1 ? "" : "s"}`}
          {total > problems.length ? ` (first ${formatCount(problems.length)} shown)` : ""}
        </caption>
        <thead>
          <tr className="text-xs font-medium text-slate-600">
            {hasRows ? <th scope="col" className="px-3 py-1.5 font-medium">Row</th> : null}
            <th scope="col" className="px-3 py-1.5 font-medium">Field</th>
            <th scope="col" className="px-3 py-1.5 font-medium">What is wrong</th>
          </tr>
        </thead>
        <tbody>
          {problems.map((problem, index) => (
            <tr key={`${problem.row ?? ""}-${problem.field ?? ""}-${problem.code}-${index}`} data-problem-code={problem.code} className="border-t border-black/5 align-top">
              {hasRows ? <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs text-slate-700">{problem.row ?? "—"}</td> : null}
              <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs text-slate-700">{problem.field ?? "—"}</td>
              <td className="px-3 py-1.5 text-slate-800">{problem.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ImpactCell({ summary }: { summary: ImpactSummary | null }) {
  if (!summary) return <p className="text-sm text-slate-500">Not registered yet</p>;
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <RiskBadge level={summary.riskLevel} label={summary.riskLabel} />
        <FreshnessBadge status={summary.freshnessStatus} ageHours={null} hideAge />
      </div>
      <p className="text-slate-700">
        <span className="font-semibold text-slate-900">{formatCount(summary.netValidCompletes)}</span> of {formatCount(summary.targetSample)} net valid
        {" "}(<span>{formatPct(summary.completionPct)}</span>) · {formatCount(summary.remainingSample)} outstanding
      </p>
      <p className="text-xs text-slate-600">
        {STAGE_LABELS[summary.fieldworkStage] ?? summary.fieldworkStage} · rejection rate {formatPct(summary.rejectionRatePct)}
        {" "}· pace {formatPace(summary.observedPerDay)} against {formatPace(summary.requiredPerDay)} required
      </p>
      <p className="text-xs text-slate-600">Latest snapshot {formatDateTime(summary.latestSnapshotAt)}</p>
      {summary.primaryReason ? <p className="text-xs text-slate-600">{summary.primaryReason}</p> : null}
    </div>
  );
}

/** Before and after, per affected project, as recalculated by the backend. */
function ImpactTable({ impact, tense }: { impact: Preview["impact"]; tense: "would" | "did" }) {
  if (impact.length === 0) return null;
  return (
    <div data-testid="impact" className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full min-w-[640px] border-collapse text-left">
        <caption className="px-3 pt-2 text-left text-xs font-semibold text-slate-800">
          {tense === "would" ? "What this would change, recalculated by the backend" : "What changed, recalculated by the backend"}
        </caption>
        <thead>
          <tr className="text-xs font-medium text-slate-600">
            <th scope="col" className="px-3 py-1.5 font-medium">Project</th>
            <th scope="col" className="px-3 py-1.5 font-medium">Before</th>
            <th scope="col" className="px-3 py-1.5 font-medium">After</th>
          </tr>
        </thead>
        <tbody>
          {impact.map((item) => (
            <tr key={item.projectId} data-testid={`impact-${item.projectId}`} className="border-t border-slate-100 align-top">
              <th scope="row" className="whitespace-nowrap px-3 py-2 font-mono text-xs font-medium text-slate-800">{item.projectId}</th>
              <td className="px-3 py-2" data-testid="impact-before"><ImpactCell summary={item.before} /></td>
              <td className="px-3 py-2" data-testid="impact-after"><ImpactCell summary={item.after} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function countsText(counts: Preview["counts"]): string {
  const parts = [
    counts.created ? `${formatCount(counts.created)} new` : null,
    counts.updated ? `${formatCount(counts.updated)} updated` : null,
    counts.corrected ? `${formatCount(counts.corrected)} corrected` : null,
    counts.unchanged ? `${formatCount(counts.unchanged)} already recorded (unchanged)` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "No records";
}

function PreviewPanel({ preview }: { preview: Preview }) {
  const already = preview.alreadyImported ?? null;
  return (
    <section
      aria-label="Preview"
      data-testid="preview-panel"
      data-valid={preview.valid ? "true" : "false"}
      data-changes-nothing={preview.changesNothing ? "true" : "false"}
      className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex items-start gap-3">
        {preview.valid
          ? <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-emerald-700" />
          : <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-red-700" />}
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">
            {preview.valid ? "Preview: this can be saved" : "Preview: this cannot be saved yet"}
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            <span className="font-medium text-slate-800">Nothing has been saved.</span>{" "}
            {preview.rowCount !== undefined ? `${formatCount(preview.rowCount)} data row${preview.rowCount === 1 ? "" : "s"} read. ` : ""}
            {preview.valid ? <span data-testid="preview-counts">{countsText(preview.counts)}.</span> : "Fix the problems below, then preview again. A file or form with any problem saves nothing."}
          </p>
        </div>
      </div>

      {already ? (
        <p data-testid="already-imported" className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            This exact file was already imported on {formatDateTime(already.importedAt)} by {already.importedBy} ({countsText(already.counts)}).
            Importing it again changes nothing.
          </span>
        </p>
      ) : null}
      {preview.valid && preview.changesNothing && !already ? (
        <p data-testid="changes-nothing" className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>Everything here is already recorded with the same values. Saving it changes nothing.</span>
        </p>
      ) : null}

      <ProblemList problems={preview.errors} total={preview.errorCount} tone="error" />
      <ProblemList problems={preview.warnings} total={preview.warningCount} tone="warning" />
      <ImpactTable impact={preview.impact} tense="would" />
    </section>
  );
}

export function FlowErrorPanel({ error }: { error: FlowError }) {
  return (
    <div role="alert" data-testid="flow-error" data-error-code={error.code} className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-5">
      <div className="flex items-start gap-3">
        <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-red-700" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-red-900">{error.title}</h2>
          <p className="mt-1 text-sm text-red-800">{error.message}</p>
          <p className="mt-2 font-mono text-xs text-red-700">Code: {error.code}</p>
          {error.signInRequired ? (
            <p className="mt-2 text-sm"><Link href="/sign-in" className="font-semibold text-red-900 underline">Sign in</Link></p>
          ) : null}
        </div>
      </div>
      {error.problems ? <ProblemList problems={error.problems} total={error.problemCount ?? error.problems.length} tone="error" /> : null}
    </div>
  );
}

export function SavedPanel({ saved, children }: { saved: Saved; children?: ReactNode }) {
  return (
    <section
      role="status"
      aria-label="Saved"
      data-testid="saved-panel"
      data-event-id={saved.eventId}
      data-changes-nothing={saved.changesNothing ? "true" : "false"}
      className="flex flex-col gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5"
    >
      <div className="flex items-start gap-3">
        <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-emerald-700" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-emerald-900">
            {saved.changesNothing ? "Already recorded: nothing changed" : "Saved"}
          </h2>
          <p className="mt-0.5 text-sm text-emerald-900">
            <span data-testid="saved-counts">{countsText(saved.counts)}</span>. Recorded {formatDateTime(saved.recordedAt)} by{" "}
            <span data-testid="saved-by" className="font-medium">{saved.recordedBy}</span>.
          </p>
          <p className="mt-1 font-mono text-xs text-emerald-800">Audit event {saved.eventId}</p>
        </div>
      </div>
      <ProblemList problems={saved.warnings} total={saved.warnings.length} tone="warning" />
      <div className="rounded-lg bg-white"><ImpactTable impact={saved.impact} tense="did" /></div>
      <div className="flex flex-wrap gap-3 text-sm">
        {saved.projectIds.slice(0, 8).map((projectId) => (
          <Link key={projectId} href={projectHref(projectId)} data-testid={`saved-link-${projectId}`} className="font-semibold text-teal-800 underline">
            Open {projectId}
          </Link>
        ))}
        <Link href="/" className="font-semibold text-teal-800 underline">Command Centre</Link>
        {children}
      </div>
    </section>
  );
}

function Busy({ label }: { label: string }) {
  return (
    <>
      <LoaderCircle aria-hidden className="size-4 animate-spin" />
      {label}
    </>
  );
}

/** The confirm step for one preview. Remounted for each new preview, so its state starts clean. */
function ConfirmStep({ args, previewToken, action, csrfToken, changesEnabled, changesNote, confirmLabel, onSaved }: {
  args: string[];
  /** Issued by the server for this preview. The server checks it; the browser only carries it. */
  previewToken: string;
  action: Action;
  csrfToken: string;
  changesEnabled: boolean;
  changesNote: string | null;
  confirmLabel: string;
  onSaved: (saved: Saved) => void;
}) {
  const [state, dispatch, pending] = useActionState(async (previous: FlowState, form: FormData) => {
    const next = await action(previous, form);
    if (next.status === "saved") onSaved(next.saved);
    return next;
  }, IDLE);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => dispatch(form));
  }

  if (state.status === "saved") return null;
  return (
    <div className="flex flex-col gap-3">
      {state.status === "error" ? <FlowErrorPanel error={state.error} /> : null}
      {!changesEnabled ? (
        <p data-testid="changes-disabled" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <LockKeyhole aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span><span className="font-semibold">Saving is not available.</span> {changesNote}</span>
        </p>
      ) : null}
      <form onSubmit={submit} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="csrf" value={csrfToken} />
        <input type="hidden" name="previewToken" value={previewToken} />
        {args.map((arg, index) => <input key={index} type="hidden" name={`arg${index}`} value={arg} />)}
        <button type="submit" data-testid="confirm-button" disabled={!changesEnabled || pending} aria-busy={pending} className={primaryButton}>
          {pending ? <Busy label="Saving…" /> : confirmLabel}
        </button>
        <p className="text-xs text-slate-500">Saves exactly what was previewed, as one change, under your operator ID.</p>
      </form>
    </div>
  );
}

export function ChangeFlow({
  previewAction, confirmAction, csrfToken, changesEnabled, changesNote, previewLabel = "Preview", confirmLabel = "Confirm and save", children, savedExtra,
}: {
  previewAction: Action;
  confirmAction: Action;
  csrfToken: string;
  changesEnabled: boolean;
  changesNote: string | null;
  previewLabel?: string;
  confirmLabel?: string;
  /** The form's fields. */
  children: ReactNode;
  /** Extra links shown after a successful save. */
  savedExtra?: ReactNode;
}) {
  const [state, dispatch, pending] = useActionState(previewAction, IDLE);
  const [generation, setGeneration] = useState(0);
  const [edited, setEdited] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Editors inside the form announce structural edits (a row added or removed) with this event.
  useEffect(() => {
    const form = formRef.current;
    if (!form) return undefined;
    const onEdited = () => setEdited(true);
    form.addEventListener("qp:edited", onEdited);
    return () => form.removeEventListener("qp:edited", onEdited);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setEdited(false);
    setSaved(null);
    setGeneration((value) => value + 1);
    startTransition(() => dispatch(form));
  }

  return (
    <div className="flex flex-col gap-5">
      <form ref={formRef} onSubmit={submit} onChange={() => setEdited(true)} data-testid="change-form" className="flex flex-col gap-5">
        <input type="hidden" name="csrf" value={csrfToken} />
        {children}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" data-testid="preview-button" disabled={pending} aria-busy={pending} className={state.status === "preview" && !edited ? secondaryButton : primaryButton}>
            {pending ? <Busy label="Checking with the backend…" /> : previewLabel}
          </button>
          <p className="text-xs text-slate-500">A preview validates and recalculates in the backend. It saves nothing.</p>
        </div>
      </form>

      <div aria-live="polite" className="flex flex-col gap-5">
        {pending ? null : saved ? (
          <SavedPanel saved={saved}>{savedExtra}</SavedPanel>
        ) : state.status === "error" ? (
          <FlowErrorPanel error={state.error} />
        ) : state.status === "preview" ? (
          <>
            <PreviewPanel preview={state.preview} />
            {edited ? (
              <p data-testid="preview-stale" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>The form changed after this preview. Preview again before saving.</span>
              </p>
            ) : state.preview.valid && state.token ? (
              <ConfirmStep
                key={generation}
                args={state.args}
                previewToken={state.token}
                action={confirmAction}
                csrfToken={csrfToken}
                changesEnabled={changesEnabled}
                changesNote={changesNote}
                confirmLabel={confirmLabel}
                onSaved={setSaved}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * A small form that records one decision directly (no preview step).
 * Used for the soft launch decision and the fieldwork stage record.
 */
export function DirectForm({ action, csrfToken, changesEnabled, changesNote, submitLabel, children, testId }: {
  action: Action;
  csrfToken: string;
  changesEnabled: boolean;
  changesNote: string | null;
  submitLabel: string;
  children: ReactNode;
  testId: string;
}) {
  const [state, dispatch, pending] = useActionState(action, IDLE);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => dispatch(form));
  }

  return (
    <div data-testid={testId} className="flex flex-col gap-3">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <input type="hidden" name="csrf" value={csrfToken} />
        {children}
        <div>
          <button type="submit" data-testid={`${testId}-submit`} disabled={!changesEnabled || pending} aria-busy={pending} className={primaryButton}>
            {pending ? <Busy label="Saving…" /> : submitLabel}
          </button>
        </div>
        {!changesEnabled ? (
          <p data-testid="changes-disabled" className="flex items-start gap-2 text-xs text-amber-900">
            <LockKeyhole aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span><span className="font-semibold">Saving is not available.</span> {changesNote}</span>
          </p>
        ) : null}
      </form>
      <div aria-live="polite">
        {pending ? null : state.status === "error" ? <FlowErrorPanel error={state.error} />
          : state.status === "saved" ? (
            <p role="status" data-testid={`${testId}-saved`} className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>Recorded {formatDateTime(state.saved.recordedAt)} by {state.saved.recordedBy}. Audit event <span className="font-mono text-xs">{state.saved.eventId}</span>.</span>
            </p>
          ) : null}
      </div>
    </div>
  );
}
