import type { Metadata } from "next";
import Link from "next/link";
import { Note, TableWrap, td, th } from "@/components/analytics/common";
import { StageBadge } from "@/components/status";
import { CopilotLink } from "@/components/copilot/CopilotLink";
import { Card, CardHeader, EmptyState, ErrorPanel, PageHeader } from "@/components/ui";
import { formatCount, formatDateTime, formatMoney, formatPct } from "@/lib/format";
import { toErrorView } from "@/lib/server/errors";
import { getPortfolioVendors } from "@/lib/server/fieldwork";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Vendor Intelligence" };

const BASIS = (basis: string | null) => (basis === "VALID_COMPLETE" ? "per valid" : basis === "GROSS_COMPLETE" ? "per gross" : "basis not declared");

export default async function VendorOverviewPage() {
  const header = (
    <PageHeader
      title="Vendor Intelligence"
      description="Each vendor across the projects it supplies. Totals add each project's latest observation only; rates are pooled from counts, never averaged. Audiences differ between projects, so this is context for follow-up, not a vendor score."
    >
      <CopilotLink guide="portfolio-vendors" label="Ask the copilot which projects need vendor follow-up" />
    </PageHeader>
  );
  let data;
  try {
    data = (await getPortfolioVendors()).data;
  } catch (err) {
    return <div className="flex flex-col gap-6">{header}<ErrorPanel error={toErrorView(err)} /></div>;
  }
  return (
    <div className="flex flex-col gap-5">
      {header}
      {data.vendors.length === 0 ? <EmptyState title="No vendors" message="No vendor is recorded in this workspace." /> : data.vendors.map((v) => (
        <Card key={v.vendorId} data-testid={`portfolio-vendor-${v.vendorId}`}>
          <CardHeader
            title={`${v.vendorName} (${v.vendorId})`}
            description={`${v.projectCount} project(s), ${v.reportingProjectCount} reporting. Valid completes across reporting projects: ${formatCount(v.totals.validCompletes)} · pooled rejection rate ${formatPct(v.totals.pooledRejectionRatePct)} on ${formatCount(v.totals.pooledGrossCompletes)} gross.`}
          />
          <TableWrap label={`${v.vendorName} projects`}>
            <thead><tr><th className={th}>Project</th><th className={th}>Valid / allocated</th><th className={th}>Rejection rate</th><th className={th}>Agreed CPI</th><th className={th}>Additional capacity</th><th className={th}>Latest observation</th></tr></thead>
            <tbody>
              {v.projects.map((p) => (
                <tr key={p.projectId} data-testid={`portfolio-vendor-${v.vendorId}-${p.projectId}`}>
                  <td className={td}><Link href={`/projects/${encodeURIComponent(p.projectId)}/vendors`} className="font-medium text-navy-900 hover:underline">{p.projectName}</Link><span className="block text-xs text-slate-500">{p.projectId} · {p.market}</span>{p.fieldworkStage ? <StageBadge stage={p.fieldworkStage} /> : null}</td>
                  <td className={td}>{p.validCompletes === null ? "Not reported" : formatCount(p.validCompletes)} / {p.allocatedCompletes === null ? "not stated" : formatCount(p.allocatedCompletes)}<span className="block text-xs text-slate-500">{p.allocationFilledPct === null ? "" : `${formatPct(p.allocationFilledPct)} filled`}</span></td>
                  <td className={td}>{p.rejectionRatePct === null ? "Not reported" : formatPct(p.rejectionRatePct)}{p.rejectionGraded === false ? <span className="block text-xs text-slate-500">low volume</span> : null}</td>
                  <td className={td}>{p.cpi === null ? "Not known" : <>{formatMoney(p.cpi, p.currency)}<span className="block text-xs text-slate-500">{BASIS(p.cpiBasis)}</span></>}</td>
                  <td className={`${td} text-xs`}>Confirmed +{formatCount(p.capacity.confirmedAdditionalCompletes)} · unconfirmed +{formatCount(p.capacity.unconfirmedAdditionalCompletes)}{p.capacity.unknownCount > 0 ? ` · ${p.capacity.unknownCount} unknown` : ""}</td>
                  <td className={`${td} text-xs`}>{p.latestObservedAt ? formatDateTime(p.latestObservedAt) : "No observation"}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <p className="border-t border-slate-100 px-5 py-2 text-[11px] text-slate-500">{v.totals.note}</p>
        </Card>
      ))}
      <Note>{data.notes.join(" ")}</Note>
    </div>
  );
}
