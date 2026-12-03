import type { Metadata } from "next";
import { FindingList, Facts, Note, ShareBar, TableWrap, td, th } from "@/components/analytics/common";
import { loadProject, ProjectFailure, ProjectFrame } from "@/components/analytics/ProjectFrame";
import { TimeSeriesChart } from "@/components/analytics/TimeSeriesChart";
import { Card, CardHeader, EmptyState } from "@/components/ui";
import { formatCount, formatDateTime, formatDecimal, formatPct, formatReported, signedCount, UNKNOWN } from "@/lib/format";
import { getDeliveryForecast, getSurveyPerformance } from "@/lib/server/fieldwork";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Survey performance" };

const KIND_LABELS: Record<string, string> = {
  NO_OBSERVATION: "No observation",
  FIRST_OBSERVED_DAY: "First observed day",
  CONSECUTIVE_DAY_CHANGE: "Change since previous day",
  MULTI_DAY_INTERVAL: "Multi-day interval",
};

const points = (value: number | null) => (value === null ? UNKNOWN : `${value > 0 ? "+" : ""}${formatDecimal(value)} pts`);

export default async function SurveyPerformancePage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const id = decodeURIComponent(projectId);
  const result = await loadProject(async () => {
    const [perf, forecast] = await Promise.all([getSurveyPerformance(id), getDeliveryForecast(id)]);
    return { perf: perf.data, risk: forecast.data.risk };
  });
  if (!result.ok) return <ProjectFailure result={result} title="Survey performance" />;
  const { perf, risk } = result.data;
  const { traffic, incidence, loi, intervals, calendarDays, checkpoints } = perf;
  const ctx = perf.context;

  return (
    <ProjectFrame
      project={{ ...ctx, risk }}
      view="performance"
      title="Survey performance"
      description={<>Traffic outcomes, incidence under the project&apos;s {incidence.policyLabel}, LOI, interval changes and local calendar days. Counts are cumulative; changes are differences between observations. Findings are rule-based, and possible causes are hypotheses.</>}
    >
      <Card>
        <CardHeader title="Findings" description="Deterministic rule-based findings with their evidence. Not AI-generated analysis." />
        <div className="p-5"><FindingList findings={perf.findings} testId="perf-findings" /></div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card data-testid="traffic-outcomes" data-complete={traffic.complete ? "true" : "false"}>
          <CardHeader title="Traffic outcomes" description={`Latest snapshot ${formatDateTime(traffic.asOf)}. Shares are of starts (${formatReported(traffic.starts)}).`} />
          <div className="flex flex-col gap-3 p-5">
            {traffic.categories.length === 0 ? <EmptyState title="No traffic reported" message={traffic.note} /> : (
              <ul className="flex flex-col gap-2.5">
                {traffic.categories.map((c) => (
                  <li key={c.key} data-testid={`outcome-${c.key}`} className="grid grid-cols-[9rem_1fr_6rem] items-center gap-3 text-sm">
                    <span className="text-slate-700">{c.label}</span>
                    <ShareBar pct={c.shareOfStartsPct} label={c.label} />
                    <span className="text-right font-semibold tabular-nums text-navy-900" data-testid="outcome-count">
                      {c.reported ? formatCount(c.count) : "Not reported"}{c.shareOfStartsPct !== null ? <span className="ml-1 text-xs font-normal text-slate-500">{formatPct(c.shareOfStartsPct)}</span> : null}
                    </span>
                  </li>
                ))}
                {traffic.inProgress ? (
                  <li data-testid="outcome-inProgress" data-exact={traffic.inProgress.isExact ? "true" : "false"} className="grid grid-cols-[9rem_1fr_6rem] items-center gap-3 text-sm">
                    <span className="text-slate-700">In progress</span>
                    <ShareBar pct={traffic.inProgress.shareOfStartsPct} label="In progress" tone="bg-slate-400" />
                    <span className="text-right font-semibold tabular-nums text-navy-900">
                      {traffic.inProgress.isExact ? formatCount(traffic.inProgress.exact) : traffic.inProgress.upperBound === null ? UNKNOWN : `at most ${formatCount(traffic.inProgress.upperBound)}`}
                    </span>
                  </li>
                ) : null}
              </ul>
            )}
            <Note testId="traffic-note">{traffic.note}{traffic.qualifiedOverQuotas !== undefined && traffic.qualifiedOverQuotas !== null ? ` Qualified over-quotas: ${formatCount(traffic.qualifiedOverQuotas)}.` : ""}</Note>
            {traffic.qualityOfGrossCompletes ? (
              <Facts testId="gross-breakdown" items={[
                { label: "Gross completes", value: formatCount(traffic.qualityOfGrossCompletes.grossCompletes) },
                { label: "of which confirmed rejections", value: formatCount(traffic.qualityOfGrossCompletes.confirmedRejections), hint: "Part of gross completes, not another outcome" },
                { label: "of which pending review", value: formatReported(traffic.qualityOfGrossCompletes.pendingReview) },
                { label: "Net valid completes", value: formatCount(traffic.qualityOfGrossCompletes.netValidCompletes) },
                { label: "Conversion (completes / starts)", value: formatPct(perf.conversion.pct), hint: "A different measure from incidence" },
              ]} />
            ) : null}
          </div>
        </Card>

        <Card data-testid="incidence-panel" data-policy={incidence.policy} data-compatible={incidence.comparability.compatible ? "true" : "false"}>
          <CardHeader title={`Incidence (${incidence.policyLabel})`} description={incidence.definition} />
          <div className="flex flex-col gap-4 p-5">
            <Facts items={[
              { label: "Expected", value: formatPct(incidence.expectedPct) },
              { label: "Cumulative (calculated)", testId: "incidence-cumulative", value: formatPct(incidence.cumulative.pct), hint: `${formatCount(incidence.cumulative.denominator)} screened · ${points(incidence.cumulative.deviation.points)} · ${formatPct(incidence.cumulative.deviation.relativePct)} relative` },
              { label: "Before the recent window", testId: "incidence-earlier", value: incidence.earlier ? formatPct(incidence.earlier.pct) : UNKNOWN, hint: incidence.earlier ? `${formatCount(incidence.earlier.denominator)} screened, to ${incidence.earlier.toSnapshotId}${incidence.earlier.graded === false ? " · below minimum volume" : ""}` : "No earlier window" },
              { label: "Recent window", testId: "incidence-recent", value: incidence.recent ? formatPct(incidence.recent.pct) : UNKNOWN, hint: incidence.recent ? `${formatCount(incidence.recent.denominator)} screened over ${incidence.recent.hours} h · ${points(incidence.recent.deviation.points)}${incidence.recent.graded === false ? " · below minimum volume" : ""}` : "Fewer than two snapshots" },
              { label: "Source-reported (separate definition)", testId: "incidence-source-reported", value: formatPct(incidence.sourceReported.pct), hint: "Never compared or combined with the calculated rate" },
              { label: "Minimum screened before grading", value: formatCount(incidence.minScreened) },
            ]} />
            <TimeSeriesChart
              testId="incidence-chart"
              unit="%"
              yDomain={[0, "auto"]}
              references={[{ y: incidence.expectedPct, label: `Expected ${incidence.expectedPct}%` }]}
              series={[
                { key: "calculated", label: `Calculated (${incidence.policyLabel}, cumulative)`, color: "#0d9488" },
                { key: "reported", label: "Source-reported", color: "#1e4f8f", dashed: true },
              ]}
              points={perf.series.map((s) => ({ at: s.snapshotAt, calculated: s.cumulativeIncidencePct, reported: s.reportedIncidencePct }))}
            />
            <Note testId="incidence-comparability">{incidence.comparability.note} {incidence.deviationNote}</Note>
          </div>
        </Card>
      </div>

      <Card data-testid="loi-panel" data-above={loi.aboveTolerance === null ? "unknown" : loi.aboveTolerance ? "true" : "false"}>
        <CardHeader title="Length of interview" description={loi.scope} />
        <div className="grid grid-cols-1 gap-5 p-5 lg:grid-cols-3">
          <Facts items={[
            { label: "Expected", value: `${formatDecimal(loi.expectedMinutes)} min` },
            { label: `Observed (${loi.statistic.toLowerCase()})`, testId: "loi-observed", value: loi.observedMinutes === null ? "Not reported" : `${formatDecimal(loi.observedMinutes)} min`, hint: loi.observedMinutes === null && loi.lastReportedAt ? `Last reported ${formatDateTime(loi.lastReportedAt)}: ${loi.lastReportedMinutes} min` : undefined },
            { label: "Deviation", testId: "loi-deviation", value: loi.deviationMinutes === null ? UNKNOWN : `${loi.deviationMinutes > 0 ? "+" : ""}${formatDecimal(loi.deviationMinutes)} min (${formatPct(loi.deviationPct)})` },
            { label: "Tolerance", value: `up to ${formatPct(Math.round((loi.toleranceRatio - 1) * 1000) / 10)} above expected` },
          ]} />
          <div className="lg:col-span-2">
            <TimeSeriesChart
              testId="loi-chart"
              unit="min"
              yDomain={[0, "auto"]}
              references={[{ y: loi.expectedMinutes, label: `Expected ${loi.expectedMinutes} min` }, { y: Math.round(loi.expectedMinutes * loi.toleranceRatio * 10) / 10, label: "Tolerance", color: "#f59e0b" }]}
              series={[{ key: "loi", label: "Median LOI (as reported)", color: "#0d9488" }]}
              points={loi.series.map((s) => ({ at: s.snapshotAt, loi: s.medianLoiMinutes }))}
            />
          </div>
        </div>
        <div className="border-t border-slate-100 px-5 py-3"><Note>{loi.note}</Note></div>
      </Card>

      <Card>
        <CardHeader title="Changes between observations" description="Differences of cumulative counts between consecutive current snapshots, over the actual elapsed time. Interval incidence uses the same policy and is shown only where the definition did not change." />
        <TableWrap testId="interval-table" label="Changes between observations">
          <thead>
            <tr>
              <th className={th}>From → to (UTC)</th><th className={th}>Hours</th><th className={th}>Gross</th><th className={th}>Rejections</th><th className={th}>Net valid</th>
              <th className={th}>Terminates</th><th className={th}>Over-quotas</th><th className={th}>Dropouts</th><th className={th}>Interval IR</th>
            </tr>
          </thead>
          <tbody>
            {intervals.length === 0 ? <tr><td className={td} colSpan={9}>Fewer than two current snapshots: no interval yet.</td></tr> : intervals.map((i) => (
              <tr key={i.toSnapshotId} data-testid={`interval-${i.toSnapshotId}`} data-fell={i.netValidFell ? "true" : "false"} className={i.netValidFell ? "bg-orange-50/60" : undefined}>
                <td className={`${td} whitespace-nowrap text-xs`}>{formatDateTime(i.fromAt)} → {formatDateTime(i.toAt)}{i.beforeFullLaunch ? <span className="ml-1 rounded bg-indigo-50 px-1 text-[10px] text-indigo-800">soft launch</span> : null}</td>
                <td className={td}>{formatDecimal(i.hours)}</td>
                <td className={td}>{signedCount(i.changes.grossCompletes ?? null)}</td>
                <td className={td}>{signedCount(i.changes.rejectedCompletes ?? null)}</td>
                <td className={`${td} font-semibold`} data-testid="interval-net">{signedCount(i.changes.netValidCompletes ?? null)}</td>
                <td className={td}>{signedCount(i.changes.terminates ?? null)}</td>
                <td className={td}>{signedCount(i.changes.overQuotas ?? null)}</td>
                <td className={td}>{signedCount(i.changes.dropouts ?? null)}</td>
                <td className={td} data-testid="interval-ir">{i.incidence.pct === null ? <span className="text-xs text-slate-500">{i.incidence.reason === "DEFINITION_CHANGED" ? "Definition changed" : i.incidence.reason === "COUNTS_NOT_REPORTED" ? "Not reported" : UNKNOWN}</span> : <>{formatPct(i.incidence.pct)}<span className="block text-[11px] text-slate-500">{formatCount(i.incidence.denominator)} screened{i.incidence.belowMinimumVolume ? ", low volume" : ""}</span></>}</td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      </Card>

      <Card data-testid="calendar-days" data-supported={calendarDays.supported ? "true" : "false"}>
        <CardHeader title={`Calendar days (${calendarDays.timezone})`} description={calendarDays.convention} />
        {!calendarDays.supported || calendarDays.days.length === 0 ? (
          <p className="p-5 text-sm text-slate-600">{calendarDays.message}</p>
        ) : (
          <>
            <TableWrap label="Calendar days" testId="calendar-table">
              <thead>
                <tr><th className={th}>Local date</th><th className={th}>Day</th><th className={th}>Observations</th><th className={th}>Net valid at last observation</th><th className={th}>Change</th><th className={th}>Interval</th></tr>
              </thead>
              <tbody>
                {calendarDays.days.map((d) => (
                  <tr key={d.date} data-testid={`day-${d.date}`} data-kind={d.kind}>
                    <td className={`${td} whitespace-nowrap font-medium`}>{d.date}{d.dayLengthHours !== 24 ? <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] text-slate-600">{d.dayLengthHours} h day</span> : null}</td>
                    <td className={`${td} text-xs`}>{KIND_LABELS[d.kind]}</td>
                    <td className={td}>{d.observationCount === 0 ? <span className="text-slate-400">—</span> : d.observationCount}</td>
                    <td className={td}>{d.cumulative ? formatCount(d.cumulative.netValidCompletes) : <span className="text-slate-400">No figure</span>}</td>
                    <td className={`${td} font-semibold`} data-testid="day-change">{d.change ? signedCount(d.change.netValidCompletes) : "—"}</td>
                    <td className={`${td} text-xs text-slate-600`}>
                      {d.change ? <>{formatDecimal(d.change.intervalHours)} h{d.change.spansDays > 1 ? ` over ${d.change.spansDays} days` : ""}{d.change.estimatedNetPerDay !== null ? <span className="block text-amber-800">Estimate: {formatDecimal(d.change.estimatedNetPerDay)}/day average, not daily delivery</span> : null}</> : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
            <div className="border-t border-slate-100 px-5 py-3"><Note>{calendarDays.message}</Note></div>
          </>
        )}
      </Card>

      <Card data-testid="checkpoints">
        <CardHeader title="Completion checkpoints" description={checkpoints.note} />
        <TableWrap label="Completion checkpoints">
          <thead>
            <tr><th className={th}>Checkpoint</th><th className={th}>Net valid needed</th><th className={th}>First observation at or above</th><th className={th}>Reached between</th><th className={th}>Fieldwork time elapsed</th><th className={th}>Rejection rate</th><th className={th}>Cumulative IR</th><th className={th}>Median LOI</th></tr>
          </thead>
          <tbody>
            {checkpoints.items.map((c) => (
              <tr key={c.checkpointPct} data-testid={`checkpoint-${c.checkpointPct}`} data-reached={c.reached ? "true" : "false"}>
                <td className={`${td} font-semibold`}>{c.checkpointPct}%</td>
                <td className={td}>{formatCount(c.thresholdCompletes)}</td>
                <td className={td}>{c.observation ? <><span className="font-mono text-xs">{c.observation.snapshotId}</span><span className="block text-xs text-slate-500">{formatCount(c.observation.netValidCompletes)} net valid{c.observation.localDate ? ` · ${c.observation.localDate} local` : ""}</span>{c.observation.fellBelowLaterAt ? <span className="block text-xs text-orange-800">Fell back below at {formatDateTime(c.observation.fellBelowLaterAt)}</span> : null}</> : <span className="text-slate-500">Not reached · {formatCount(c.remainingToCheckpoint)} to go</span>}</td>
                <td className={`${td} text-xs`}>{c.observation ? <>{formatDateTime(c.observation.reachedAfter)} and {formatDateTime(c.observation.reachedBy)}</> : "—"}</td>
                <td className={td}>{c.observation ? formatPct(c.observation.elapsedSharePct) : "—"}</td>
                <td className={td}>{c.observation ? formatPct(c.observation.rejectionRatePct) : "—"}</td>
                <td className={td}>{c.observation ? formatPct(c.observation.cumulativeIncidencePct) : "—"}</td>
                <td className={td}>{c.observation && c.observation.medianLoiMinutes !== null ? `${c.observation.medianLoiMinutes} min` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      </Card>

      <Note testId="corrections-note">{perf.corrections.note} {perf.corrections.supersededCount > 0 ? `${perf.corrections.supersededCount} superseded snapshot(s): ${perf.corrections.superseded.map((s) => s.snapshotId).join(", ")}.` : "No snapshot of this project has been corrected."}</Note>
    </ProjectFrame>
  );
}
