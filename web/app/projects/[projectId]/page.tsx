import { ArrowLeft, ClipboardPlus, FileUp, Info, LogIn } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { recordReviewAction, updateStageAction } from "@/app/actions";
import { DirectForm } from "@/components/ChangeFlow";
import { CopilotLink } from "@/components/copilot/CopilotLink";
import { DeliveryTrendChart } from "@/components/DeliveryTrendChart";
import { Field, SelectField, inputClass, primaryButton, secondaryButton } from "@/components/forms";
import { AuditTrailList, SnapshotHistory } from "@/components/project/History";
import { QuotaGroups } from "@/components/project/QuotaGroups";
import { VendorPanel } from "@/components/project/VendorPanel";
import { quotaCellNames } from "@/lib/quotas";
import { AvailabilityBadge, FreshnessBadge, StageBadge } from "@/components/status";
import { cellAlertsFrom, reasonEvidence, RiskExplainer, type CellAlert } from "@/components/RiskExplainer";
import { Card, CardHeader, EmptyState, ErrorPanel, Metric, PageHeader, ProgressBar } from "@/components/ui";
import {
  formatCount, formatDateTime, formatDecimal, formatInZone, formatMoney, formatPace, formatPct, formatRemaining, signedCount,
  SOURCE_LABELS, STAGE_LABELS, UNKNOWN,
} from "@/lib/format";
import { BackendError, toErrorView, type ErrorView } from "@/lib/server/errors";
import { getAuditTrail, getDeliveryForecast, getProjectDetails, getProjectSnapshots, getProjectVendors, getQuotaIntelligence } from "@/lib/server/fieldwork";
import { ForecastCard } from "@/components/analytics/ForecastCard";
import { ProjectTabs } from "@/components/analytics/common";
import { changeAvailability } from "@/lib/server/guard";
import { csrfTokenFor, getSession } from "@/lib/server/session";
import type { AuditTrail, DeliveryForecast, Performance, Project, RiskReason, Snapshot, VendorsView } from "@/lib/schemas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Project" };

type Loaded =
  | { ok: true; project: Project; performance: Performance; snapshots: Snapshot[]; vendors: VendorsView; audit: AuditTrail; forecast: DeliveryForecast; cellAlerts: CellAlert[] }
  | { ok: false; notFound: boolean; error: ErrorView };

