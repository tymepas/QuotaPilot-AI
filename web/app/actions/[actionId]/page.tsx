import { ArrowLeft, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OutcomeBadge } from "@/components/analytics/common";
import { ActionStatusBadge, ACTION_STATUS_LABELS, PendingDecisions } from "@/components/copilot/ActionStatus";
import { ActionStatusForm } from "@/components/copilot/ActionStatusForm";
import { Card, CardHeader, ErrorPanel, Metric, PageHeader } from "@/components/ui";
import { formatDateTime, formatMoney, OPERATION_LABELS, UNKNOWN } from "@/lib/format";
import type { OutcomeStatus } from "@/lib/schemas";
import { BackendError, toErrorView } from "@/lib/server/errors";
import { getRecoveryAction } from "@/lib/server/fieldwork";
import { changeAvailability } from "@/lib/server/guard";
import { csrfTokenFor, getSession } from "@/lib/server/session";

export const metadata: Metadata = { title: "Recovery action" };
export const dynamic = "force-dynamic";

const back = (
  <Link href="/actions" className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800">
    <ArrowLeft aria-hidden className="size-3.5" />Recovery actions
  </Link>
);

const PARAMETER_LABELS: Record<string, string> = {
  vendorId: "Vendor", commitmentId: "Commitment", quotaCellId: "Quota cell", completes: "Completes", extensionHours: "Extension requested (hours)", newTarget: "New target requested",
  amount: "Amount", currency: "Currency", note: "Note",
};

