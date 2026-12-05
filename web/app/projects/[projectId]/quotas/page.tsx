import type { Metadata } from "next";
import Link from "next/link";
import { CellStatusBadge, cellFill, FindingList, Note, TableWrap, td, th } from "@/components/analytics/common";
import { loadProject, ProjectFailure, ProjectFrame } from "@/components/analytics/ProjectFrame";
import { Card, CardHeader, EmptyState, ProgressBar } from "@/components/ui";
import { formatCount, formatDateTime, formatPace, formatPct } from "@/lib/format";
import { getDeliveryForecast, getQuotaIntelligence } from "@/lib/server/fieldwork";
import type { QuotaCellIntel, QuotaIntelligence } from "@/lib/schemas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quota intelligence" };

const DELIVERY_LABELS: Record<string, string> = {
  DELIVERED: "Delivered as specified: target covered and every hard cell met",
  TARGET_COVERED_HARD_QUOTA_UNMET: "Target covered, but a hard quota cell is unmet: not delivered as specified",
  TARGET_COVERED_HARD_QUOTA_UNKNOWN: "Target covered, but a hard cell has no observation: delivery as specified is unknown",
  TARGET_COVERED_NO_QUOTAS_TRACKED: "Target covered; no quota groups are tracked",
  IN_PROGRESS: "In progress",
  UNKNOWN: "Unknown: no current observation",
};

