import { Bot, FlaskConical, ListTodo, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { CopilotWorkspace, type WorkspaceProject } from "@/components/copilot/CopilotWorkspace";
import { DraftsPanel } from "@/components/copilot/DraftsPanel";
import { InvestigationView } from "@/components/copilot/InvestigationView";
import { ProposalsPanel } from "@/components/copilot/ProposalsPanel";
import { EmptyState, ErrorPanel, PageHeader } from "@/components/ui";
import { aiModeView, investigationLimits } from "@/lib/copilot/config";
import { GUIDED_QUESTIONS } from "@/lib/copilot/guides";
import type { Scope } from "@/lib/copilot/types";
import { toErrorView, type ErrorView } from "@/lib/server/errors";
import { listProjects } from "@/lib/server/fieldwork";
import { changeAvailability } from "@/lib/server/guard";
import { getInvestigation } from "@/lib/server/investigations";
import { csrfTokenFor, getSession } from "@/lib/server/session";

export const metadata: Metadata = { title: "AI Fieldwork Copilot" };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (value: string | string[] | undefined): string => (typeof value === "string" ? value : "");

export default async function CopilotPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const mode = aiModeView();
  const limits = investigationLimits();
  const session = await getSession();
  const csrfToken = session ? csrfTokenFor(session) : null;
  const investigationId = one(params.inv);
  const investigation = investigationId ? getInvestigation(investigationId) : null;

  let projects: WorkspaceProject[] = [];
  let loadError: ErrorView | null = null;
  try {
    const list = await listProjects();
    projects = list.data.projects.filter((p) => p.fieldworkStage !== "COMPLETED").map((p) => ({ projectId: p.projectId, projectName: p.projectName, riskLabel: p.riskLabel }));
  } catch (err) {
    loadError = toErrorView(err);
  }

  // The project being viewed elsewhere arrives in the link: no need to choose it again.
  const requestedProject = one(params.projectId).toUpperCase();
  const guide = GUIDED_QUESTIONS.find((g) => g.id === one(params.guide));
  const initialScope: Scope = investigation ? investigation.scope : one(params.scope) === "project" || requestedProject ? "project" : guide?.scope ?? "portfolio";
  const initialProjectId = investigation?.projectId ?? (projects.some((p) => p.projectId === requestedProject) ? requestedProject : null);
  const initialQuestion = investigation?.question ?? (guide && guide.scope === initialScope ? guide.question : one(params.q).slice(0, limits.maxQuestionChars));

  const availability = investigation && investigation.proposals.length > 0 ? await changeAvailability() : null;
  const returnTo = investigationId ? `/copilot?inv=${encodeURIComponent(investigationId)}` : "/copilot";

  return (
    <div data-testid="copilot-page" className="flex flex-col gap-5">
      <PageHeader
        title="AI Fieldwork Copilot"
        description="Ask about delivery risk across the portfolio or for one project. The copilot reads the fieldwork tools through the Gateway's native MCP endpoint, shows the evidence behind every finding, and can propose an internal follow-up for you to review. It cannot change, send or approve anything."
      >
        <div className="flex flex-wrap items-center gap-2">
          <span data-testid="copilot-mode" data-mode={mode.mode ?? "unconfigured"} title={mode.description} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${mode.mode === "openai" ? "bg-teal-50 text-teal-900 ring-teal-200" : mode.mode === "mock" ? "bg-indigo-50 text-indigo-900 ring-indigo-200" : "bg-red-50 text-red-800 ring-red-200"}`}>
            {mode.mode === "openai" ? <Bot aria-hidden className="size-3.5" /> : <FlaskConical aria-hidden className="size-3.5" />}
            {mode.label}{mode.model ? ` · ${mode.model}` : ""}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-inset ring-slate-300"><ShieldCheck aria-hidden className="size-3.5" />Read-only tools</span>
          <Link href="/actions" data-testid="copilot-actions-link" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><ListTodo aria-hidden className="size-3.5" />Recorded actions</Link>
        </div>
      </PageHeader>

      <p data-testid="copilot-mode-description" className="text-xs text-slate-600">{mode.description}</p>
      {mode.problem ? (
        <div role="alert" data-testid="copilot-mode-problem" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">{mode.problem}</div>
      ) : null}

      {loadError ? (
        <ErrorPanel error={loadError} />
      ) : (
        <CopilotWorkspace
          // A finished investigation resets the form to its own question and scope.
          key={investigation?.investigationId ?? `${initialScope}:${initialProjectId ?? ""}:${initialQuestion}`}
          projects={projects}
          initialScope={initialScope}
          initialProjectId={initialProjectId}
          initialQuestion={initialQuestion}
          mode={mode.mode}
          csrfToken={csrfToken}
          maxQuestionChars={limits.maxQuestionChars}
          disabledReason={mode.configured ? null : "AI mode is not configured, so no investigation can run."}
        />
      )}

      {investigation ? (
        <InvestigationView r={investigation}>
          <DraftsPanel drafts={investigation.drafts} />
          <ProposalsPanel
            investigationId={investigation.investigationId}
            proposals={investigation.proposals}
            evidence={investigation.evidence}
            csrfToken={csrfToken}
            signInHref={`/sign-in?next=${encodeURIComponent(returnTo)}`}
            unavailableReason={availability && !availability.enabled ? availability.reason : null}
          />
        </InvestigationView>
      ) : investigationId ? (
        <div data-testid="investigation-missing">
          <EmptyState title="That investigation is no longer available" message="Investigations are kept in this server's memory for a while and are forgotten when it restarts. Recorded actions are kept in the fieldwork store. Run the investigation again." />
        </div>
      ) : !loadError ? (
        <div data-testid="copilot-empty">
          <EmptyState title="No investigation yet" message="Choose a scope and a guided question, or write your own, then run the investigation. Findings, recovery options, drafts and proposed actions appear here with the evidence behind them." />
        </div>
      ) : null}
    </div>
  );
}