export default async function ActionPage({ params }: { params: Promise<{ actionId: string }> }) {
  const { actionId } = await params;
  let detail;
  try {
    detail = await getRecoveryAction(actionId);
  } catch (err) {
    if (err instanceof BackendError && (err.code === "NOT_FOUND" || err.code === "INVALID_INPUT")) notFound();
    return (
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={back} title="Recovery action" />
        <ErrorPanel error={toErrorView(err)} />
      </div>
    );
  }
  const { action, project, auditEvents, allowedTransitions, notice } = detail.data;
  const [session, availability] = await Promise.all([getSession(), changeAvailability()]);
  const result = action.scenarioResult;

  return (
    <div data-testid="action-detail" data-action-id={action.actionId} data-status={action.status} className="flex flex-col gap-5">
      <PageHeader
        eyebrow={back}
        title={action.actionTypeLabel}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span data-testid="action-id" className="font-mono text-slate-700">{action.actionId}</span>
            <span>· Internal follow-up for <Link href={`/projects/${action.projectId}`} className="font-semibold text-teal-700 hover:text-teal-800">{project?.projectName ?? action.projectId} ({action.projectId})</Link></span>
          </span>
        }
      >
        <ActionStatusBadge status={action.status} />
      </PageHeader>

      <p data-testid="action-internal-notice" className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">{notice}</p>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Approved internal task" description="Exactly what the operator reviewed and confirmed." />
          <div className="flex flex-col gap-4 px-5 py-4">
            <p data-testid="action-description" className="text-sm text-slate-900">{action.description}</p>
            {Object.keys(action.parameters).length > 0 ? (
              <dl data-testid="action-parameters" className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                {Object.entries(action.parameters).map(([key, value]) => <Metric key={key} label={PARAMETER_LABELS[key] ?? key} value={String(value)} testId={`action-parameter-${key}`} />)}
              </dl>
            ) : null}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Evidence the operator reviewed</h3>
              <div className="mt-1.5 overflow-x-auto">
                <table data-testid="action-evidence" className="w-full min-w-[520px] border-collapse text-left text-xs">
                  <thead><tr className="border-b border-slate-200 text-slate-500"><th scope="col" className="px-2 py-1.5 font-medium">Ref</th><th scope="col" className="px-2 py-1.5 font-medium">Evidence</th><th scope="col" className="px-2 py-1.5 font-medium">Value</th><th scope="col" className="px-2 py-1.5 font-medium">Tool</th><th scope="col" className="px-2 py-1.5 font-medium">Observed</th></tr></thead>
                  <tbody>
                    {action.evidence.map((e) => (
                      <tr key={e.ref} data-testid="action-evidence-row" data-ref={e.ref} className="border-b border-slate-100 align-top">
                        <td className="px-2 py-1.5 font-mono text-teal-800">{e.ref}</td>
                        <td className="px-2 py-1.5 text-slate-900">{e.label}</td>
                        <td className="px-2 py-1.5 font-semibold text-slate-900">{e.value === null ? "Not reported" : String(e.value)}{e.unit && e.unit !== "UTC" ? ` ${e.unit}` : ""}</td>
                        <td className="px-2 py-1.5 font-mono text-slate-600">{e.tool}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-slate-600">{e.observedAt ? formatDateTime(e.observedAt) : UNKNOWN}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                From investigation <span className="font-mono">{action.investigation.investigationId}</span> ({action.investigation.mode === "MOCK" ? "mock mode" : "live AI mode"}), question: &ldquo;{action.investigation.question}&rdquo;.
                Evidence digest <span className="font-mono">{action.evidenceDigest.slice(0, 16)}</span>.
              </p>
            </div>
            {result ? (
              <div data-testid="action-scenario">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Simulated scenario at the moment of approval</h3>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <OutcomeBadge status={result.status as OutcomeStatus} conditions={result.outcome.conditions} />
                  <span className="text-xs text-slate-600">Deterministic simulation, re-run by the backend when the action was recorded. A simulation, not an outcome.</span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                  <Metric label="Remaining shortfall (confirmed)" value={result.remainingShortfallConfirmed ?? UNKNOWN} testId="action-scenario-shortfall" />
                  <Metric label="Remaining shortfall (conditional)" value={result.remainingShortfallConditional ?? UNKNOWN} />
                  <Metric label="Incremental cost" value={result.costStatus === "KNOWN" ? formatMoney(result.totalCost, result.currency) : result.costStatus === "NONE" ? "None" : "Not fully known"} testId="action-scenario-cost" />
                </dl>
                {action.outstandingConditions.length > 0 ? (
                  <ul data-testid="action-conditions" className="mt-2 list-disc pl-5 text-xs text-slate-700">{action.outstandingConditions.map((c) => <li key={c.code} data-code={c.code}>{c.message}</li>)}</ul>
                ) : null}
              </div>
            ) : (
              <p data-testid="action-no-scenario" className="text-xs text-slate-600">This follow-up relies on no simulated scenario.</p>
            )}
          </div>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader title="Required external decisions" description="None of these has been given. Recording or completing this action does not give them." />
            <div className="px-5 py-4"><PendingDecisions decisions={action.requiredExternalApprovals} /></div>
          </Card>
          <Card>
            <CardHeader title="Operator approval" />
            <dl className="grid gap-3 px-5 py-4">
              <Metric label="Approved by" value={action.approval.approvedBy} testId="action-approved-by" />
              <Metric label="Approved at" value={formatDateTime(action.approval.approvedAt)} testId="action-approved-at" />
              <Metric label="Against store revision" value={action.approval.expectedRevision} testId="action-approved-revision" hint="Checked by the backend under its writer lock when it recorded the action." />
              <p className="flex items-start gap-1.5 text-xs text-slate-600"><ShieldCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-teal-700" />{action.approval.meaning}</p>
            </dl>
          </Card>
          {project ? (
            <Card>
              <CardHeader title="Project today" description="Unchanged by this action." />
              <dl className="grid gap-3 px-5 py-4">
                <Metric label="Fieldwork deadline" value={formatDateTime(project.deadlineAt)} testId="action-project-deadline" />
                <Metric label="Target sample" value={project.targetSample} />
              </dl>
            </Card>
          ) : null}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Action history" description="Every change of the internal status, with who made it." />
          <ol data-testid="action-history" className="flex flex-col gap-3 px-5 py-4">
            {action.history.map((h, i) => (
              <li key={`${h.at}-${i}`} data-testid="action-history-entry" data-event={h.event} data-to={h.toStatus} className="border-l-2 border-teal-600 pl-3 text-sm">
                <p className="font-semibold text-slate-900">{h.event === "RECORDED" ? "Recorded as an internal action" : `${h.fromStatus ? ACTION_STATUS_LABELS[h.fromStatus] : ""} to ${ACTION_STATUS_LABELS[h.toStatus]}`}</p>
                <p className="text-xs text-slate-600">{formatDateTime(h.at)} · by <span className="font-semibold">{h.by}</span></p>
                {h.note ? <p className="mt-0.5 text-xs text-slate-700">{h.note}</p> : null}
              </li>
            ))}
          </ol>
        </Card>
        <Card>
          <CardHeader title="Audit history" description="The audit events written in the same save as each change. Local hash-chained history: it detects edits made outside the application; it is not an externally anchored, tamper-proof audit system." />
          <ol data-testid="action-audit" className="flex flex-col gap-3 px-5 py-4">
            {auditEvents.map((e) => (
              <li key={e.eventId} data-testid="action-audit-event" data-operation={e.operation} data-seq={e.seq} className="text-sm">
                <p className="font-semibold text-slate-900">#{e.seq} · {OPERATION_LABELS[e.operation] ?? e.operation}</p>
                <p className="text-xs text-slate-600">{formatDateTime(e.occurredAt)} · by <span className="font-semibold">{e.actor}</span> · <span className="font-mono">{e.eventId}</span></p>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      <Card>
        <CardHeader title="Update the internal status" description="Tracks your own follow-up. Only a signed-in operator can change it." />
        <div className="px-5 py-4">
          {!availability.enabled ? (
            <p data-testid="action-status-unavailable" className="text-sm text-amber-900">{availability.reason}</p>
          ) : session ? (
            <ActionStatusForm key={`${action.status}-${action.history.length}`} actionId={action.actionId} status={action.status} allowed={allowedTransitions} csrfToken={csrfTokenFor(session)} />
          ) : (
            <p data-testid="action-status-sign-in" className="text-sm text-slate-700">
              <Link href={`/sign-in?next=${encodeURIComponent(`/actions/${action.actionId}`)}`} className="font-semibold text-teal-700 hover:text-teal-800">Sign in as the operator</Link> to change the internal status.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