function CellRow({ cell }: { cell: QuotaCellIntel }) {
  return (
    <tr data-testid={`quota-cell-${cell.cellId}`} data-status={cell.status} data-enforcement={cell.enforcement}>
      <td className={td}>
        <span className="font-medium text-navy-900">{cell.label}</span>
        <span className="block font-mono text-[11px] text-slate-400">{cell.cellId}</span>
      </td>
      <td className={td}><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${cell.enforcement === "HARD" ? "bg-navy-50 text-navy-800" : "bg-slate-100 text-slate-600"}`}>{cell.enforcement === "HARD" ? "Hard" : "Soft"}</span></td>
      <td className={td}>{formatCount(cell.target)}</td>
      <td className={td} data-testid="cell-valid">{cell.validCompletes === null ? "Not reported" : formatCount(cell.validCompletes)}</td>
      <td className={td} data-testid="cell-remaining">{formatCount(cell.remainingSample)}</td>
      <td className={`${td} min-w-32`}>
        <ProgressBar pct={cell.completionPct} label={`${cell.label} completion`} />
        <span className="text-xs text-slate-500">{formatPct(cell.completionPct)}{cell.lagPoints !== null && cell.lagPoints > 0 ? ` · ${cell.lagPoints} pts behind overall` : ""}</span>
      </td>
      <td className={td}>{formatPace(cell.pace.requiredPerDay)}<span className="block text-xs text-slate-500">observed {formatPace(cell.pace.observedPerDay)}</span></td>
      <td className={td} data-testid="cell-projection">{cell.projection ? <>{formatCount(cell.projection.projectedAtDeadline)}<span className="block text-xs text-slate-500">{cell.projection.projectedShortfall > 0 ? `${formatCount(cell.projection.projectedShortfall)} short` : "no shortfall"}</span></> : <span className="text-xs text-slate-500">Not projected</span>}</td>
      <td className={td}>
        <CellStatusBadge status={cell.status} />
        {cell.reasons.length > 0 ? <ul className="mt-1 max-w-64 text-[11px] text-slate-600">{cell.reasons.map((r) => <li key={r.code}>{r.message}</li>)}</ul> : null}
      </td>
      <td className={`${td} text-xs`}>{cell.observedAt ? formatDateTime(cell.observedAt) : "—"}<span className="block text-slate-500">{cell.freshness.status === "NO_DATA" ? "No data" : cell.freshness.status.toLowerCase()}</span></td>
    </tr>
  );
}

function Matrix({ group }: { group: QuotaIntelligence["groups"][number] }) {
  if (!group.matrix) return null;
  const byId = new Map(group.cells.map((c) => [c.cellId, c]));
  const { matrix } = group;
  return (
    <div className="overflow-x-auto px-5 pt-4" role="region" aria-label={`${group.name} matrix`} tabIndex={0}>
      <table data-testid={`quota-matrix-${group.groupId}`} className="min-w-[420px] border-separate border-spacing-1 text-sm">
        <thead>
          <tr>
            <th className="px-2 py-1 text-left text-xs font-medium text-slate-500">{matrix.rowDimension} \ {matrix.columnDimension}</th>
            {matrix.columns.map((c) => <th key={c} scope="col" className="px-2 py-1 text-left text-xs font-semibold text-slate-700">{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {matrix.rows.map((row, ri) => (
            <tr key={row}>
              <th scope="row" className="px-2 py-1 text-left text-xs font-semibold text-slate-700">{row}</th>
              {matrix.cells[ri].map((cellId, ci) => {
                const cell = cellId ? byId.get(cellId) : null;
                if (!cell) return <td key={ci} className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-400">No cell</td>;
                return (
                  <td key={ci} data-testid={`matrix-cell-${cell.cellId}`} data-status={cell.status} className={`rounded-lg px-3 py-2 ring-1 ring-inset ${cellFill(cell.status)}`}>
                    <span className="block text-sm font-semibold text-navy-900">{formatCount(cell.validCompletes)} / {formatCount(cell.target)}</span>
                    <span className="block text-xs text-slate-600">{formatPct(cell.completionPct)}{cell.projection && cell.projection.projectedShortfall > 0 ? ` · ${formatCount(cell.projection.projectedShortfall)} projected short` : ""}</span>
                    <CellStatusBadge status={cell.status} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function QuotaPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const id = decodeURIComponent(projectId);
  const result = await loadProject(async () => {
    const [quota, forecast] = await Promise.all([getQuotaIntelligence(id), getDeliveryForecast(id)]);
    return { quota: quota.data, risk: forecast.data.risk };
  });
  if (!result.ok) return <ProjectFailure result={result} title="Quota intelligence" />;
  const { quota, risk } = result.data;
  const s = quota.summary;

  return (
    <ProjectFrame
      project={{ ...quota.context, risk, cellAlerts: quota.outstandingHardRequirements }}
      view="quotas"
      title="Quota intelligence"
      description="Hard and soft cells with their own pace and illustrative projection. Overlapping groups are shown separately and never added together; joint feasibility is not inferred from marginal counts."
    >
      {!quota.tracked ? (
        <EmptyState title="No quota groups tracked" message="No quota groups were registered for this project, so only the total target is monitored." />
      ) : (
        <>
          <section aria-label="Quota summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="col-span-2 p-4" data-testid="quota-delivery-status" data-status={quota.deliveryStatus}>
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Delivery against the specification</p>
              <p className="mt-1 text-sm font-semibold text-navy-900">{DELIVERY_LABELS[quota.deliveryStatus] ?? quota.deliveryStatus}</p>
              <p className="mt-1 text-xs text-slate-500">Net valid {formatCount(quota.netValidCompletes)} of {formatCount(quota.targetSample)} target</p>
            </Card>
            <Card className="p-4" data-testid="quota-hard-summary">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Hard cells</p>
              <p className="mt-1 text-2xl font-semibold text-navy-900">{s.hardCellsMet} / {s.hardCells} met</p>
              <p className="text-xs text-slate-500">{s.hardCellsUnmet} unmet · {s.hardCellsUnknown} without data · {s.softCells} soft</p>
            </Card>
            <Card className="p-4" data-testid="quota-risk-summary">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Cells flagged</p>
              <p className="mt-1 text-2xl font-semibold text-navy-900">{s.critical + s.atRisk}</p>
              <p className="text-xs text-slate-500">{s.critical} critical · {s.atRisk} at risk · {s.watch} watch</p>
            </Card>
          </section>

          <Note testId="joint-feasibility">
            <span className="font-semibold">Joint feasibility: {quota.jointFeasibility.status === "NOT_ESTABLISHED" ? "not established" : quota.jointFeasibility.status === "OBSERVED" ? "observed" : "not applicable"}.</span> {quota.jointFeasibility.message}
          </Note>

          <Card>
            <CardHeader title="Findings" description="Rule-based. A cell projection is an illustrative constant-pace estimate, not a forecast." />
            <div className="p-5"><FindingList findings={quota.findings} testId="quota-findings" /></div>
          </Card>

          <Card>
            <CardHeader
              title="Outstanding hard requirements"
              description="Hard cells not yet met, most urgent first. Each cell stands alone: cells of different groups are never added up."
              action={<Link href={`/projects/${encodeURIComponent(quota.context.projectId)}/recovery`} className="text-xs font-semibold text-teal-700 hover:text-teal-800">Simulate recovery</Link>}
            />
            {quota.outstandingHardRequirements.length === 0 ? <p className="p-5 text-sm text-slate-600">Every hard cell is met.</p> : (
              <TableWrap label="Outstanding hard requirements" testId="outstanding-hard">
                <thead><tr><th className={th}>Cell</th><th className={th}>Group</th><th className={th}>Valid / target</th><th className={th}>Remaining</th><th className={th}>Required / observed pace</th><th className={th}>Projected shortfall</th><th className={th}>Status</th></tr></thead>
                <tbody>
                  {quota.outstandingHardRequirements.map((c) => (
                    <tr key={c.cellId} data-testid={`outstanding-${c.cellId}`}>
                      <td className={`${td} font-medium`}>{c.label}</td>
                      <td className={td}>{c.groupName}</td>
                      <td className={td}>{formatCount(c.validCompletes)} / {formatCount(c.target)}</td>
                      <td className={td}>{formatCount(c.remainingSample)}</td>
                      <td className={td}>{formatPace(c.requiredPerDay)} / {formatPace(c.observedPerDay)}</td>
                      <td className={`${td} font-semibold`}>{c.projectedShortfall === null ? "Not projected" : formatCount(c.projectedShortfall)}</td>
                      <td className={td}><CellStatusBadge status={c.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>

          {quota.groups.map((group) => (
            <Card key={group.groupId} data-testid={`quota-group-${group.groupId}`} data-kind={group.kind}>
              <CardHeader
                title={`${group.name} (${group.kind === "INTERLOCKED" ? "interlocked" : "marginal"})`}
                description={<>Dimensions: {group.dimensions.join(" × ")}. {group.mutuallyExclusive && group.exhaustive ? "Declared mutually exclusive and exhaustive." : "Not a declared partition of the target."} {group.remainingNote}{group.remainingSample !== null ? ` Remaining across this group: ${formatCount(group.remainingSample)}.` : ""}</>}
              />
              <Matrix group={group} />
              <TableWrap label={`${group.name} cells`} testId={`quota-table-${group.groupId}`}>
                <thead>
                  <tr><th className={th}>Cell</th><th className={th}>Type</th><th className={th}>Target</th><th className={th}>Valid</th><th className={th}>Remaining</th><th className={th}>Completion</th><th className={th}>Pace required</th><th className={th}>Projected at deadline</th><th className={th}>Status</th><th className={th}>Observed</th></tr>
                </thead>
                <tbody>{group.cells.map((cell) => <CellRow key={cell.cellId} cell={cell} />)}</tbody>
              </TableWrap>
              {group.cells.some((c) => c.vendors.length > 0 || c.falls.length > 0) ? (
                <ul className="flex flex-col gap-1 border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
                  {group.cells.filter((c) => c.vendors.length > 0).map((c) => (
                    <li key={`v-${c.cellId}`} data-testid={`cell-vendors-${c.cellId}`}>
                      <span className="font-semibold">{c.label}, by vendor (separate grain, not added to the cell):</span> {c.vendors.map((v) => `${v.vendorName} ${formatCount(v.validCompletes)} valid`).join("; ")}
                      {c.commitments.length > 0 ? ` · Commitments: ${c.commitments.map((m) => `${m.commitmentId} ${m.status.toLowerCase()} ${m.additionalValidCompletes === null ? "unknown" : `+${m.additionalValidCompletes}`}`).join("; ")}` : ""}
                    </li>
                  ))}
                  {group.cells.filter((c) => c.falls.length > 0).map((c) => (
                    <li key={`f-${c.cellId}`}><span className="font-semibold">{c.label}:</span> count fell {c.falls.map((f) => `by ${f.fall} (${formatDateTime(f.toAt)})`).join(", ")}; the requirement reopened.</li>
                  ))}
                </ul>
              ) : null}
            </Card>
          ))}
          <Note>{quota.notes.join(" ")}</Note>
        </>
      )}
    </ProjectFrame>
  );
}
