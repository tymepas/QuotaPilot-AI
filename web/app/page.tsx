import { CalendarClock, ClipboardList, Grid3x3, Hourglass, ListChecks, ShieldAlert, Siren, Target, TestTubeDiagonal, Timer } from "lucide-react";
import { AttentionQueue } from "@/components/analytics/AttentionQueue";
import Link from "next/link";
import { ProjectTable } from "@/components/ProjectTable";
import { RiskDistribution } from "@/components/RiskDistribution";
import { RiskBadge } from "@/components/status";
import { CopilotLink } from "@/components/copilot/CopilotLink";
import { Card, CardHeader, EmptyState, ErrorPanel, KpiCard, PageHeader } from "@/components/ui";
import { CLOCK_LABELS, CLOCK_NOTES, formatCount, formatDateTime, formatDay, formatPct, formatRemaining } from "@/lib/format";
import { toErrorView, type ErrorView } from "@/lib/server/errors";
import { getPortfolioIntelligence, getPortfolioOverview, listProjects } from "@/lib/server/fieldwork";
import type { Meta, Portfolio, PortfolioIntelligence, ProjectSummary } from "@/lib/schemas";

export const dynamic = "force-dynamic";

type Loaded =
  | { ok: true; portfolio: Portfolio; projects: ProjectSummary[]; meta: Meta; intel: PortfolioIntelligence }
  | { ok: false; error: ErrorView };

async function load(): Promise<Loaded> {
  try {
    const [portfolio, list, intel] = await Promise.all([getPortfolioOverview(), listProjects(), getPortfolioIntelligence("{}")]);
    return { ok: true, portfolio: portfolio.data, projects: list.data.projects, meta: portfolio.meta, intel: intel.data };
  } catch (err) {
    return { ok: false, error: toErrorView(err) };
  }
}

const header = (
  <PageHeader
    title="Fieldwork Command Centre"
    description="Which projects need attention now, how far the portfolio is from its sample targets, and how current the data is."
  >
    <CopilotLink guide="portfolio-attention" label="Ask the copilot what needs attention" />
  </PageHeader>
);

