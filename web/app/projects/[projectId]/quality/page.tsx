import type { Metadata } from "next";
import { Facts, FindingList, Note, TableWrap, td, th } from "@/components/analytics/common";
import { loadProject, ProjectFailure, ProjectFrame } from "@/components/analytics/ProjectFrame";
import { TimeSeriesChart } from "@/components/analytics/TimeSeriesChart";
import { SnapshotHistory } from "@/components/project/History";
import { Card, CardHeader } from "@/components/ui";
import { formatCount, formatDateTime, formatDecimal, formatPct, formatReported, signedCount } from "@/lib/format";
import { getDeliveryForecast, getProjectSnapshots, getQualityIntelligence } from "@/lib/server/fieldwork";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quality and history" };

export default async function QualityPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const id = decodeURIComponent(projectId);
  const result = await loadProject(async () => {
    const [quality, forecast, history] = await Promise.all([getQualityIntelligence(id), getDeliveryForecast(id), getProjectSnapshots(id)]);
    return { q: quality.data, risk: forecast.data.risk, snapshots: history.data.snapshots };
  });
  if (!result.ok) return <ProjectFailure result={result} title="Quality and history" />;
  const { q, risk, snapshots } = result.data;
  const p = q.position;

  return (
    <ProjectFrame
      project={{ ...q.context, risk }}
      view="quality"
      title="Quality and history"
      description="Confirmed rejections, pending review and the replacement requirement, as counts reported by the source. No respondent-level records are held. The full snapshot history below keeps every corrected (superseded) record."
    >
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card data-testid="quality-position">
          <CardHeader title="Quality position" description={`Latest snapshot ${formatDateTime(p.asOf)}.`} />
          <div className="flex flex-col gap-4 p-5">
            <Facts items={[
              { label: "Gross completes", value: formatCount(p.grossCompletes) },
              { label: "Confirmed rejections", value: formatCount(p.confirmedRejections), testId: "quality-rejected" },
              { label: "Rejection rate", value: formatPct(p.rejectionRatePct), testId: "quality-rate", hint: `Watch ${p.thresholds.watchRatePct}% · at risk ${p.thresholds.atRiskRatePct}%${p.rejectionGraded === false ? ` · not graded below ${p.minGrossCompletes} gross` : ""}` },
              { label: "Pending quality review", value: formatReported(p.pendingReview), testId: "quality-pending", hint: "Not deducted from net valid" },
              { label: "Net valid completes", value: formatCount(p.netValidCompletes), testId: "quality-net" },
              { label: "Net valid if all pending were rejected", value: formatCount(p.netValidIfAllPendingRejected), hint: "Context only, not a prediction" },
              { label: "Outstanding sample", value: formatCount(p.outstandingSample), testId: "quality-outstanding" },
              { label: "of which replacement of rejections", value: formatCount(p.replacementRequirement), testId: "quality-replacement", hint: "Part of the outstanding sample, never added to it" },
              { label: "of which never delivered", value: formatCount(p.outstandingNotYetDelivered) },
            ]} />
          </div>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Rejection rate and pending review over time" description="Cumulative rejection rate at each current snapshot, against the project's thresholds." />
          <div className="p-5">
            <TimeSeriesChart
              testId="quality-chart"
              unit="%"
              yDomain={[0, "auto"]}
              references={[{ y: p.thresholds.watchRatePct, label: `Watch ${p.thresholds.watchRatePct}%`, color: "#f59e0b" }, { y: p.thresholds.atRiskRatePct, label: `At risk ${p.thresholds.atRiskRatePct}%`, color: "#f18a59" }]}
              series={[{ key: "rate", label: "Cumulative rejection rate", color: "#dc3c3d" }]}
              points={q.series.map((s) => ({ at: s.snapshotAt, rate: s.rejectionRatePct }))}
            />
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Findings" description="Rule-based." />
        <div className="p-5"><FindingList findings={q.findings} testId="quality-findings" /></div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Rejections confirmed between observations" description={q.intervalNote} />
          <TableWrap label="Rejections between observations" testId="quality-intervals">
            <thead><tr><th className={th}>To (UTC)</th><th className={th}>Hours</th><th className={th}>Gross added</th><th className={th}>Rejections confirmed</th><th className={th}>Net change</th></tr></thead>
            <tbody>
              {q.intervals.map((i) => (
                <tr key={i.toSnapshotId} data-fell={i.netValidFell ? "true" : "false"} className={i.netValidFell ? "bg-orange-50/60" : undefined}>
                  <td className={`${td} text-xs`}>{formatDateTime(i.toAt)}</td><td className={td}>{formatDecimal(i.hours)}</td>
                  <td className={td}>{signedCount(i.grossAdded)}</td><td className={td}>{signedCount(i.rejectionsConfirmed)}</td>
                  <td className={`${td} font-semibold`}>{signedCount(i.netChange)}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>
        <div className="flex flex-col gap-4">
          <Card data-testid="reopened-quota">
            <CardHeader title="Reopened quota requirements" description="Quota cells whose valid count fell between observations after rejections were confirmed. The lost completes are part of the cell's remaining figure, not added to it." />
            {q.reopenedQuotaRequirements.length === 0 ? <p className="p-5 text-sm text-slate-600">No quota cell count has fallen.</p> : (
              <TableWrap label="Reopened quota requirements">
                <thead><tr><th className={th}>Cell</th><th className={th}>Falls</th><th className={th}>Valid / target</th><th className={th}>Remaining</th></tr></thead>
                <tbody>
                  {q.reopenedQuotaRequirements.map((r) => (
                    <tr key={r.cellId} data-testid={`reopened-${r.cellId}`}>
                      <td className={td}>{r.label}<span className="block text-xs text-slate-500">{r.groupName} · {r.enforcement.toLowerCase()}</span></td>
                      <td className={td}>-{formatCount(r.totalFall)}<span className="block text-xs text-slate-500">{r.falls.map((f) => formatDateTime(f.toAt)).join(", ")}</span></td>
                      <td className={td}>{formatCount(r.validCompletes)} / {formatCount(r.target)}</td>
                      <td className={td}>{formatCount(r.remainingSample)}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>
          <Card data-testid="quality-vendors">
            <CardHeader title="Rejections by vendor" description={`${q.vendors.coverage.reportingRejections} of ${q.vendors.coverage.allocated} allocated vendor(s) report rejections. ${q.vendors.note}`} />
            {q.vendors.rows.length === 0 ? <p className="p-5 text-sm text-slate-600">No vendor is allocated.</p> : (
              <TableWrap label="Rejections by vendor">
                <thead><tr><th className={th}>Vendor</th><th className={th}>Rejected / gross</th><th className={th}>Rate</th><th className={th}>Pending</th></tr></thead>
                <tbody>
                  {q.vendors.rows.map((r) => (
                    <tr key={r.vendorId}>
                      <td className={td}>{r.vendorName}</td>
                      <td className={td}>{r.rejectedCompletes === null ? "Not reported" : `${formatCount(r.rejectedCompletes)} / ${formatCount(r.grossCompletes)}`}</td>
                      <td className={td}>{formatPct(r.rejectionRatePct)}{r.graded === false ? <span className="block text-xs text-slate-500">low volume</span> : null}</td>
                      <td className={td}>{formatReported(r.pendingReviewCompletes)}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader title="Snapshot history and corrections" description="Every snapshot, including corrected ones. Superseded records stay visible and take no part in the figures." />
        <SnapshotHistory snapshots={snapshots} />
      </Card>
      <Note>{Object.values(q.definitions).join(" ")} {q.notes.join(" ")}</Note>
    </ProjectFrame>
  );
}
