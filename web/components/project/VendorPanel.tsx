import { formatCount, formatDateTime, formatMoney, formatPct, UNKNOWN } from "@/lib/format";
import type { VendorsView } from "@/lib/schemas";
import { QuotaCellRef } from "@/components/analytics/common";
import type { QuotaCellNames } from "@/lib/quotas";

const COMMITMENT_STYLE: Record<string, { label: string; className: string }> = {
  CONFIRMED: { label: "Confirmed", className: "border-emerald-300 bg-emerald-50 text-emerald-900" },
  UNCONFIRMED: { label: "Unconfirmed", className: "border-amber-300 bg-amber-50 text-amber-900" },
  UNKNOWN: { label: "Unknown", className: "border-slate-300 bg-slate-50 text-slate-700" },
  DECLINED: { label: "Declined", className: "border-slate-300 bg-white text-slate-600" },
};

const reported = (value: number | null | undefined) => (value === null || value === undefined ? <span className="text-slate-400">Not reported</span> : formatCount(value));

/**
 * Vendor allocations, the latest vendor observations and stated capacity. Vendor figures are
 * their own grain: they are shown beside the project figures and never added to them.
 */
export function VendorPanel({ view, cellNames = {} }: { view: VendorsView; cellNames?: QuotaCellNames }) {
  if (!view.tracked) {
    return <p data-testid="vendors-not-tracked" className="p-5 text-sm text-slate-500">No vendor allocation is recorded for this project. Vendor data is not tracked: unknown, not zero.</p>;
  }
  const commitments = view.vendors.flatMap((vendor) => vendor.commitments.map((commitment) => ({ vendor, commitment })));
  return (
    <div data-testid="vendor-panel" className="flex flex-col">
      <div className="overflow-x-auto">
        <table data-testid="vendor-table" className="w-full min-w-[920px] border-collapse text-left text-sm">
          <caption className="sr-only">Vendors supplying this project</caption>
          <thead>
            <tr className="border-b border-slate-200 text-xs font-medium uppercase tracking-wide text-slate-500">
              <th scope="col" className="py-3 pl-5 pr-3 font-medium">Vendor</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Allocated</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Gross</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Rejected</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Pending review</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Valid</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Rejection rate</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">Allocation filled</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">CPI</th>
              <th scope="col" className="py-3 pl-3 pr-5 font-medium">Observed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {view.vendors.map((vendor) => {
              const latest = vendor.latest;
              return (
                <tr key={vendor.vendorId} data-testid={`vendor-row-${vendor.vendorId}`} className="align-top">
                  <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-slate-900">
                    {vendor.vendorName}
                    <span className="block font-mono text-xs font-normal text-slate-500">
                      {vendor.vendorId}{vendor.allocation && vendor.allocation.status !== "ACTIVE" ? ` · ${vendor.allocation.status.toLowerCase()}` : ""}
                    </span>
                  </th>
                  <td className="px-3 py-2.5 text-right text-slate-700">{reported(vendor.allocation?.allocatedCompletes)}</td>
                  {latest ? (
                    <>
                      <td className="px-3 py-2.5 text-right text-slate-700">{formatCount(latest.grossCompletes)}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{reported(latest.rejectedCompletes)}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{reported(latest.pendingReviewCompletes)}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{formatCount(latest.validCompletes)}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{formatPct(latest.rejectionRatePct)}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{formatPct(latest.allocationFilledPct)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-700">{formatMoney(latest.cpi ?? vendor.allocation?.cpi, latest.currency ?? vendor.allocation?.currency)}</td>
                      <td className="whitespace-nowrap py-2.5 pl-3 pr-5 text-slate-700">{formatDateTime(latest.observedAt)}</td>
                    </>
                  ) : (
                    <td colSpan={8} className="px-3 py-2.5 pr-5 text-slate-500">No observation reported for this vendor yet.</td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {view.vendors.some((vendor) => vendor.byQuota.length > 0) ? (
        <div data-testid="vendor-by-quota" className="border-t border-slate-100 px-5 py-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Vendor by quota cell</h3>
          <ul className="mt-2 flex flex-col gap-1 text-sm text-slate-700">
            {view.vendors.flatMap((vendor) => vendor.byQuota.map((entry) => (
              <li key={`${vendor.vendorId}-${entry.cellId}`}>
                <span className="font-medium text-slate-900">{vendor.vendorName}</span> in {entry.groupName}, {entry.label}:{" "}
                {entry.validCompletes === null ? `${formatCount(entry.grossCompletes)} gross` : `${formatCount(entry.validCompletes)} valid`} as of {formatDateTime(entry.observedAt)}
              </li>
            )))}
          </ul>
        </div>
      ) : null}

      <div data-testid="vendor-commitments" className="border-t border-slate-100 px-5 py-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Stated additional capacity</h3>
        {commitments.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No vendor has stated additional capacity. Unknown, not zero.</p>
        ) : (
          <>
            <p data-testid="vendor-capacity" className="mt-2 text-sm text-slate-700">
              <span className="font-semibold text-slate-900">{formatCount(view.capacity.confirmedAdditionalCompletes)}</span> additional valid completes confirmed
              {" "}· {formatCount(view.capacity.unconfirmedAdditionalCompletes)} stated but unconfirmed
              {view.capacity.unknownCount > 0 ? ` · ${formatCount(view.capacity.unknownCount)} request${view.capacity.unknownCount === 1 ? "" : "s"} with no answer yet` : ""}.
              {" "}Only confirmed capacity should be relied on.
            </p>
            <ul className="mt-3 flex flex-col gap-2">
              {commitments.map(({ vendor, commitment }) => {
                const style = COMMITMENT_STYLE[commitment.status] ?? COMMITMENT_STYLE.UNKNOWN;
                return (
                  <li key={commitment.commitmentId} data-testid={`commitment-${commitment.commitmentId}`} data-status={commitment.status} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-slate-700">
                    <span className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${style.className}`}>{style.label}</span>
                    <span className="font-medium text-slate-900">{vendor.vendorName}</span>
                    <span>
                      {commitment.additionalValidCompletes === null ? "volume not stated" : `${formatCount(commitment.additionalValidCompletes)} additional valid completes`}
                      {commitment.quotaCellId ? <> for <QuotaCellRef cellId={commitment.quotaCellId} names={cellNames} /></> : ""}
                      {commitment.deliverBy ? ` by ${formatDateTime(commitment.deliverBy)}` : ""}
                      {commitment.cpi !== null ? ` at ${formatMoney(commitment.cpi, commitment.currency)}` : ""}
                    </span>
                    <span className="text-xs text-slate-500">{commitment.sourceNote ?? UNKNOWN} · updated {formatDateTime(commitment.updatedAt)}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      {view.notes.length > 0 ? (
        <ul className="list-disc space-y-1 border-t border-slate-100 px-5 py-4 pl-9 text-xs text-slate-500">
          {view.notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      ) : null}
    </div>
  );
}
