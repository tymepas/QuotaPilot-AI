import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ProjectTabs, type ProjectView } from "@/components/analytics/common";
import { CopilotLink } from "@/components/copilot/CopilotLink";
import { cellAlertsFrom, RiskExplainer, type CellAlert } from "@/components/RiskExplainer";
import { RiskBadge, StageBadge } from "@/components/status";
import { ErrorPanel, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { BackendError, toErrorView, type ErrorView } from "@/lib/server/errors";
import type { RiskLevel, RiskReason, Stage } from "@/lib/schemas";

/** The guided copilot question that fits each analytical view. */
const COPILOT_GUIDE: Partial<Record<ProjectView, { guide: string; label: string }>> = {
  performance: { guide: "project-incidence", label: "Ask the copilot about incidence" },
  quotas: { guide: "project-aggregate", label: "Ask the copilot about quota delivery" },
  vendors: { guide: "recovery-commitments", label: "Ask the copilot about vendor commitments" },
  quality: { guide: "project-quality", label: "Ask the copilot about rejections" },
  recovery: { guide: "recovery-options", label: "Ask the copilot about recovery options" },
};

export type Loaded<T> = { ok: true; data: T } | { ok: false; notFound: boolean; error: ErrorView };

/** Runs the page's backend calls and turns an unknown project into a 404 and anything else into an error view. */
export async function loadProject<T>(work: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (err) {
    const missing = err instanceof BackendError && (err.code === "NOT_FOUND" || err.code === "INVALID_INPUT");
    return { ok: false, notFound: missing, error: toErrorView(err) };
  }
}

export interface FrameProject {
  projectId: string;
  projectName: string;
  fieldworkStage: Stage;
  referenceTime: string;
  /** With its reasons the badge explains itself; without them it stays a plain, non-interactive badge. */
  risk?: { level: RiskLevel; label: string; reasons?: RiskReason[] } | null;
  /** Hard quota cells the backend assessed on their own, when the view has them. */
  cellAlerts?: CellAlert[];
}

const back = (
  <Link href="/projects" className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800">
    <ArrowLeft aria-hidden className="size-3.5" />
    Project Monitoring
  </Link>
);

/** Header and tab navigation shared by a project's analytical views. */
export function ProjectFrame({ project, view, title, description, children }: { project: FrameProject; view: ProjectView; title: string; description: ReactNode; children: ReactNode }) {
  return (
    <div data-testid={`project-${view}`} data-project-id={project.projectId} className="flex flex-col gap-5">
      <PageHeader
        eyebrow={back}
        title={project.projectName}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span data-testid="detail-project-id" className="font-mono text-slate-700">{project.projectId}</span>
            <span>· Figures as of {formatDateTime(project.referenceTime)}</span>
          </span>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <StageBadge stage={project.fieldworkStage} />
          {project.risk?.reasons ? (
            <RiskExplainer
              level={project.risk.level} label={project.risk.label} reasons={project.risk.reasons}
              cellAlerts={cellAlertsFrom(project.cellAlerts ?? [])} moreHref={`/projects/${encodeURIComponent(project.projectId)}#risk-explanation`}
            />
          ) : project.risk ? <RiskBadge level={project.risk.level} label={project.risk.label} /> : null}
        </div>
      </PageHeader>
      <ProjectTabs projectId={project.projectId} active={view} />
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-navy-900">{title}</h2>
          <p className="mt-0.5 max-w-4xl text-sm text-slate-600">{description}</p>
        </div>
        {/* The copilot opens on the project being viewed, with a question that fits this view. */}
        {project.fieldworkStage !== "COMPLETED" && COPILOT_GUIDE[view] ? (
          <CopilotLink projectId={project.projectId} guide={COPILOT_GUIDE[view]!.guide} label={COPILOT_GUIDE[view]!.label} />
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** The failure states of a project view: 404 for an unknown project, the error panel otherwise. */
export function ProjectFailure({ result, title }: { result: { notFound: boolean; error: ErrorView }; title: string }) {
  if (result.notFound) notFound();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={back} title={title} />
      <ErrorPanel error={result.error} />
    </div>
  );
}
