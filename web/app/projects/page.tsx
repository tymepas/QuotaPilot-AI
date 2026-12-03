import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AttentionQueue } from "@/components/analytics/AttentionQueue";
import { TableWrap, td, th } from "@/components/analytics/common";
import { inputClass, primaryButton, secondaryButton } from "@/components/forms";
import { FreshnessBadge, RiskBadge, StageBadge } from "@/components/status";
import { Card, CardHeader, EmptyState, ErrorPanel, PageHeader, ProgressBar } from "@/components/ui";
import { formatCount, formatDay, formatPace, formatPct, formatRemaining, STAGE_LABELS, UNKNOWN } from "@/lib/format";
import { BackendError, toErrorView, type ErrorView } from "@/lib/server/errors";
import { getPortfolioIntelligence } from "@/lib/server/fieldwork";
import type { PortfolioIntelligence, PortfolioRow } from "@/lib/schemas";
import { field, type Params } from "@/lib/scenario";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Project Monitoring" };

const FILTER_KEYS = ["search", "client", "market", "stage", "risk", "freshness", "deadlineWithinDays", "sort", "direction"] as const;
const FRESHNESS_LABELS: Record<string, string> = { FRESH: "Fresh", OVERDUE: "Update overdue", STALE: "Stale", NO_DATA: "No data", NOT_APPLICABLE: "Closed" };

type Loaded = { ok: true; intel: PortfolioIntelligence } | { ok: false; refused: boolean; message: string; error: ErrorView };

/** The filters exactly as entered; the backend validates them and applies them to rows AND aggregates. */
function filtersFrom(params: Params): Record<string, string> {
  const filters: Record<string, string> = {};
  for (const key of FILTER_KEYS) {
    const value = field(params, key);
    if (value) filters[key] = value;
  }
  return filters;
}

async function load(filters: Record<string, string>): Promise<Loaded> {
  try {
    const result = await getPortfolioIntelligence(JSON.stringify(filters));
    return { ok: true, intel: result.data };
  } catch (err) {
    return { ok: false, refused: err instanceof BackendError && err.code === "INVALID_FILTERS", message: err instanceof Error ? err.message : "", error: toErrorView(err) };
  }
}

function SortHeader({ label, sortKey, filters, detail }: { label: string; sortKey: string; filters: Record<string, string>; detail: boolean }) {
  const active = (filters.sort ?? "priority") === sortKey;
  const direction = active && (filters.direction ?? "ASC").toUpperCase() === "ASC" ? "DESC" : "ASC";
  const q = new URLSearchParams({ ...filters, sort: sortKey, direction, ...(detail ? { detail: "1" } : {}) });
  const Icon = !active ? ArrowUpDown : (filters.direction ?? "ASC").toUpperCase() === "ASC" ? ArrowUp : ArrowDown;
  return (
    <th className={th} aria-sort={active ? ((filters.direction ?? "ASC").toUpperCase() === "ASC" ? "ascending" : "descending") : "none"}>
      <Link href={`/projects?${q.toString()}`} data-testid={`sort-${sortKey}`} className="inline-flex items-center gap-1 hover:text-slate-800">
        {label}<Icon aria-hidden className="size-3" />
      </Link>
    </th>
  );
}

