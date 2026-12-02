import { formatCount, formatDateTime, formatDecimal, OPERATION_LABELS, signedCount, SOURCE_LABELS } from "@/lib/format";
import type { AuditTrail, Snapshot } from "@/lib/schemas";

const unknownCell = <span className="text-slate-400">Not reported</span>;
const count = (value: number | null) => (value === null ? unknownCell : formatCount(value));

/**
 * Every stored observation of a project, oldest first: when the source observed it, when
 * and how it was recorded here, and whether a later correction replaced it.
 */
export function SnapshotHistory({ snapshots }: { snapshots: Snapshot[] }) {
  if (snapshots.length === 0) return <p className="p-5 text-sm text-slate-500">No snapshots.</p>;
  return (
    <div className="overflow-x-auto">
      <table data-testid="snapshot-table" className="w-full min-w-[1040px] border-collapse text-left text-sm">
        <caption className="sr-only">Fieldwork snapshots</caption>
        <thead>
          <tr className="border-b border-slate-200 text-xs font-medium uppercase tracking-wide text-slate-500">
            <th scope="col" className="py-3 pl-5 pr-3 font-medium">Observed by source</th>
            <th scope="col" className="px-3 py-3 font-medium">Recorded here</th>
            <th scope="col" className="px-3 py-3 text-right font-medium">Starts</th>
            <th scope="col" className="px-3 py-3 text-right font-medium">Gross</th>
            <th scope="col" className="px-3 py-3 text-right font-medium">Rejected</th>
            <th scope="col" className="px-3 py-3 text-right font-medium">Pending review</th>
            <th scope="col" className="px-3 py-3 text-right font-medium">Net valid</th>
            <th scope="col" className="px-3 py-3 text-right font-medium">Net change</th>
            <th scope="col" className="py-3 pl-3 pr-5 text-right font-medium">Median LOI</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {snapshots.map((s) => {
            const superseded = s.status === "SUPERSEDED";
            return (
              <tr key={s.snapshotId} data-testid={`snapshot-row-${s.snapshotId}`} data-status={s.status} data-source={s.sourceKind} className={superseded ? "bg-slate-50 text-slate-500" : undefined}>
                <td className="whitespace-nowrap py-2.5 pl-5 pr-3 text-slate-700">
                  <span data-testid="snapshot-observed-at" className={superseded ? "line-through" : undefined}>{formatDateTime(s.snapshotAt)}</span>
                  {superseded ? <span data-testid="snapshot-superseded" className="ml-2 rounded border border-slate-300 px-1 py-px text-[10px] font-semibold uppercase tracking-wide text-slate-600">Superseded</span> : null}
                  {s.corrects ? <span data-testid="snapshot-correction" className="ml-2 rounded border border-teal-300 bg-teal-50 px-1 py-px text-[10px] font-semibold uppercase tracking-wide text-teal-800">Correction</span> : null}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-600">
                  <span data-testid="snapshot-recorded-at">{formatDateTime(s.recordedAt)}</span>
                  <span className="block text-slate-500">{SOURCE_LABELS[s.sourceKind] ?? s.sourceKind}</span>
                </td>
                <td className="px-3 py-2.5 text-right text-slate-700">{count(s.starts)}</td>
                <td className="px-3 py-2.5 text-right text-slate-700">{formatCount(s.grossCompletes)}</td>
                <td className="px-3 py-2.5 text-right text-slate-700">{formatCount(s.rejectedCompletes)}</td>
                <td className="px-3 py-2.5 text-right text-slate-700">{count(s.pendingReviewCompletes)}</td>
                <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{formatCount(s.netValidCompletes)}</td>
                <td data-testid="snapshot-net-change"
                  className={`px-3 py-2.5 text-right font-medium ${s.netChangeSincePrevious !== null && s.netChangeSincePrevious < 0 ? "text-red-700" : "text-slate-700"}`}>
                  {signedCount(s.netChangeSincePrevious)}
                </td>
                <td className="py-2.5 pl-3 pr-5 text-right text-slate-700">
                  {s.medianLoiMinutes === null ? unknownCell : `${formatDecimal(s.medianLoiMinutes)} min`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Recorded changes that touched this project, newest first. */
export function AuditTrailList({ trail }: { trail: AuditTrail }) {
  return (
    <div data-testid="audit-trail" data-total={trail.total} className="p-5">
      {trail.events.length === 0 ? (
        <p data-testid="audit-empty" className="text-sm text-slate-500">No change has been recorded for this project. Its data comes from the workspace&apos;s starting data set.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {trail.events.map((event) => (
            <li key={event.eventId} data-testid="audit-event" data-operation={event.operation} data-event-type={event.eventType ?? "CHANGE"} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
              <span className="font-medium text-slate-900">{OPERATION_LABELS[event.operation] ?? event.operation}</span>
              {event.eventType === "REPLAY" ? (
                <span data-testid="audit-replay" className="rounded border border-slate-300 px-1 py-px text-[10px] font-semibold uppercase tracking-wide text-slate-600">Repeat: nothing changed</span>
              ) : null}
              <span className="text-slate-600">by <span data-testid="audit-actor" className="font-medium text-slate-800">{event.actor}</span> · {formatDateTime(event.occurredAt)}</span>
              <span className="font-mono text-xs text-slate-500">{event.eventId}{event.importId ? ` · ${event.importId}` : ""}{event.rulesVersion ? ` · rules ${event.rulesVersion}` : ""}</span>
            </li>
          ))}
        </ol>
      )}
      {trail.total > trail.events.length ? <p className="mt-3 text-xs text-slate-500">Showing the latest {trail.events.length} of {formatCount(trail.total)} events.</p> : null}
      <p className="mt-4 text-xs text-slate-500">{trail.note}</p>
    </div>
  );
}
