import type { Metadata } from "next";
import { capacityBasisLabel, FindingList, Note, QuotaCellRef, ShareBar, TableWrap, td, th } from "@/components/analytics/common";
import { loadProject, ProjectFailure, ProjectFrame } from "@/components/analytics/ProjectFrame";
import { Card, CardHeader, EmptyState } from "@/components/ui";
import { formatAge, formatCount, formatDateTime, formatMoney, formatPace, formatPct, formatReported, UNKNOWN } from "@/lib/format";
import { getDeliveryForecast, getProjectDetails, getVendorIntelligence } from "@/lib/server/fieldwork";
import { quotaCellNames, type QuotaCellNames } from "@/lib/quotas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Vendor intelligence" };

const BASIS = (basis: string | null | undefined) => (basis === "VALID_COMPLETE" ? "per valid complete" : basis === "GROSS_COMPLETE" ? "per gross complete" : "basis not declared");
const STATUS_STYLE: Record<string, string> = {
  CONFIRMED: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  UNCONFIRMED: "bg-amber-50 text-amber-900 ring-amber-200",
  UNKNOWN: "bg-slate-100 text-slate-700 ring-slate-300",
  DECLINED: "bg-red-50 text-red-800 ring-red-200",
};
const TIMING: Record<string, string> = { BEFORE_DEADLINE: "Before the deadline", AFTER_DEADLINE: "After the deadline", OVERDUE: "Overdue: reconfirm", NOT_STATED: "Not stated" };

