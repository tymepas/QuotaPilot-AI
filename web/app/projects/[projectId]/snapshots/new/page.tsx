import { ArrowLeft, Info } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { confirmSnapshotAction, previewSnapshotAction } from "@/app/actions";
import { ChangeFlow } from "@/components/ChangeFlow";
import { CountField, Field, FormSection, SelectField, inputClass } from "@/components/forms";
import { ErrorPanel, PageHeader } from "@/components/ui";
import { formatCount, formatDateTime, formatInZone, formatReported, STAGE_LABELS } from "@/lib/format";
import { BackendError, toErrorView, type ErrorView } from "@/lib/server/errors";
import { getProjectDetails, getProjectSnapshots, getProjectVendors } from "@/lib/server/fieldwork";
import { changeAvailability, requireOperator } from "@/lib/server/guard";
import type { Performance, Project, Snapshot, VendorsView } from "@/lib/schemas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Record a snapshot" };

type Loaded =
  | { ok: true; project: Project; performance: Performance; snapshots: Snapshot[]; vendors: VendorsView }
  | { ok: false; notFound: boolean; error: ErrorView };

async function load(projectId: string): Promise<Loaded> {
  try {
    const [details, history, vendors] = await Promise.all([getProjectDetails(projectId), getProjectSnapshots(projectId), getProjectVendors(projectId)]);
    return { ok: true, project: details.data.project, performance: details.data.performance, snapshots: history.data.snapshots, vendors: vendors.data };
  } catch (err) {
    const missing = err instanceof BackendError && (err.code === "NOT_FOUND" || err.code === "INVALID_INPUT");
    return { ok: false, notFound: missing, error: toErrorView(err) };
  }
}

const last = (value: number | null | undefined) => `Last recorded: ${formatReported(value)}.`;

