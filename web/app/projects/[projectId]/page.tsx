import { ArrowLeft, Info } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeliveryTrendChart } from "@/components/DeliveryTrendChart";
import { FreshnessBadge, RiskBadge, StageBadge } from "@/components/status";
import { Card, CardHeader, EmptyState, ErrorPanel, Metric, PageHeader, ProgressBar } from "@/components/ui";
import {
  formatCount, formatDateTime, formatDecimal, formatPace, formatPct, formatRemaining, UNKNOWN,
} from "@/lib/format";
import { BackendError, toErrorView, type ErrorView } from "@/lib/server/errors";
import { getProjectDetails, getProjectSnapshots } from "@/lib/server/fieldwork";
import type { Performance, Project, RiskReason, Snapshot } from "@/lib/schemas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Project" };

type Loaded =
  | { ok: true; project: Project; performance: Performance; snapshots: Snapshot[] }
  | { ok: false; notFound: boolean; error: ErrorView };

async function load(projectId: string): Promise<Loaded> {
  try {
    const [details, history] = await Promise.all([getProjectDetails(projectId), getProjectSnapshots(projectId)]);
    return { ok: true, project: details.data.project, performance: details.data.performance, snapshots: history.data.snapshots };
  } catch (err) {
    const missing = err instanceof BackendError && (err.code === "NOT_FOUND" || err.code === "INVALID_INPUT");
    return { ok: false, notFound: missing, error: toErrorView(err) };
  }
}

const SEVERITY_STYLE: Record<RiskReason["severity"], string> = {
  CRITICAL: "border-red-200 bg-red-50 text-red-900",
  AT_RISK: "border-orange-200 bg-orange-50 text-orange-900",
  WATCH: "border-amber-200 bg-amber-50 text-amber-900",
  INFO: "border-slate-200 bg-slate-50 text-slate-700",
};

const signed = (value: number | null) => (value === null ? UNKNOWN : `${value > 0 ? "+" : ""}${formatCount(value)}`);

const backLink = (
  <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800">
    <ArrowLeft aria-hidden className="size-3.5" />
    Command Centre
  </Link>
);