export default async function CommandCentrePage() {
  const result = await load();

  if (!result.ok) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <ErrorPanel error={result.error} />
      </div>
    );
  }

  const { portfolio, projects, meta, intel } = result;
  const k = intel.kpis;
  const coverage = (t: { projectsReporting: number; projectsInScope: number }) => (t.projectsReporting === t.projectsInScope ? `all ${t.projectsInScope} active projects reporting` : `${t.projectsReporting} of ${t.projectsInScope} active projects reporting`);
  if (projects.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState title="No projects registered" message="The fieldwork backend answered, but this workspace holds no projects yet. Register a survey that is already in fieldwork to start monitoring it." />
        <p><Link href="/projects/new" data-testid="empty-register-link" className="text-sm font-semibold text-teal-700 underline">Register a project for monitoring</Link></p>
      </div>
    );
  }

  const { sample, freshness } = portfolio;
  const riskLabels = new Map(portfolio.riskDistribution.map((item) => [item.level, item.label]));

  return (
    <div className="flex flex-col gap-6">
      {header}

      <div data-testid="reference-clock" className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
        <span>
          <span data-testid="reference-label" className="font-semibold text-slate-800">{meta.clockMode && meta.clockMode !== "SYSTEM" ? `${CLOCK_LABELS[meta.clockMode] ?? meta.clockMode}: ` : "As of "}</span>
          <span data-testid="reference-time">{formatDateTime(portfolio.referenceTime)}</span>
          {meta.clockMode ? <span data-testid="reference-clock-mode" data-clock={meta.clockMode} className="text-slate-500">{meta.clockMode === "SYSTEM" ? ` (${CLOCK_LABELS.SYSTEM.toLowerCase()})` : ""}</span> : null}
        </span>
        <span data-testid="portfolio-freshness">
          <span className="font-semibold text-slate-800">Latest snapshot </span>
          {formatDateTime(freshness.latestSnapshotAt)}
          <span className="text-slate-500">
            {" "}· {freshness.counts.FRESH ?? 0} fresh, {freshness.counts.OVERDUE ?? 0} overdue, {freshness.counts.STALE ?? 0} stale, {freshness.counts.NO_DATA ?? 0} without data
          </span>
        </span>
        {meta.clockMode && CLOCK_NOTES[meta.clockMode] ? <span data-testid="reference-explanation" className="basis-full text-slate-500">{CLOCK_NOTES[meta.clockMode]}</span> : null}
      </div>

      <section aria-label="Portfolio KPIs" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5">
        <KpiCard
          label="Active projects"
          value={formatCount(portfolio.activeProjectCount)}
          hint={`${formatCount(portfolio.stageCounts.FULL_LAUNCH ?? 0)} full launch · ${formatCount(portfolio.stageCounts.SOFT_LAUNCH ?? 0)} soft launch · ${formatCount(portfolio.completedProjectCount)} completed`}
          icon={ClipboardList}
          testId="kpi-active-projects"
        />
        <KpiCard label="Total sample target" value={formatCount(sample.totalTargetSample)} hint={sample.scope} icon={Target} testId="kpi-total-target" />
        <KpiCard
          label="Net valid completes"
          value={formatCount(sample.netValidCompletes)}
          hint={<><span data-testid="kpi-completion-pct">{formatPct(sample.completionPct)}</span> of target · gross minus confirmed rejections</>}
          icon={ListChecks}
          testId="kpi-net-valid"
        />
        <KpiCard
          label="Outstanding sample"
          value={formatCount(sample.outstandingSample)}
          hint={sample.stale.projectCount > 0
            ? <span data-testid="kpi-stale-share">Includes {formatCount(sample.stale.outstandingSample)} ({formatPct(sample.stale.shareOfOutstandingPct)}) from {sample.stale.projectCount} project{sample.stale.projectCount === 1 ? "" : "s"} with stale data, at last known figures</span>
            : "Across active projects"}
          icon={Hourglass}
          testId="kpi-outstanding"
        />
        <div className="col-span-2 xl:col-span-1">
          <KpiCard
            label="Need attention"
            value={formatCount(portfolio.needsAttentionCount)}
            hint="Critical, at risk or insufficient data"
            icon={Siren}
            tone="attention"
            testId="kpi-attention"
          />
        </div>
      </section>

      <section aria-label="Operational KPIs" data-testid="operational-kpis" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Gross completes" value={formatCount(k.grossCompletes.value)} hint={coverage(k.grossCompletes)} icon={ListChecks} testId="kpi-gross" />
        <KpiCard label="Confirmed rejections" value={formatCount(k.confirmedRejections.value)} hint={coverage(k.confirmedRejections)} icon={ShieldAlert} testId="kpi-rejections" />
        <KpiCard label="Pending quality review" value={formatCount(k.pendingReview.value)} hint={<span data-testid="kpi-pending-coverage">{coverage(k.pendingReview)}; the rest not reported</span>} icon={TestTubeDiagonal} testId="kpi-pending" />
        <KpiCard label={`Deadlines in ${k.upcomingDeadlines.horizonDays} days`} value={formatCount(k.upcomingDeadlines.count)} hint={k.upcomingDeadlines.projects.map((p) => p.projectId).join(", ") || "None"} icon={Timer} testId="kpi-upcoming-deadlines" />
        <KpiCard label="Critical quota cells" value={formatCount(k.criticalQuotaCells.count)} hint={k.criticalQuotaCells.projectIds.join(", ") || "None"} icon={Grid3x3} testId="kpi-critical-cells" tone={k.criticalQuotaCells.count > 0 ? "attention" : "default"} />
        <KpiCard label="Requiring intervention" value={formatCount(k.projectsRequiringIntervention.count)} hint={k.projectsRequiringIntervention.definition} icon={Siren} testId="kpi-intervention" tone="attention" />
      </section>
      <p data-testid="kpi-status-split" className="-mt-3 text-xs text-slate-500">
        Active projects by status: {k.critical} critical · {k.watchOrAtRisk} watch or at risk ({k.atRisk} at risk, {k.watch} watch) · {k.insufficientData} with insufficient data · {k.softLaunchReview} in soft launch review · {k.onTrack} on track. {k.notes.totals}
      </p>

      <Card>
        <CardHeader title="Operational attention" description="Priority queue of the most important issues across active projects, ordered by severity then nearest deadline. Each item shows its evidence and links to the analysis." action={<Link href="/projects" className="text-xs font-semibold text-teal-700 hover:text-teal-800">Filter by client, market or stage</Link>} />
        <AttentionQueue items={intel.attention.items} limit={8} note={intel.attention.note} />
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader
            title="Project health distribution"
            description={`All ${formatCount(portfolio.projectCount)} projects, by initial rule-based risk level (rules ${portfolio.rulesVersion}, provisional thresholds).`}
          />
          <div className="p-5"><RiskDistribution distribution={portfolio.riskDistribution} total={portfolio.projectCount} /></div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Next deadlines" description="Active projects with the nearest fieldwork deadlines." />
          {portfolio.nextDeadlines.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">No upcoming deadlines.</p>
          ) : (
            <ul data-testid="next-deadlines" className="divide-y divide-slate-100">
              {portfolio.nextDeadlines.map((item) => (
                <li key={item.projectId}>
                  <Link href={`/projects/${encodeURIComponent(item.projectId)}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                    <CalendarClock aria-hidden className="size-4 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-navy-900">{item.projectName}</p>
                      <p className="text-xs text-slate-500">{formatDay(item.deadlineAt)} · {formatRemaining(item.remainingDays, false)}</p>
                    </div>
                    <RiskBadge level={item.riskLevel} label={riskLabels.get(item.riskLevel) ?? item.riskLevel} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Prioritised projects"
          description="Ordered by risk level, then nearest deadline. Projections are illustrative constant-pace estimates, not guarantees."
          action={<Link href="/projects" className="text-xs font-semibold text-teal-700 hover:text-teal-800">Open project monitoring</Link>}
        />
        <ProjectTable projects={projects} />
      </Card>
    </div>
  );
}
