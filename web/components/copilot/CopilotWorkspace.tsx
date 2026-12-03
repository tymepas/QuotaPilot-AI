"use client";

// The copilot's question form and its live progress view.
//
// Progress shows what the application has actually done: the native MCP tool calls it has
// recorded, with their real status and duration. It does not show, and has no access to, a
// model's reasoning.

import { CircleAlert, CircleCheck, CircleSlash, Loader2, Play, ShieldAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { investigationProgressAction, startInvestigationAction } from "@/app/copilot/actions";
import { inputClass } from "@/components/forms";
import { START_IDLE } from "@/lib/copilot/flow";
import { GUIDED_QUESTIONS } from "@/lib/copilot/guides";
import type { InvestigationProgress, Scope } from "@/lib/copilot/types";

export interface WorkspaceProject { projectId: string; projectName: string; riskLabel: string }

interface Props {
  projects: WorkspaceProject[];
  initialScope: Scope;
  initialProjectId: string | null;
  initialQuestion: string;
  mode: "mock" | "openai" | null;
  /** Present when an operator is signed in. Required to start a live investigation. */
  csrfToken: string | null;
  maxQuestionChars: number;
  disabledReason: string | null;
}

const STATUS_ICON = { OK: CircleCheck, RUNNING: Loader2, DENIED: ShieldAlert } as const;

function ProgressView({ progress }: { progress: InvestigationProgress | null }) {
  return (
    <div data-testid="copilot-progress" data-state={progress?.state ?? "STARTING"} role="status" aria-live="polite" className="rounded-xl border border-teal-200 bg-teal-50/60 p-4">
      <div className="flex items-center gap-2 text-sm font-semibold text-teal-900">
        <Loader2 aria-hidden className="size-4 animate-spin" />
        <span data-testid="copilot-progress-phase">{progress?.phase ?? "Starting the investigation"}</span>
        {progress ? <span className="font-normal text-teal-800">· {(progress.elapsedMs / 1000).toFixed(1)} s</span> : null}
      </div>
      <p className="mt-1 text-xs text-teal-900/80">Each line below is a tool call the application made and recorded. Nothing here is a model&apos;s reasoning.</p>
      <ol className="mt-3 flex flex-col gap-1.5">
        {(progress?.events ?? []).map((event) => {
          const Icon = STATUS_ICON[event.status as keyof typeof STATUS_ICON] ?? (event.status === "OK" ? CircleCheck : CircleAlert);
          return (
            <li key={event.seq} data-testid="progress-event" data-tool={event.tool} data-status={event.status} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-700">
              <Icon aria-hidden className={`size-3.5 shrink-0 ${event.status === "RUNNING" ? "animate-spin text-teal-700" : event.status === "OK" ? "text-emerald-700" : "text-amber-700"}`} />
              <span className="font-medium text-slate-900">{event.activity}</span>
              <span className="font-mono text-[11px] text-slate-500">{event.tool}</span>
              <span className="text-slate-500">{event.status === "RUNNING" ? "running" : `${event.status === "OK" ? "done" : event.status.toLowerCase().replaceAll("_", " ")}${event.durationMs !== null ? ` · ${event.durationMs} ms` : ""}`}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function CopilotWorkspace({ projects, initialScope, initialProjectId, initialQuestion, mode, csrfToken, maxQuestionChars, disabledReason }: Props) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(startInvestigationAction, START_IDLE);
  const [scope, setScope] = useState<Scope>(initialScope);
  const [projectId, setProjectId] = useState(initialProjectId ?? projects[0]?.projectId ?? "");
  const [question, setQuestion] = useState(initialQuestion);
  const [progress, setProgress] = useState<InvestigationProgress | null>(null);
  const [lost, setLost] = useState(false);
  const polling = useRef(false);
  const startedId = state.status === "started" ? state.investigationId : null;

  useEffect(() => {
    if (!startedId) return;
    let cancelled = false;
    polling.current = true;
    const poll = async () => {
      while (!cancelled) {
        let next: InvestigationProgress;
        try {
          next = await investigationProgressAction(startedId);
        } catch {
          if (!cancelled) setLost(true);
          return;
        }
        if (cancelled) return;
        setProgress(next);
        if (next.state === "DONE") {
          router.push(`/copilot?inv=${encodeURIComponent(startedId)}`);
          return;
        }
        if (next.state === "UNKNOWN") { setLost(true); return; }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    };
    void poll();
    return () => { cancelled = true; polling.current = false; };
  }, [startedId, router]);

  const running = pending || (startedId !== null && !lost);
  const guides = GUIDED_QUESTIONS.filter((g) => g.scope === scope);
  const groups = [...new Set(guides.map((g) => g.group))];
  const liveNeedsOperator = mode === "openai" && !csrfToken;
  const blocked = disabledReason ?? (liveNeedsOperator ? "Live AI mode makes paid model requests, so it needs a signed-in operator. Sign in, then run the investigation." : null);

  return (
    <section data-testid="copilot-workspace" aria-label="Start an investigation" className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-5">
      <form action={formAction} className="flex flex-col gap-4">
        {csrfToken ? <input type="hidden" name="csrf" value={csrfToken} /> : null}
        <input type="hidden" name="scope" value={scope} />
        <div className="grid gap-4 md:grid-cols-[auto_1fr]">
          <fieldset className="min-w-0">
            <legend className="text-sm font-medium text-slate-800">Investigation scope</legend>
            <div className="mt-1 inline-flex rounded-lg border border-slate-300 p-0.5" role="radiogroup" aria-label="Investigation scope">
              {(["portfolio", "project"] as const).map((value) => (
                <button
                  key={value} type="button" role="radio" aria-checked={scope === value} data-testid={`copilot-scope-${value}`} disabled={running}
                  onClick={() => { setScope(value); setQuestion(""); }}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${scope === value ? "bg-navy-900 text-white" : "text-slate-700 hover:bg-slate-100"}`}
                >
                  {value === "portfolio" ? "Portfolio" : "One project"}
                </button>
              ))}
            </div>
          </fieldset>
          {scope === "project" ? (
            <div className="min-w-0">
              <label htmlFor="copilot-project" className="block text-sm font-medium text-slate-800">Project</label>
              <select id="copilot-project" name="projectId" data-testid="copilot-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} disabled={running} className={inputClass}>
                {projects.map((p) => <option key={p.projectId} value={p.projectId}>{p.projectId} · {p.projectName} · {p.riskLabel}</option>)}
              </select>
            </div>
          ) : <input type="hidden" name="projectId" value="" />}
        </div>

        <div>
          <p className="text-sm font-medium text-slate-800">Guided questions</p>
          <div className="mt-2 flex flex-col gap-2">
            {groups.map((group) => (
              <div key={group} className="flex flex-wrap items-center gap-1.5">
                <span className="w-20 shrink-0 text-xs font-semibold uppercase tracking-wide text-slate-500">{group}</span>
                {guides.filter((g) => g.group === group).map((g) => (
                  <button
                    key={g.id} type="button" data-testid="guided-question" data-question-id={g.id} disabled={running} aria-pressed={question === g.question}
                    onClick={() => setQuestion(g.question)}
                    className={`rounded-full border px-2.5 py-1 text-left text-xs font-medium ${question === g.question ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-300 text-slate-700 hover:border-teal-500 hover:bg-teal-50/60"}`}
                  >
                    {g.question}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="copilot-question" className="block text-sm font-medium text-slate-800">Question</label>
          <textarea
            id="copilot-question" name="question" data-testid="copilot-question" rows={2} required maxLength={maxQuestionChars} value={question} disabled={running}
            onChange={(e) => setQuestion(e.target.value)} placeholder="Choose a guided question above, or write your own."
            className={`${inputClass} resize-y`} aria-describedby="copilot-question-hint"
          />
          <p id="copilot-question-hint" className="mt-1 text-xs text-slate-500">
            The copilot answers from the fieldwork tools&apos; evidence only. It reads; it cannot change, send or approve anything.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit" data-testid="copilot-run" disabled={running || blocked !== null || question.trim().length < 3 || (scope === "project" && !projectId)}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {running ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Play aria-hidden className="size-4" />}
            {running ? "Investigating" : "Run investigation"}
          </button>
          {blocked ? <p data-testid="copilot-blocked" className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-900"><CircleSlash aria-hidden className="size-3.5" />{blocked}</p> : null}
        </div>
      </form>

      {state.status === "error" ? (
        <div role="alert" data-testid="copilot-start-error" data-code={state.error.code} className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <p className="font-semibold">{state.error.title}</p>
          <p className="mt-0.5">{state.error.message}</p>
        </div>
      ) : null}
      {lost ? (
        <div role="alert" data-testid="copilot-lost" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          The investigation is no longer available on this server. Run it again.
        </div>
      ) : null}
      {running && !lost ? <div className="mt-4"><ProgressView progress={progress} /></div> : null}
    </section>
  );
}