async function load(projectId: string): Promise<Loaded> {
  try {
    const [details, history, vendors, audit, forecast, quota] = await Promise.all([
      getProjectDetails(projectId), getProjectSnapshots(projectId), getProjectVendors(projectId), getAuditTrail(projectId), getDeliveryForecast(projectId),
      // Only for the risk explanation: hard quota cells the backend assessed on their own. Optional.
      getQuotaIntelligence(projectId).then((r) => r.data.outstandingHardRequirements, () => []),
    ]);
    return {
      ok: true, project: details.data.project, performance: details.data.performance, snapshots: history.data.snapshots, vendors: vendors.data,
      audit: audit.data, forecast: forecast.data, cellAlerts: cellAlertsFrom(quota),
    };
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

const FINDING_STYLE: Record<string, { label: string; className: string }> = {
  ATTENTION: { label: "Needs attention", className: "border-orange-200 bg-orange-50 text-orange-900" },
  WITHIN_EXPECTATION: { label: "Within expectation", className: "border-emerald-200 bg-emerald-50 text-emerald-900" },
  LOW_VOLUME: { label: "Too few responses to judge", className: "border-slate-200 bg-slate-50 text-slate-700" },
  UNKNOWN: { label: "Unknown", className: "border-slate-200 bg-slate-50 text-slate-700" },
  INFORMATION: { label: "For information", className: "border-slate-200 bg-white text-slate-700" },
};

const DECISION_LABELS: Record<string, string> = { GO: "Go", HOLD: "Hold", REVIEW_REQUIRED: "Review required" };

const backLink = (
  <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800">
    <ArrowLeft aria-hidden className="size-3.5" />
    Command Centre
  </Link>
);

/** The threshold a rule compared against, when the backend attached it as evidence. */
const evidenceText = reasonEvidence;

export default async function ProjectDetailPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const [result, session, availability] = await Promise.all([load(decodeURIComponent(projectId)), getSession(), changeAvailability()]);

  if (!result.ok) {
    if (result.notFound) notFound();
    return (
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={backLink} title="Project" />
        <ErrorPanel error={result.error} />
      </div>
    );
  }

  const { project, performance, snapshots, vendors, audit, forecast, cellAlerts } = result;
  const { observed, pace, projection, schedule, freshness, incidence, quota, risk, quality, overDelivery, softLaunch } = performance;
  const closed = project.fieldworkStage === "COMPLETED";
  const hasProjection = projection.kind === "BASELINE_CONSTANT_PACE";
  const current = snapshots.filter((snapshot) => snapshot.status !== "SUPERSEDED");
  const href = `/projects/${encodeURIComponent(project.projectId)}`;
  const csrfToken = session ? csrfTokenFor(session) : null;
  const nextStages = (["FULL_LAUNCH", "COMPLETED"] as const)
    .filter((stage) => (project.fieldworkStage === "SOFT_LAUNCH" ? true : stage === "COMPLETED"))
    .map((stage) => ({ value: stage, label: STAGE_LABELS[stage] }));
  const signInLink = (
    <Link href={`/sign-in?next=${encodeURIComponent(href)}`} data-testid="sign-in-to-record" className={`${secondaryButton} px-3 py-1.5 text-xs`}>
      <LogIn aria-hidden className="size-3.5" />Sign in as operator to record this
    </Link>
  );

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
            {project.audience ? <span>· {project.audience}</span> : null}
          </span>
        }
      >
        <div className="flex flex-col items-start gap-3 sm:items-end">
          <div className="flex flex-wrap items-center gap-2">
            <StageBadge stage={project.fieldworkStage} />
            <FreshnessBadge status={freshness.status} ageHours={freshness.ageHours} />
            <RiskExplainer level={risk.level} label={risk.label} reasons={risk.reasons} rulesVersion={risk.rulesVersion} cellAlerts={cellAlerts} moreHref="#risk-explanation" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!closed ? (
              <Link href={`${href}/snapshots/new`} data-testid="record-snapshot-link" className={`${primaryButton} px-3 py-1.5 text-xs`}>
                <ClipboardPlus aria-hidden className="size-3.5" />Record snapshot
              </Link>
            ) : null}
            <Link href="/import" className={`${secondaryButton} px-3 py-1.5 text-xs`}>
              <FileUp aria-hidden className="size-3.5" />Import CSV
            </Link>
            {!closed ? <CopilotLink projectId={project.projectId} guide="project-risk" label="Investigate with the copilot" /> : null}
          </div>
        </div>
      </PageHeader>

      <ProjectTabs projectId={project.projectId} active="overview" />

      <ForecastCard forecast={forecast} />

      <Card id="risk-explanation" className="scroll-mt-4">
        <CardHeader
          title="Why this risk level"
          description={`Every rule that fired, from the transparent rule set ${risk.rulesVersion}. Thresholds are provisional project settings, not industry standards.`}
        />
        <ul data-testid="risk-reasons" className="flex flex-col gap-2 p-5">
          {risk.reasons.map((reason) => {
            const evidence = evidenceText(reason);
            return (
              <li key={reason.code} data-reason={reason.code} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${SEVERITY_STYLE[reason.severity]}`}>
                <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>
                  {reason.message}
                  {reason.provisional ? <span className="ml-1.5 rounded border border-current px-1 py-px text-[10px] font-semibold uppercase tracking-wide">Provisional rule</span> : null}
                  {evidence ? <span data-testid="reason-evidence" className="mt-0.5 block text-xs opacity-80">{evidence}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
        {cellAlerts.length > 0 ? (
          <div data-testid="risk-cell-alerts" className="mx-5 mb-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-950">
            <p className="font-semibold">
              The overall level is {risk.label}, but {cellAlerts.length === 1 ? "a mandatory quota cell is" : `${cellAlerts.length} mandatory quota cells are`} assessed as more serious on their own:
            </p>
            <ul className="mt-1 list-disc pl-5">
              {cellAlerts.map((cell) => (
                <li key={cell.cellId} data-cell={cell.cellId}>
                  {cell.label} ({cell.groupName}): {cell.status === "CLOSED_UNMET" ? "closed unmet" : cell.status === "AT_RISK" ? "at risk" : "critical"}
                  {cell.projectedShortfall !== null && cell.projectedShortfall > 0 ? `, projected ${formatCount(cell.projectedShortfall)} short at the deadline` : ""}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs">
              The overall rule compares each cell with overall progress; the Quotas view projects each mandatory cell against its own target. <Link href={`${href}/quotas`} className="font-semibold underline">Open the Quotas view</Link>
            </p>
          </div>
        ) : null}
        {performance.rules.overridden.length > 0 ? (
          <p data-testid="rule-overrides" className="border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
            <span className="font-semibold text-slate-800">Project-specific thresholds in use: </span>
            {performance.rules.overridden.map((item) => `${item.key} = ${item.value} ${item.unit}`).join("; ")}.
          </p>
        ) : null}
      </Card>

      <Card>
        <CardHeader title="What data is available" description="Missing data is stated here and shown as unknown below. It is never treated as zero, and it never makes a project look on track." />
        <ul data-testid="availability" className="grid grid-cols-1 gap-x-8 gap-y-2.5 p-5 sm:grid-cols-2 xl:grid-cols-3">
          {performance.availability.map((item) => (
            <li key={item.key} data-testid={`availability-${item.key}`} data-status={item.status} className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="font-medium text-slate-800">{item.label}</span>
                {item.detail ? <span className="block text-xs text-slate-500">{item.detail}</span> : null}
              </span>
              <AvailabilityBadge status={item.status} />
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Observed delivery" description={`From the latest snapshot, observed ${formatDateTime(observed.asOf)}. Counts are cumulative since fieldwork start.`} />
          <div className="p-5">
            <div className="mb-4">
              <div className="mb-1.5 flex items-baseline justify-between text-sm">
                <span className="font-semibold text-navy-900" data-testid="detail-completion">{formatPct(observed.completionPct)} complete</span>
                <span className="text-slate-500">{formatCount(observed.netValidCompletes)} of {formatCount(observed.targetSample)} net valid</span>
              </div>
              <ProgressBar pct={observed.completionPct} label="Completion" />
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Metric label="Net valid completes" value={formatCount(observed.netValidCompletes)} testId="detail-net-valid" hint="Gross minus confirmed rejections" />
              <Metric label="Remaining sample" value={formatCount(observed.remainingSample)} testId="detail-remaining"
                hint={observed.overDelivery ? `${formatCount(observed.overDelivery)} over target` : undefined} />
              <Metric label="Gross completes" value={formatCount(observed.grossCompletes)} testId="detail-gross" />
              <Metric label="Confirmed rejections" value={formatCount(observed.rejectedCompletes)} testId="detail-rejected"
                hint={<>Rejection rate <span data-testid="detail-rejection-rate">{formatPct(observed.rejectionRatePct)}</span></>} />
              <Metric label="Target sample" value={formatCount(observed.targetSample)} testId="detail-target" />
              <Metric label="Pending quality review" value={observed.pendingReviewCompletes === null ? "Not reported" : formatCount(observed.pendingReviewCompletes)} testId="detail-pending"
                hint={quality.netValidIfAllPendingRejected === null ? "Not deducted from net valid" : `Not deducted. If all were rejected: ${formatCount(quality.netValidIfAllPendingRejected)} net valid`} />
              <Metric label="Replacement requirement" value={formatCount(observed.replacementRequirement)} testId="detail-replacement" hint="Confirmed rejections to be replaced" />
              <Metric label="Median LOI" value={observed.medianLoiMinutes === null ? "Not reported" : `${formatDecimal(observed.medianLoiMinutes)} min`}
                hint={`Expected ${formatDecimal(observed.expectedLoiMinutes)} min`} testId="detail-loi" />
            </dl>
            <p data-testid="quality-note" className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              {quality.note}
              {quality.belowMinimumVolume ? ` Fewer than ${formatCount(quality.minGrossCompletes)} gross completes so far: the rejection rate is shown but not used to raise the risk level.` : ""}
            </p>
            {overDelivery.overDelivery !== null && overDelivery.overDelivery > 0 ? (
              <p data-testid="over-delivery" data-beyond-tolerance={overDelivery.beyondTolerance ? "true" : "false"} className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                Over-delivery: {formatCount(overDelivery.overDelivery)} above target ({formatPct(overDelivery.overDeliveryPct)}). Tolerance {formatPct(overDelivery.tolerancePct)}, so up to {formatCount(overDelivery.allowedMaximum)} is accepted
                {overDelivery.beyondTolerance ? `; ${formatCount(overDelivery.excessBeyondTolerance)} beyond tolerance.` : "; within tolerance."}
              </p>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader title="Pace and baseline projection" description="Projection is an illustrative constant-pace estimate, not a forecast or guarantee." />
          <div className="p-5">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
              <Metric label="Time remaining" value={closed ? "Closed" : formatRemaining(schedule.remainingDays, schedule.deadlinePassed)}
                hint={`Fieldwork deadline ${formatDateTime(schedule.deadlineAt)}`} testId="detail-remaining-time" />
              <Metric label="Required pace" value={formatPace(pace.requiredPerDay)} hint="Net valid per day to reach target" testId="detail-required-pace" />
              <Metric label="Observed pace" value={formatPace(pace.observedPerDay)}
                hint={pace.observedElapsedHours === null ? "Needs two snapshots" : `Net change ${signedCount(pace.observedNetChange)} over ${formatDecimal(pace.observedElapsedHours)} h`}
                testId="detail-observed-pace" />
              <Metric label="Projected shortfall" value={hasProjection ? formatCount(projection.projectedShortfall) : UNKNOWN}
                hint={hasProjection ? `Projected ${formatCount(projection.projectedNetAtDeadline)} net valid at deadline` : "No projection"}
                testId="detail-shortfall" />
            </dl>
            <p data-testid="pace-scope" data-scope={pace.scope} className="mt-4 text-xs text-slate-600">
              Observed pace uses snapshots from the last {formatCount(pace.lookbackHours)} hours
              {pace.scope === "FULL_LAUNCH_ONLY" ? `, full launch only (${formatCount(pace.excludedPreFullLaunchSnapshots)} soft launch snapshot${pace.excludedPreFullLaunchSnapshots === 1 ? "" : "s"} excluded).` : "."}
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-500">
              {projection.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}
            </ul>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Schedule and data currency" description={`Stored in UTC. Also shown in the project's time zone, ${schedule.timezone}.`} />
        <dl data-testid="schedule" className="grid grid-cols-1 gap-x-6 gap-y-4 p-5 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Fieldwork deadline" value={formatDateTime(schedule.deadlineAt)} testId="detail-deadline"
            hint={<><span data-testid="detail-deadline-local">{formatInZone(schedule.deadlineAt, schedule.timezone)}</span> · when fieldwork must close</>} />
          <Metric label="Client delivery" value={schedule.clientDeliveryAt ? formatDateTime(schedule.clientDeliveryAt) : "Not provided"} testId="detail-client-delivery"
            hint={schedule.clientDeliveryAt
              ? `${formatInZone(schedule.clientDeliveryAt, schedule.timezone)} · ${schedule.clientDeliveryPassed ? "date passed" : `${formatDecimal(schedule.clientDeliveryRemainingDays)} days away`}`
              : "Separate from the fieldwork deadline"} />
          <Metric label="Fieldwork start" value={formatDateTime(schedule.startAt)}
            hint={schedule.fullLaunchAt ? `Full launch ${formatDateTime(schedule.fullLaunchAt)}` : project.fieldworkStage === "SOFT_LAUNCH" ? "Still in soft launch" : "Full launch time not recorded"} />
          <Metric label="Latest snapshot" value={formatDateTime(freshness.latestSnapshotAt)} testId="detail-latest-snapshot"
            hint={<>Recorded here <span data-testid="detail-latest-recorded">{formatDateTime(freshness.latestRecordedAt)}</span></>} />
        </dl>
        <p data-testid="freshness-policy" className="border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
          A new snapshot is expected every {formatDecimal(freshness.expectedUpdateIntervalHours)} hours. Data is marked overdue after {formatDecimal(freshness.overdueAfterHours)} hours and stale after {formatDecimal(freshness.staleAfterHours)} hours.
          {" "}Registered {formatDateTime(project.registeredAt)} by {project.registeredBy} ({SOURCE_LABELS[project.source.kind] ?? project.source.kind}).
          {project.clientCpi !== null || project.budget !== null
            ? ` Client CPI ${formatMoney(project.clientCpi, project.currency)}; budget ${formatMoney(project.budget, project.currency)}.`
            : " Client CPI and budget were not provided."}
        </p>
      </Card>

      <Card>
        <CardHeader title="Recent delivery trend" description="Cumulative gross and net valid completes at each current fieldwork snapshot." />
        <div className="p-5">
          {current.length === 0 ? (
            <EmptyState title="No snapshots yet" message="This project has no fieldwork snapshots, so there is no delivery history to show. Record a snapshot or import a CSV file." />
          ) : (
            <DeliveryTrendChart
              target={observed.targetSample}
              points={current.map((s) => ({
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
          <CardHeader title="Traffic outcomes and incidence" description="Cumulative, from the latest snapshot." />
          <div className="p-5">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
              <Metric label="Starts" value={observed.starts === null ? "Not reported" : formatCount(observed.starts)} />
              <Metric label="Screening terminates" value={observed.terminates === null ? "Not reported" : formatCount(observed.terminates)} />
              <Metric label="Over-quotas" value={observed.overQuotas === null ? "Not reported" : formatCount(observed.overQuotas)}
                hint={observed.qualifiedOverQuotas === null ? "Qualified share not reported" : `${formatCount(observed.qualifiedOverQuotas)} qualified`} />
              <Metric label="Dropouts" value={observed.dropouts === null ? "Not reported" : formatCount(observed.dropouts)} />
              <Metric label="Conversion rate" value={formatPct(observed.conversionRatePct)} hint="Gross completes per start. Not incidence." testId="detail-conversion" />
              <Metric label="Expected incidence" value={formatPct(incidence.expectedPct)} />
              <Metric label="Calculated incidence, to date" value={formatPct(incidence.cumulativePct)} testId="detail-incidence-cumulative"
                hint={incidence.cumulativeDenominator === null ? undefined : `Of ${formatCount(incidence.cumulativeDenominator)} screened`} />
              <Metric label="Calculated incidence, recent" value={formatPct(incidence.recentPct)} testId="detail-incidence-recent"
                hint={incidence.recentScreened === null ? undefined : `Of ${formatCount(incidence.recentScreened)} screened`} />
              <Metric label="Incidence reported by source" value={incidence.sourceReportedPct === null ? "Not reported" : formatPct(incidence.sourceReportedPct)} testId="detail-incidence-source"
                hint="As stated by the source; not recalculated" />
            </dl>
            <p data-testid="incidence-policy" data-policy={incidence.policy} data-basis={incidence.basis} className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span className="font-semibold">{incidence.policyLabel}.</span> {incidence.definition} Denominator: {incidence.denominatorDefinition}
              {incidence.unavailableReason ? <span data-testid="incidence-unavailable" className="mt-1 block font-medium text-slate-700">Calculated incidence is not available: {incidence.unavailableReason}</span> : null}
              {incidence.belowMinimumVolume ? <span className="mt-1 block">Fewer than {formatCount(incidence.minScreened)} respondents screened in the recent window: the recent figure is shown but not used to raise the risk level.</span> : null}
            </p>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Quota cells"
            description={quota.tracked
              ? `${quota.groupCount} quota group${quota.groupCount === 1 ? "" : "s"}. Each group is shown on its own; cells of different groups overlap and are never added together.`
              : "No quota groups registered."}
          />
          <div className="p-5"><QuotaGroups quota={quota} /></div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Vendors" description="Allocations, latest vendor observations and stated additional capacity. Vendor figures are a separate grain from the project figures." />
        <VendorPanel view={vendors} cellNames={quotaCellNames(project.quotaGroups)} />
      </Card>

      {softLaunch.applicable || softLaunch.latestReview ? (
        <Card data-testid="soft-launch-panel">
          <CardHeader title="Soft launch review" description={softLaunch.note ?? undefined} />
          <div className="flex flex-col gap-4 p-5">
            {softLaunch.findings.length > 0 ? (
              <ul data-testid="soft-launch-findings" className="flex flex-col gap-2">
                {softLaunch.findings.map((finding) => (
                  <li key={finding.code} data-finding={finding.code} data-status={finding.status} className={`rounded-lg border px-3 py-2 text-sm ${(FINDING_STYLE[finding.status] ?? FINDING_STYLE.UNKNOWN).className}`}>
                    <span className="mr-2 text-xs font-semibold uppercase tracking-wide">{(FINDING_STYLE[finding.status] ?? FINDING_STYLE.UNKNOWN).label}</span>
                    {finding.message}
                  </li>
                ))}
              </ul>
            ) : null}
            {softLaunch.latestReview ? (
              <p data-testid="soft-launch-latest" data-decision={softLaunch.latestReview.decision} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
                <span className="font-semibold text-slate-900">Latest decision: {DECISION_LABELS[softLaunch.latestReview.decision] ?? softLaunch.latestReview.decision}.</span>{" "}
                Recorded {formatDateTime(softLaunch.latestReview.decidedAt)} by {softLaunch.latestReview.decidedBy}. Reason: {softLaunch.latestReview.reason}
                {softLaunch.reviewCount > 1 ? ` (${softLaunch.reviewCount} decisions recorded in total.)` : ""}
              </p>
            ) : softLaunch.applicable ? (
              <p data-testid="soft-launch-no-review" className="text-sm text-slate-600">No decision has been recorded yet.</p>
            ) : null}
            {softLaunch.applicable ? (
              csrfToken ? (
                <DirectForm action={recordReviewAction} csrfToken={csrfToken} changesEnabled={availability.enabled} changesNote={availability.reason} submitLabel="Record decision" testId="review-form">
                  <input type="hidden" name="projectId" value={project.projectId} />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <SelectField label="Decision" name="decision" required
                      options={[{ value: "GO", label: "Go: proceed to full launch" }, { value: "HOLD", label: "Hold: do not proceed yet" }, { value: "REVIEW_REQUIRED", label: "Review required" }]} />
                    <div className="sm:col-span-2">
                      <label htmlFor="reason" className="block text-sm font-medium text-slate-800">Reason <span className="text-red-700" aria-hidden>*</span></label>
                      <textarea id="reason" name="reason" required rows={2} maxLength={1000} className={inputClass} />
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">This records your decision and the evidence above. It does not launch, pause or change the survey anywhere.</p>
                </DirectForm>
              ) : signInLink
            ) : null}
          </div>
        </Card>
      ) : null}

      {!closed ? (
        <Card data-testid="stage-panel">
          <CardHeader
            title="Fieldwork stage"
            description={`Currently ${STAGE_LABELS[project.fieldworkStage] ?? project.fieldworkStage}. Record a stage change after it has happened in the survey platform. Recording it here does not make it happen.`}
          />
          <div className="flex flex-col gap-4 p-5">
            <ol data-testid="stage-history" className="flex flex-col gap-1 text-sm text-slate-700">
              {project.stageHistory.map((entry) => (
                <li key={`${entry.stage}-${entry.effectiveAt}`}>
                  <span className="font-medium text-slate-900">{STAGE_LABELS[entry.stage] ?? entry.stage}</span> from {formatDateTime(entry.effectiveAt)}
                  <span className="text-xs text-slate-500"> · recorded {formatDateTime(entry.recordedAt)} by {entry.recordedBy}</span>
                </li>
              ))}
            </ol>
            {csrfToken ? (
              <DirectForm action={updateStageAction} csrfToken={csrfToken} changesEnabled={availability.enabled} changesNote={availability.reason} submitLabel="Record stage change" testId="stage-form">
                <input type="hidden" name="projectId" value={project.projectId} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <SelectField label="New stage" name="fieldworkStage" required options={nextStages} />
                  <Field label="Effective from (UTC)" name="effectiveAt" type="datetime-local" required hint="When the stage changed, in UTC." />
                </div>
              </DirectForm>
            ) : signInLink}
          </div>
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="Snapshot history"
          description="Oldest first. Counts are cumulative; changes are since the previous current snapshot. &quot;Observed by source&quot; is when the figures were true; &quot;Recorded here&quot; is when they were entered."
        />
        <SnapshotHistory snapshots={snapshots} />
      </Card>

      <Card>
        <CardHeader title="Change history" description="Who recorded what for this project, and when." />
        <AuditTrailList trail={audit} />
      </Card>
    </div>
  );
}