export default async function VendorsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const id = decodeURIComponent(projectId);
  const result = await loadProject(async () => {
    const [vendors, forecast, cellNames] = await Promise.all([
      getVendorIntelligence(id), getDeliveryForecast(id),
      // Quota cell names come from the project's own quota definitions; unresolved cells keep their ID.
      getProjectDetails(id).then((r): QuotaCellNames => quotaCellNames(r.data.project.quotaGroups), (): QuotaCellNames => ({})),
    ]);
    return { v: vendors.data, risk: forecast.data.risk, cellNames };
  });
  if (!result.ok) return <ProjectFailure result={result} title="Vendor intelligence" />;
  const { v, risk, cellNames } = result.data;
  const commitments = v.vendors.flatMap((vendor) => vendor.commitments.map((c) => ({ ...c, vendorName: vendor.vendorName })));

  return (
    <ProjectFrame
      project={{ ...v.context, risk }}
      view="vendors"
      title="Vendor intelligence"
      description="Each vendor's allocation, delivery, rates with their own denominators, pace and stated capacity. Vendors are compared only where volume allows; no composite vendor score is formed, and missing data is never read as poor performance."
    >
      {!v.tracked ? <EmptyState title="No vendors tracked" message="No vendor is allocated to this project. Import a vendor allocation to monitor vendors." /> : (
        <>
          <Card>
            <CardHeader title="Findings" description="Rule-based. A higher rate is a reason to follow up, not proof that a vendor is at fault." />
            <div className="p-5"><FindingList findings={v.findings} testId="vendor-findings" /></div>
          </Card>

          <Card>
            <CardHeader title="Vendor performance" description="Latest cumulative vendor observation. Vendor figures are a separate grain from project snapshots and are never added to them. The bar shows each vendor's own allocation filled; it is not a ranking or a vendor score." />
            <TableWrap label="Vendor performance" testId="vendor-table">
              <thead>
                <tr>
                  <th className={th}>Vendor</th><th className={th}>Allocated</th><th className={th}>Valid delivered</th><th className={th}>Remaining allocation</th>
                  <th className={th}>Rejection rate</th><th className={th}>IR ({v.incidencePolicy === "POLICY_B" ? "Policy B" : "Policy A"})</th><th className={th}>Median LOI</th><th className={th}>Pace</th><th className={th}>Agreed CPI</th><th className={th}>Observed</th>
                </tr>
              </thead>
              <tbody>
                {v.vendors.map((vendor) => {
                  const l = vendor.latest;
                  return (
                    <tr key={vendor.vendorId} data-testid={`vendor-row-${vendor.vendorId}`} data-reporting={vendor.coverage.reporting ? "true" : "false"}>
                      <td className={td}><span className="font-medium text-navy-900">{vendor.vendorName}</span><span className="block font-mono text-[11px] text-slate-400">{vendor.vendorId}</span></td>
                      <td className={td}>{formatReported(vendor.capacityBreakdown.allocatedCompletes)}</td>
                      <td className={`${td} min-w-36`} data-testid="vendor-valid">{l ? formatCount(l.validCompletes) : "Not reported"}
                        {l && l.allocationFilledPct !== null ? (
                          <span data-testid="vendor-allocation-progress" className="mt-1 block">
                            <span className="block text-xs text-slate-500">{formatCount(l.validCompletes)} / {formatReported(vendor.capacityBreakdown.allocatedCompletes)} · {formatPct(l.allocationFilledPct)} of allocation</span>
                            <span className="mt-1 block max-w-32"><ShareBar pct={l.allocationFilledPct} label={`${vendor.vendorName}: share of allocation delivered`} /></span>
                          </span>
                        ) : null}
                      </td>
                      <td className={td}>{formatCount(vendor.capacityBreakdown.remainingAllocation)}</td>
                      <td className={td} data-testid="vendor-rejection">{l ? (l.rejectionRatePct === null ? "Not reported" : <>{formatPct(l.rejectionRatePct)}<span className="block text-xs text-slate-500">{formatCount(l.rejectedCompletes)} of {formatCount(l.grossCompletes)} gross{vendor.graded.rejection === false ? " · low volume" : ""}</span></>) : "—"}</td>
                      <td className={td}>{l ? (l.calculatedIncidencePct === null ? <span className="text-xs text-slate-500">Not calculable</span> : <>{formatPct(l.calculatedIncidencePct)}<span className="block text-xs text-slate-500">{formatCount(l.incidenceDenominator)} screened</span></>) : "—"}</td>
                      <td className={td}>{l && l.medianLoiMinutes !== null ? `${l.medianLoiMinutes} min` : "Not reported"}</td>
                      <td className={td}>{formatPace(vendor.pace.observedValidPerDay)}</td>
                      <td className={td}>{vendor.allocation?.cpi === null || vendor.allocation?.cpi === undefined ? "Not known" : <>{formatMoney(vendor.allocation.cpi, vendor.allocation.currency)}<span className="block text-xs text-slate-500">{BASIS(vendor.allocation.cpiBasis)}</span></>}</td>
                      <td className={`${td} text-xs`}>{vendor.freshness.latestObservedAt ? <>{formatDateTime(vendor.freshness.latestObservedAt)}<span className="block text-slate-500">{formatAge(vendor.freshness.ageHours)} old</span></> : "No observation"}
                        {vendor.coverage.missingFields.length > 0 ? <span className="block text-slate-500">Not reported: {vendor.coverage.missingFields.join(", ")}</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </TableWrap>
          </Card>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card data-testid="rejection-comparison">
              <CardHeader title="Rejection rate comparison" description={`${v.comparison.basis} Graded from ${v.comparison.rejection.minGrossCompletes} gross completes.`} />
              <TableWrap label="Rejection rate comparison">
                <thead><tr><th className={th}>Vendor</th><th className={th}>Rate</th><th className={th}>Others pooled</th><th className={th}>Gap</th></tr></thead>
                <tbody>
                  {v.comparison.rejection.rows.map((r) => (
                    <tr key={r.vendorId} data-testid={`rejection-${r.vendorId}`}>
                      <td className={td}>{r.vendorName}</td><td className={td}>{formatPct(r.rejectionRatePct)}</td><td className={td}>{formatPct(r.othersPooledRatePct)}</td>
                      <td className={`${td} font-semibold`}>{r.gapPoints === null ? UNKNOWN : `${r.gapPoints > 0 ? "+" : ""}${r.gapPoints} pts`}</td>
                    </tr>
                  ))}
                  {v.comparison.rejection.notComparable.map((r) => (
                    <tr key={`nc-${r.vendorId}`}><td className={td}>{r.vendorId}</td><td className={td} colSpan={3}><span className="text-xs text-slate-500">Not compared: {r.reason === "BELOW_MINIMUM_VOLUME" ? "below minimum volume" : "rejections not reported"}</span></td></tr>
                  ))}
                </tbody>
              </TableWrap>
              <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
                Incidence compared for {v.comparison.incidence.rows.length} vendor(s).{v.comparison.incidence.notComparable.length > 0 ? ` Not compared: ${v.comparison.incidence.notComparable.map((n) => `${n.vendorId} (${n.reason.toLowerCase().replaceAll("_", " ")})`).join(", ")}.` : ""}
                <span className="block">{v.comparison.cpi.note} {v.comparison.cpi.groups.map((g) => `${g.currency} ${BASIS(g.cpiBasis)}: ${g.vendors.map((x) => `${x.vendorId} ${x.cpi}`).join(", ")}`).join(" · ")}</span>
              </div>
            </Card>

            <Card data-testid="commitments">
              <CardHeader title="Capacity and commitments" description="A confirmed commitment, an unconfirmed estimate and unknown capacity are kept apart. Only a confirmed commitment is relied on." />
              {commitments.length === 0 ? <p className="p-5 text-sm text-slate-600">No additional capacity has been recorded.</p> : (
                <TableWrap label="Capacity and commitments">
                  <thead><tr><th className={th}>Commitment</th><th className={th}>Status</th><th className={th}>Additional valid</th><th className={th}>Deliver by</th><th className={th}>CPI</th><th className={th}>Updated</th></tr></thead>
                  <tbody>
                    {commitments.map((c) => (
                      <tr key={c.commitmentId} data-testid={`commitment-${c.commitmentId}`} data-status={c.status}>
                        <td className={td}><span className="font-mono text-xs">{c.commitmentId}</span><span className="block text-xs text-slate-500">{c.vendorName} · {c.scope === "QUOTA_CELL" && c.quotaCellId ? <QuotaCellRef cellId={c.quotaCellId} names={cellNames} /> : "whole project"}</span></td>
                        <td className={td}><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${STATUS_STYLE[c.status]}`}>{c.status.charAt(0) + c.status.slice(1).toLowerCase()}</span><span data-testid="capacity-basis" data-basis={c.capacityBasis ?? "UNDECLARED"} className="mt-1 block text-[11px] text-slate-600">{capacityBasisLabel(c.capacityBasis)}</span></td>
                        <td className={td}>{c.additionalValidCompletes === null ? "Unknown" : `+${formatCount(c.additionalValidCompletes)}`}</td>
                        <td className={`${td} text-xs`}>{c.deliverBy ? formatDateTime(c.deliverBy) : "—"}<span className="block text-slate-500">{TIMING[c.timing]}</span></td>
                        <td className={`${td} text-xs`}>{c.cpi === null ? "Not known" : <>{formatMoney(c.cpi, c.currency)}<span className="block text-slate-500">{BASIS(c.cpiBasis)}</span></>}</td>
                        <td className={`${td} text-xs`}>{formatDateTime(c.updatedAt)}{c.possiblyOutOfDate ? <span className="block text-amber-800">{formatAge(c.ageHours)} old</span> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              )}
            </Card>
          </div>
          <Note>{v.notes.join(" ")}</Note>
        </>
      )}
    </ProjectFrame>
  );
}