export default async function ProjectDetailPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const result = await load(decodeURIComponent(projectId));

  if (!result.ok) {
    if (result.notFound) notFound();
    return (
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={backLink} title="Project" />
        <ErrorPanel error={result.error} />
      </div>
    );
  }

  const { project, performance, snapshots } = result;
  const { observed, pace, projection, schedule, freshness, incidence, quota, risk } = performance;
  const closed = project.fieldworkStage === "COMPLETED";
  const hasProjection = projection.kind === "BASELINE_CONSTANT_PACE";

  return (
    <div data-testid="project-detail" data-project-id={project.projectId} className="flex flex-col gap-6">
      <PageHeader
        eyebrow={backLink}
        title={project.projectName}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span data-testid="detail-project-id" className="font-mono text-slate-700">{project.projectId}</span>
            <span>· {project.clientName}</span>
            <span>· {project.market}</span>
            <span>· {project.audience}</span>
          </span>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <StageBadge stage={project.fieldworkStage} />
          <FreshnessBadge status={freshness.status} ageHours={freshness.ageHours} />
          <RiskBadge level={risk.level} label={risk.label} />
        </div>
      </PageHeader>

      <Card>
        <CardHeader
          title="Why this risk level"
          description={`Every rule that fired, from the transparent rule set ${risk.rulesVersion}. Thresholds are provisional project settings.`}
        />
        <ul data-testid="risk-reasons" className="flex flex-col gap-2 p-5">
          {risk.reasons.map((reason) => (
            <li key={reason.code} data-reason={reason.code} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${SEVERITY_STYLE[reason.severity]}`}>
              <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                {reason.message}
                {reason.provisional ? <span className="ml-1.5 rounded border border-current px-1 py-px text-[10px] font-semibold uppercase tracking-wide">Provisional rule</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Observed delivery" description={`From the latest snapshot, ${formatDateTime(observed.asOf)}.`} />
          <div className="p-5">
            <div className="mb-4">
              <div className="mb-1.5 flex items-baseline justify-between text-sm">
                <span className="font-semibold text-navy-900" data-testid="detail-completion">{formatPct(observed.completionPct)} complete</span>
                <span className="text-slate-500">{formatCount(observed.netValidCompletes)} of {formatCount(observed.targetSample)} net valid</span>
              </div>
              <ProgressBar pct={observed.completionPct} label="Completion" />
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Metric label="Net valid completes" value={formatCount(observed.netValidCompletes)} testId="detail-net-valid" />
              <Metric label="Remaining sample" value={formatCount(observed.remainingSample)} testId="detail-remaining"
                hint={observed.overDelivery ? `${formatCount(observed.overDelivery)} over target` : undefined} />
              <Metric label="Gross completes" value={formatCount(observed.grossCompletes)} testId="detail-gross" />
              <Metric label="Confirmed rejections" value={formatCount(observed.rejectedCompletes)} testId="detail-rejected"
                hint={<>Rejection rate <span data-testid="detail-rejection-rate">{formatPct(observed.rejectionRatePct)}</span></>} />
              <Metric label="Target sample" value={formatCount(observed.targetSample)} testId="detail-target" />
              <Metric label="Starts" value={formatCount(observed.starts)} />
              <Metric label="Median LOI" value={observed.medianLoiMinutes === null ? "Not reported" : `${formatDecimal(observed.medianLoiMinutes)} min`}
                hint={`Expected ${formatDecimal(observed.expectedLoiMinutes)} min`} testId="detail-loi" />
              <Metric label="Snapshots" value={formatCount(observed.snapshotCount)} />
            </dl>
          </div>
        </Card>

        <Card>
          <CardHeader title="Pace and baseline projection" description="Projection is an illustrative constant-pace estimate, not a guarantee." />
          <div className="p-5">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
              <Metric label="Time remaining" value={closed ? "Closed" : formatRemaining(schedule.remainingDays, schedule.deadlinePassed)}
                hint={`Deadline ${formatDateTime(schedule.deadlineAt)}`} testId="detail-remaining-time" />
              <Metric label="Required pace" value={formatPace(pace.requiredPerDay)} hint="Net valid per day to reach target" testId="detail-required-pace" />
              <Metric label="Observed pace" value={formatPace(pace.observedPerDay)}
                hint={pace.observedElapsedHours === null ? "Needs two snapshots" : `Net change ${signed(pace.observedNetChange)} over ${formatDecimal(pace.observedElapsedHours)} h`}
                testId="detail-observed-pace" />
              <Metric label="Projected shortfall" value={hasProjection ? formatCount(projection.projectedShortfall) : UNKNOWN}
                hint={hasProjection ? `Projected ${formatCount(projection.projectedNetAtDeadline)} net valid at deadline` : "No projection"}
                testId="detail-shortfall" />
            </dl>
            <ul className="mt-4 list-disc space-y-1 pl-4 text-xs text-slate-500">
              {projection.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}
            </ul>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Recent delivery trend" description="Cumulative gross and net valid completes at each fieldwork snapshot." />
        <div className="p-5">
          {snapshots.length === 0 ? (
            <EmptyState title="No snapshots yet" message="This project has no fieldwork snapshots, so there is no delivery history to show." />
          ) : (
            <DeliveryTrendChart
              target={observed.targetSample}
              points={snapshots.map((s) => ({
                snapshotId: s.snapshotId,
                snapshotAt: s.snapshotAt,
                netValidCompletes: s.netValidCompletes,
                grossCompletes: s.grossCompletes,
                rejectedCompletes: s.rejectedCompletes,
                netChangeSincePrevious: s.netChangeSincePrevious,
              }))}
            />
          )}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Traffic outcomes" description="Cumulative, from the latest snapshot." />
          <div className="p-5">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
              <Metric label="Terminates" value={formatCount(observed.terminates)} />
              <Metric label="Over-quotas" value={formatCount(observed.overQuotas)} />
              <Metric label="Dropouts" value={formatCount(observed.dropouts)} />
              <Metric label="Expected incidence" value={formatPct(incidence.expectedPct)} />
              <Metric label="Candidate incidence, to date" value={formatPct(incidence.cumulativePct)} testId="detail-incidence-cumulative" />
              <Metric label="Candidate incidence, recent" value={formatPct(incidence.recentPct)} testId="detail-incidence-recent" />
            </dl>
            <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span className="font-semibold">Provisional.</span> {incidence.definition}
            </p>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Quota cells"
            description={quota.tracked ? `${quota.dimension}: one quota dimension. Provisional view; cells of different dimensions are never added together.` : "Single-dimension quota view (provisional)."}
          />
          <div className="p-5">
            {!quota.tracked ? (
              <p data-testid="quota-not-tracked" className="text-sm text-slate-500">Quota data is not tracked for this project. Unknown, not zero.</p>
            ) : (
              <ul data-testid="quota-cells" className="flex flex-col gap-4">
                {quota.cells.map((cell) => (
                  <li key={cell.cellId} data-testid={`quota-cell-${cell.cellId}`}>
                    <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-medium text-slate-900">{cell.label}</span>
                      <span className="text-slate-600">
                        {formatCount(cell.netValidCompletes)} / {formatCount(cell.target)} · <span className="font-semibold text-slate-900">{formatPct(cell.completionPct)}</span>
                      </span>
                    </div>
                    <ProgressBar pct={cell.completionPct} label={`${cell.label} completion`} />
                    <p className="mt-1 text-xs text-slate-500">
                      {formatCount(cell.remainingSample)} outstanding
                      {cell.lagPoints > 0 ? ` · ${formatDecimal(cell.lagPoints)} points behind overall completion` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Snapshot history" description="Oldest first. Counts are cumulative; changes are since the previous snapshot." />
        {snapshots.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">No snapshots.</p>
        ) : (
          <div className="overflow-x-auto">
            <table data-testid="snapshot-table" className="w-full min-w-[720px] border-collapse text-left text-sm">
              <caption className="sr-only">Fieldwork snapshots</caption>
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium uppercase tracking-wide text-slate-500">
                  <th scope="col" className="py-3 pl-5 pr-3 font-medium">Snapshot</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Starts</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Gross</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Rejected</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Net valid</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Net change</th>
                  <th scope="col" className="py-3 pl-3 pr-5 text-right font-medium">Median LOI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshots.map((s) => (
                  <tr key={s.snapshotId} data-testid={`snapshot-row-${s.snapshotId}`}>
                    <td className="whitespace-nowrap py-2.5 pl-5 pr-3 text-slate-700">{formatDateTime(s.snapshotAt)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-700">{formatCount(s.starts)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-700">{formatCount(s.grossCompletes)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-700">{formatCount(s.rejectedCompletes)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{formatCount(s.netValidCompletes)}</td>
                    <td data-testid="snapshot-net-change"
                      className={`px-3 py-2.5 text-right font-medium ${s.netChangeSincePrevious !== null && s.netChangeSincePrevious < 0 ? "text-red-700" : "text-slate-700"}`}>
                      {signed(s.netChangeSincePrevious)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right text-slate-700">
                      {s.medianLoiMinutes === null ? <span className="text-slate-400">Not reported</span> : `${formatDecimal(s.medianLoiMinutes)} min`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
