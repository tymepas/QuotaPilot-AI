import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { formatCount, formatDay, formatPace, formatPct, formatRemaining, UNKNOWN } from "@/lib/format";
import type { ProjectSummary } from "@/lib/schemas";
import { FreshnessBadge, RiskBadge, StageBadge } from "./status";
import { ProgressBar } from "./ui";

const projectHref = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;

function shortfallText(project: ProjectSummary): string {
  if (project.projectedShortfall === null) return UNKNOWN;
  return project.projectedShortfall === 0 ? "None" : formatCount(project.projectedShortfall);
}

function Progress({ project }: { project: ProjectSummary }) {
  return (
    <div className="min-w-28">
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-900">{formatPct(project.completionPct)}</span>
        <span className="text-slate-500">
          {formatCount(project.netValidCompletes)} / {formatCount(project.targetSample)}
        </span>
      </div>
      <ProgressBar pct={project.completionPct} label={`${project.projectName} completion`} />
    </div>
  );
}

/**
 * Prioritised project list: a table from the md breakpoint up, stacked cards below it.
 * Rows arrive already ordered by the backend (risk level, then nearest deadline).
 */
export function ProjectTable({ projects }: { projects: ProjectSummary[] }) {
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table data-testid="project-table" className="w-full min-w-[1000px] border-collapse text-left text-sm">
          <caption className="sr-only">Fieldwork projects in priority order</caption>
          <thead>
            <tr className="border-b border-slate-200 text-xs font-medium uppercase tracking-wide text-slate-500">
              <th scope="col" className="w-10 py-3 pl-5 pr-2 font-medium">#</th>
              <th scope="col" className="w-[21%] min-w-52 px-2.5 py-3 font-medium">Project</th>
              <th scope="col" className="w-[19%] min-w-48 px-2.5 py-3 font-medium">Risk</th>
              <th scope="col" className="px-2.5 py-3 font-medium">Net valid / target</th>
              <th scope="col" className="px-2.5 py-3 text-right font-medium">Outstanding</th>
              <th scope="col" className="px-2.5 py-3 text-right font-medium">Pace: observed / required</th>
              <th scope="col" className="px-2.5 py-3 text-right font-medium">Projected shortfall</th>
              <th scope="col" className="px-2.5 py-3 font-medium">Deadline</th>
              <th scope="col" className="py-3 pl-3 pr-5 font-medium">Data</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {projects.map((project) => (
              <tr key={project.projectId} data-testid={`project-row-${project.projectId}`} className="align-top hover:bg-slate-50">
                <td className="py-3.5 pl-5 pr-2 text-slate-500">{project.priorityRank}</td>
                <td className="px-2.5 py-3.5">
                  <Link href={projectHref(project.projectId)} className="group inline-flex items-start gap-1 font-semibold text-navy-900 hover:text-teal-700">
                    <span>{project.projectName}</span>
                    <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-slate-400 group-hover:text-teal-700" />
                  </Link>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {project.clientName} · {project.market}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono">{project.projectId}</span>
                    <StageBadge stage={project.fieldworkStage} />
                  </div>
                </td>
                <td className="px-2.5 py-3.5">
                  <RiskBadge level={project.riskLevel} label={project.riskLabel} />
                  {project.primaryReason ? <p className="mt-1.5 max-w-64 text-xs leading-snug text-slate-600">{project.primaryReason}</p> : null}
                  <Link
                    href={`${projectHref(project.projectId)}#risk-explanation`}
                    data-testid={`risk-why-${project.projectId}`}
                    aria-label={`Why ${project.projectId} is ${project.riskLabel.toLowerCase()}`}
                    prefetch={false}
                    className="mt-1 inline-block text-xs font-semibold text-teal-700 hover:text-teal-800"
                  >
                    Why {project.riskLabel.toLowerCase()}?
                  </Link>
                </td>
                <td className="px-2.5 py-3.5"><Progress project={project} /></td>
                <td data-testid="cell-outstanding" className="px-2.5 py-3.5 text-right font-medium text-slate-900">{formatCount(project.remainingSample)}</td>
                <td className="whitespace-nowrap px-2.5 py-3.5 text-right text-slate-700">
                  <span data-testid="cell-observed-pace" className="font-medium text-slate-900">{formatPace(project.observedPerDay)}</span>
                  <span className="text-slate-400"> / </span>
                  <span data-testid="cell-required-pace">{formatPace(project.requiredPerDay)}</span>
                </td>
                <td data-testid="cell-shortfall" className="px-2.5 py-3.5 text-right font-medium text-slate-900">{shortfallText(project)}</td>
                <td className="whitespace-nowrap px-2.5 py-3.5 text-slate-700">
                  <div>{formatDay(project.deadlineAt)}</div>
                  <div className="text-xs text-slate-500">
                    {project.fieldworkStage === "COMPLETED" ? "Fieldwork closed" : formatRemaining(project.remainingDays, project.deadlinePassed)}
                  </div>
                </td>
                <td className="py-3.5 pl-2.5 pr-5"><FreshnessBadge stacked status={project.freshnessStatus} ageHours={project.freshnessAgeHours} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul data-testid="project-cards" className="divide-y divide-slate-100 md:hidden">
        {projects.map((project) => (
          <li key={project.projectId} data-testid={`project-card-${project.projectId}`}>
            <Link href={projectHref(project.projectId)} className="block px-4 py-4 hover:bg-slate-50">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-navy-900">{project.projectName}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    <span className="font-mono">{project.projectId}</span> · {project.clientName} · {project.market}
                  </p>
                </div>
                <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-slate-400" />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <RiskBadge level={project.riskLevel} label={project.riskLabel} />
                <StageBadge stage={project.fieldworkStage} />
                <FreshnessBadge status={project.freshnessStatus} ageHours={project.freshnessAgeHours} />
              </div>
              {project.primaryReason ? <p className="mt-2 text-xs leading-snug text-slate-600">{project.primaryReason}</p> : null}
              <div className="mt-3"><Progress project={project} /></div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <dt className="text-slate-500">Outstanding</dt>
                  <dd className="font-semibold text-slate-900">{formatCount(project.remainingSample)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Proj. shortfall</dt>
                  <dd className="font-semibold text-slate-900">{shortfallText(project)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Deadline</dt>
                  <dd className="font-semibold text-slate-900">{formatDay(project.deadlineAt)}</dd>
                </div>
              </dl>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
