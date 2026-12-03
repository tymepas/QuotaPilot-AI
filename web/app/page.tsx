import { CalendarClock, ClipboardList, Hourglass, ListChecks, Siren, Target } from "lucide-react";
import Link from "next/link";
import { ProjectTable } from "@/components/ProjectTable";
import { RiskDistribution } from "@/components/RiskDistribution";
import { RiskBadge } from "@/components/status";
import { Card, CardHeader, EmptyState, ErrorPanel, KpiCard, PageHeader } from "@/components/ui";
import { CLOCK_LABELS, formatCount, formatDateTime, formatDay, formatPct, formatRemaining } from "@/lib/format";
import { toErrorView, type ErrorView } from "@/lib/server/errors";
import { getPortfolioOverview, listProjects } from "@/lib/server/fieldwork";
import type { Meta, Portfolio, ProjectSummary } from "@/lib/schemas";

export const dynamic = "force-dynamic";

type Loaded =
  | { ok: true; portfolio: Portfolio; projects: ProjectSummary[]; meta: Meta }
  | { ok: false; error: ErrorView };

async function load(): Promise<Loaded> {
  try {
    const [portfolio, list] = await Promise.all([getPortfolioOverview(), listProjects()]);
    return { ok: true, portfolio: portfolio.data, projects: list.data.projects, meta: portfolio.meta };
  } catch (err) {
    return { ok: false, error: toErrorView(err) };
  }
}

const header = (
  <PageHeader
    title="Fieldwork Command Centre"
    description="Which projects need attention now, how far the portfolio is from its sample targets, and how current the data is."
  />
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

  const { portfolio, projects, meta } = result;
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
          <span className="font-semibold text-slate-800">As of </span>
          <span data-testid="reference-time">{formatDateTime(portfolio.referenceTime)}</span>
          {meta.clockMode ? <span data-testid="reference-clock-mode" data-clock={meta.clockMode} className="text-slate-500"> ({(CLOCK_LABELS[meta.clockMode] ?? meta.clockMode).toLowerCase()})</span> : null}
        </span>
        <span data-testid="portfolio-freshness">
          <span className="font-semibold text-slate-800">Latest snapshot </span>
          {formatDateTime(freshness.latestSnapshotAt)}
          <span className="text-slate-500">
            {" "}· {freshness.counts.FRESH ?? 0} fresh, {freshness.counts.OVERDUE ?? 0} overdue, {freshness.counts.STALE ?? 0} stale, {freshness.counts.NO_DATA ?? 0} without data
          </span>
        </span>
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