function Row({ row, detail }: { row: PortfolioRow; detail: boolean }) {
  return (
    <tr data-testid={`monitor-row-${row.projectId}`} data-risk={row.riskLevel}>
      <td className={td}>
        <Link href={`/projects/${encodeURIComponent(row.projectId)}`} className="font-medium text-navy-900 hover:underline">{row.projectName}</Link>
        <span className="block text-xs text-slate-500"><span className="font-mono">{row.projectId}</span> · {row.clientName}</span>
        {row.criticalQuotaCells > 0 ? <span data-testid="monitor-quota-risk" className="mt-0.5 inline-flex rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-800 ring-1 ring-inset ring-red-200">{row.criticalQuotaCells} critical mandatory quota cell{row.criticalQuotaCells === 1 ? "" : "s"}</span> : null}
        {row.topAttention ? <span className="block text-xs text-orange-800">{row.topAttention}</span> : null}
      </td>
      <td className={td}>{row.market}<span className="block"><StageBadge stage={row.fieldworkStage} /></span></td>
      <td className={`${td} min-w-36`}>
        <span data-testid="monitor-valid" className="font-semibold text-navy-900">{formatCount(row.netValidCompletes)} / {formatCount(row.targetSample)}</span>
        <ProgressBar pct={row.completionPct} label={`${row.projectName} completion`} />
        <span className="text-xs text-slate-500">{formatPct(row.completionPct)} · {formatCount(row.remainingSample)} remaining</span>
      </td>
      <td className={td}><span data-testid="monitor-required">{formatPace(row.requiredPerDay)}</span><span className="block text-xs text-slate-500">observed {formatPace(row.observedPerDay)}</span></td>
      <td className={`${td} font-semibold`} data-testid="monitor-shortfall">{row.projectedShortfall === null ? UNKNOWN : row.projectedShortfall === 0 ? "None" : formatCount(row.projectedShortfall)}</td>
      {detail ? (
        <>
          <td className={td} data-testid="monitor-ir">{formatPct(row.observedIncidencePct)}<span className="block text-xs text-slate-500">expected {formatPct(row.expectedIncidencePct)}{row.observedIncidencePct === null && row.sourceReportedIncidencePct !== null ? ` · source ${formatPct(row.sourceReportedIncidencePct)}` : ""}</span></td>
          <td className={td} data-testid="monitor-loi">{row.observedLoiMinutes === null ? "Not reported" : `${row.observedLoiMinutes} min`}<span className="block text-xs text-slate-500">expected {row.expectedLoiMinutes} min</span></td>
        </>
      ) : null}
      <td className={td}>{formatDay(row.deadlineAt)}<span className="block text-xs text-slate-500">{formatRemaining(row.remainingDays, row.deadlinePassed)}</span></td>
      <td className={td}><RiskBadge level={row.riskLevel} label={row.riskLabel} /></td>
      <td className={td}><FreshnessBadge status={row.freshnessStatus} ageHours={row.freshnessAgeHours} stacked /></td>
    </tr>
  );
}

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const filters = filtersFrom(params);
  const detail = field(params, "detail") === "1";
  const result = await load(filters);
  const header = (
    <PageHeader
      title="Project Monitoring"
      description="Every monitored fieldwork project. Filters and sorting are applied by the backend, so the scope totals and the attention queue below follow them."
    >
      <Link href="/projects/new" data-testid="register-project-link" className="inline-flex items-center rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">Register a project for monitoring</Link>
    </PageHeader>
  );
  if (!result.ok) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        {result.refused ? <div role="alert" data-testid="filters-refused" className="rounded-xl border border-orange-200 bg-orange-50 p-5 text-sm text-orange-900">The filters were refused: {result.message} <Link href="/projects" className="font-semibold underline">Clear filters</Link></div> : <ErrorPanel error={result.error} />}
      </div>
    );
  }
  const { intel } = result;
  const k = intel.kpis;
  const opts = intel.filterOptions;
  const select = (name: string, label: string, options: Array<{ value: string; label: string }>) => (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-slate-600">
      {label}
      <select name={name} defaultValue={filters[name] ?? ""} data-testid={`filter-${name}`} className={inputClass}>
        <option value="">All</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );

  return (
    <div className="flex flex-col gap-5">
      {header}
      <Card>
        <form key={JSON.stringify(filters) + (detail ? "d" : "")} method="get" data-testid="monitor-filters" className="grid grid-cols-2 items-end gap-3 p-4 md:grid-cols-4 xl:grid-cols-8">
          <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-slate-600">
            Search
            <span className="relative">
              <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input type="search" name="search" defaultValue={filters.search ?? ""} placeholder="Project, ID, client or market" data-testid="filter-search" className={`${inputClass} pl-8`} />
            </span>
          </label>
          {select("client", "Client", opts.clients.map((c) => ({ value: c, label: c })))}
          {select("market", "Market", opts.markets.map((m) => ({ value: m, label: m })))}
          {select("stage", "Stage", opts.stages.map((s) => ({ value: s, label: STAGE_LABELS[s] ?? s })))}
          {select("risk", "Risk", opts.risks.map((r) => ({ value: r.level, label: r.label })))}
          {select("freshness", "Freshness", opts.freshness.map((f) => ({ value: f, label: FRESHNESS_LABELS[f] ?? f })))}
          {select("deadlineWithinDays", "Deadline", [{ value: "3", label: "Within 3 days" }, { value: "7", label: "Within 7 days" }, { value: "14", label: "Within 14 days" }])}
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600"><input type="checkbox" name="detail" value="1" defaultChecked={detail} data-testid="filter-detail" className="size-4 accent-teal-700" />IR and LOI columns</label>
          {filters.sort ? <input type="hidden" name="sort" value={filters.sort} /> : null}
          {filters.direction ? <input type="hidden" name="direction" value={filters.direction} /> : null}
          <div className="col-span-2 flex gap-2 md:col-span-1 xl:col-span-1">
            <button type="submit" data-testid="apply-filters" className={`${primaryButton} px-3 py-2 text-xs`}>Apply</button>
            <Link href="/projects" data-testid="reset-filters" className={`${secondaryButton} px-3 py-2 text-xs`}>Reset</Link>
          </div>
        </form>
      </Card>

      <section aria-label="Scope totals" data-testid="scope-kpis" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {[
          { label: "Projects in scope", value: `${intel.scope.projectsInScope}`, hint: `${intel.scope.activeProjectsInScope} active`, id: "scope-projects" },
          { label: "Target (active)", value: formatCount(k.targetSample), hint: "Sum of active targets", id: "scope-target" },
          { label: "Net valid (active)", value: formatCount(k.netValidCompletes.value), hint: `${k.netValidCompletes.projectsReporting} of ${k.netValidCompletes.projectsInScope} reporting · ${formatPct(k.completionPct)}`, id: "scope-net" },
          { label: "Outstanding (active)", value: formatCount(k.outstandingSample.value), hint: `${k.outstandingSample.projectsReporting} of ${k.outstandingSample.projectsInScope} reporting`, id: "scope-outstanding" },
          { label: "Critical / at risk", value: `${k.critical} / ${k.atRisk}`, hint: `${k.watch} watch · ${k.insufficientData} insufficient data`, id: "scope-risk" },
          { label: "Requiring intervention", value: `${k.projectsRequiringIntervention.count}`, hint: k.projectsRequiringIntervention.projectIds.join(", ") || "None", id: "scope-intervention" },
        ].map((x) => (
          <Card key={x.id} className="p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{x.label}</p>
            <p data-testid={x.id} className="mt-1 text-xl font-semibold text-navy-900">{x.value}</p>
            <p className="text-[11px] text-slate-500">{x.hint}</p>
          </Card>
        ))}
      </section>
      <p data-testid="scope-description" className="-mt-2 text-xs text-slate-500">{intel.scope.description} {k.notes.staleIncluded}</p>

      <Card>
        <CardHeader title={`${formatCount(intel.projects.length)} project${intel.projects.length === 1 ? "" : "s"}`} description="Projections are illustrative constant-pace estimates, not guarantees. Unknown values sort last." />
        {intel.projects.length === 0 ? <div className="p-5"><EmptyState title="No project matches" message="No monitored project matches these filters." /></div> : (
          <>
          <ul data-testid="project-cards" className="divide-y divide-slate-100 md:hidden">
            {intel.projects.map((row) => (
              <li key={row.projectId} data-testid={`project-card-${row.projectId}`}>
                <Link href={`/projects/${encodeURIComponent(row.projectId)}`} className="flex flex-col gap-2 px-4 py-3.5 hover:bg-slate-50">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0"><span className="block font-medium text-navy-900">{row.projectName}</span><span className="block text-xs text-slate-500">{row.projectId} · {row.clientName} · {row.market}</span></span>
                    <RiskBadge level={row.riskLevel} label={row.riskLabel} />
                  </span>
                  <ProgressBar pct={row.completionPct} label={`${row.projectName} completion`} />
                  <span className="flex flex-wrap justify-between gap-x-3 text-xs text-slate-600">
                    <span>{formatCount(row.netValidCompletes)} / {formatCount(row.targetSample)} · {formatPct(row.completionPct)}</span>
                    <span>Shortfall {row.projectedShortfall === null ? UNKNOWN : formatCount(row.projectedShortfall)} · {formatRemaining(row.remainingDays, row.deadlinePassed)}</span>
                  </span>
                  <FreshnessBadge status={row.freshnessStatus} ageHours={row.freshnessAgeHours} />
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
          <TableWrap label="Monitored projects" testId="monitor-table">
            <thead>
              <tr>
                <SortHeader label="Project" sortKey="projectName" filters={filters} detail={detail} />
                <SortHeader label="Market / stage" sortKey="market" filters={filters} detail={detail} />
                <SortHeader label="Valid / target" sortKey="completionPct" filters={filters} detail={detail} />
                <SortHeader label="Pace required" sortKey="requiredPerDay" filters={filters} detail={detail} />
                <SortHeader label="Projected shortfall" sortKey="projectedShortfall" filters={filters} detail={detail} />
                {detail ? <><th className={th}>IR</th><th className={th}>LOI</th></> : null}
                <SortHeader label="Deadline" sortKey="deadlineAt" filters={filters} detail={detail} />
                <SortHeader label="Risk" sortKey="riskLevel" filters={filters} detail={detail} />
                <SortHeader label="Freshness" sortKey="freshness" filters={filters} detail={detail} />
              </tr>
            </thead>
            <tbody>{intel.projects.map((row) => <Row key={row.projectId} row={row} detail={detail} />)}</tbody>
          </TableWrap>
          </div>
          </>
        )}
      </Card>

      <Card>
        <CardHeader title="Attention in this scope" description="Rule-based issues for the projects above." />
        <AttentionQueue items={intel.attention.items} limit={6} note={intel.attention.note} />
      </Card>
    </div>
  );
}