export default async function RecordSnapshotPage({ params }: { params: Promise<{ projectId: string }> }) {
  const projectId = decodeURIComponent((await params).projectId);
  const path = `/projects/${encodeURIComponent(projectId)}/snapshots/new`;
  const operator = await requireOperator(path);
  const [result, availability] = await Promise.all([load(projectId), changeAvailability()]);

  const back = (
    <Link href={`/projects/${encodeURIComponent(projectId)}`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800">
      <ArrowLeft aria-hidden className="size-3.5" />
      Back to project
    </Link>
  );
  if (!result.ok) {
    if (result.notFound) notFound();
    return <div className="flex flex-col gap-6"><PageHeader eyebrow={back} title="Record a snapshot" /><ErrorPanel error={result.error} /></div>;
  }

  const { project, performance, snapshots, vendors } = result;
  const { observed } = performance;
  const current = snapshots.filter((snapshot) => snapshot.status !== "SUPERSEDED");
  const corrections = [
    { value: "", label: "No: this is a new observation" },
    ...[...current].reverse().map((snapshot) => ({ value: snapshot.snapshotId, label: `Yes: replace the snapshot observed ${formatDateTime(snapshot.snapshotAt)}` })),
  ];

  return (
    <div data-testid="snapshot-entry" data-project-id={project.projectId} className="flex flex-col gap-6">
      <PageHeader
        eyebrow={back}
        title="Record a fieldwork snapshot"
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono text-slate-700">{project.projectId}</span>
            <span>· {project.projectName}</span>
            <span>· {STAGE_LABELS[project.fieldworkStage] ?? project.fieldworkStage}</span>
          </span>
        }
      />

      <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-teal-700" />
        <span>
          Enter the figures exactly as your survey platform or supplier reports them. <span className="font-semibold text-slate-900">Every count is cumulative since fieldwork started</span>, not the change since the last snapshot.
          {" "}<span className="font-semibold text-slate-900">Leave a box empty when the source does not report it</span>; enter 0 only when the source reports zero. The backend recalculates every metric; nothing is calculated in this form.
        </span>
      </p>

      <ChangeFlow
        previewAction={previewSnapshotAction}
        confirmAction={confirmSnapshotAction}
        csrfToken={operator.csrfToken}
        changesEnabled={availability.enabled}
        changesNote={availability.reason}
        previewLabel="Preview snapshot"
        confirmLabel="Confirm and save snapshot"
      >
        <input type="hidden" name="projectId" value={project.projectId} />

        <FormSection
          title="Observation"
          description={`When the source observed these figures, not when you enter them. The time of entry is recorded separately by the server. Latest snapshot: ${formatDateTime(observed.asOf)}. Figures are evaluated as of ${formatDateTime(performance.referenceTime)} (this workspace's reference time).`}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Observed at (UTC)" name="snapshotAt" type="datetime-local" required
              hint={`Date and time in UTC. Project time zone: ${project.timezone} (deadline ${formatInZone(project.deadlineAt, project.timezone)}).`} />
            <SelectField label="Is this a correction?" name="correctsSnapshotId" options={corrections}
              hint="A correction replaces one stored snapshot. The replaced snapshot is kept in the history, marked as superseded." />
          </div>
        </FormSection>

        <FormSection title="Completes and quality review" description="Net valid completes = gross completes minus confirmed rejections. Completes pending review are shown separately and are not deducted.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <CountField label="Gross completes" name="grossCompletes" required hint={last(observed.grossCompletes)} />
            <CountField label="Confirmed rejected completes" name="rejectedCompletes" required hint={last(observed.rejectedCompletes)} />
            <CountField label="Completes pending quality review" name="pendingReviewCompletes" hint={last(observed.pendingReviewCompletes)} />
          </div>
        </FormSection>

        <FormSection title="Traffic outcomes" description="Used for incidence and conversion. Each is optional; a missing figure makes the metrics that need it unavailable rather than zero.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <CountField label="Starts" name="starts" hint={last(observed.starts)} />
            <CountField label="Screening terminates" name="terminates" hint={last(observed.terminates)} />
            <CountField label="Over-quotas" name="overQuotas" hint={last(observed.overQuotas)} />
            <CountField label="Qualified over-quotas" name="qualifiedOverQuotas" hint={`Only if the source says which over-quotas qualified. ${last(observed.qualifiedOverQuotas)}`} />
            <CountField label="Dropouts" name="dropouts" hint={last(observed.dropouts)} />
            <CountField label="Technical failures" name="technicalFailures" hint={last(observed.technicalFailures)} />
          </div>
        </FormSection>

        <FormSection title="Interview length and source-reported incidence">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Median LOI (minutes)" name="medianLoiMinutes" type="number" inputMode="decimal" min="0.1" step="0.1" placeholder="Not reported"
              hint={`Expected ${observed.expectedLoiMinutes} minutes.`} />
            <Field label="Incidence reported by the source (%)" name="reportedIncidencePct" type="number" inputMode="decimal" min="0" max="100" step="0.01" placeholder="Not reported"
              hint="Only when the source gives a rate. It is kept separate from the incidence calculated from counts." />
          </div>
        </FormSection>

        {project.quotaGroups.length > 0 ? (
          <FormSection
            title="Quota cells"
            testId="snapshot-quota-section"
            description="Net valid completes in each cell at the same observation time. Optional: an empty cell is recorded as not reported. Cells of different groups overlap and are never added together."
          >
            <div className="flex flex-col gap-5">
              {project.quotaGroups.map((group) => {
                const view = performance.quota.groups.find((item) => item.groupId === group.groupId);
                return (
                  <div key={group.groupId}>
                    <h3 className="text-sm font-medium text-slate-900">
                      {group.name} <span className="font-normal text-slate-500">· {group.kind === "INTERLOCKED" ? "interlocked" : "marginal"}: {group.dimensions.join(" × ")}</span>
                    </h3>
                    <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {group.cells.map((cell) => {
                        const latest = view?.cells.find((item) => item.cellId === cell.cellId)?.netValidCompletes;
                        return (
                          <div key={cell.cellId}>
                            <label htmlFor={`quota:${cell.cellId}`} className="block text-xs font-medium text-slate-700">
                              {cell.label} <span className="font-normal text-slate-500">(target {formatCount(cell.target)})</span>
                            </label>
                            <input id={`quota:${cell.cellId}`} name={`quota:${cell.cellId}`} type="number" min="0" step="1" inputMode="numeric" placeholder="Not reported" className={inputClass} />
                            <p className="mt-1 text-xs text-slate-500">{last(latest)}</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </FormSection>
        ) : null}

        {vendors.vendors.length > 0 ? (
          <FormSection
            title="Vendors"
            testId="snapshot-vendor-section"
            description="Cumulative figures per vendor at the same observation time. Optional: fill in only the vendors that reported. Vendor figures are a separate grain and are never added to the project figures."
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                <caption className="sr-only">Vendor observations</caption>
                <thead>
                  <tr className="text-slate-600">
                    <th scope="col" className="py-1 pr-2 font-medium">Vendor</th>
                    <th scope="col" className="px-2 py-1 font-medium">Gross completes</th>
                    <th scope="col" className="px-2 py-1 font-medium">Confirmed rejected</th>
                    <th scope="col" className="px-2 py-1 font-medium">Pending review</th>
                    <th scope="col" className="px-2 py-1 font-medium">Starts</th>
                    <th scope="col" className="px-2 py-1 font-medium">Terminates</th>
                    <th scope="col" className="px-2 py-1 font-medium">Dropouts</th>
                  </tr>
                </thead>
                <tbody>
                  {vendors.vendors.map((vendor) => (
                    <tr key={vendor.vendorId} className="align-top">
                      <th scope="row" className="py-1.5 pr-2 font-medium text-slate-800">
                        {vendor.vendorName}
                        <span className="block font-mono font-normal text-slate-500">{vendor.vendorId}</span>
                        <span className="block font-normal text-slate-500">Last gross: {formatReported(vendor.latest?.grossCompletes)}</span>
                      </th>
                      {(["grossCompletes", "rejectedCompletes", "pendingReviewCompletes", "starts", "terminates", "dropouts"] as const).map((field) => (
                        <td key={field} className="px-2 py-1.5">
                          <input
                            aria-label={`${vendor.vendorName}: ${field}`}
                            name={`vendor:${vendor.vendorId}:${field}`}
                            type="number" min="0" step="1" inputMode="numeric" placeholder="—"
                            className={`${inputClass} mt-0 py-1.5`}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </FormSection>
        ) : null}
      </ChangeFlow>
    </div>
  );
}
