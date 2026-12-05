import { Bot, ListTodo } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ActionStatusBadge, ACTION_STATUS_LABELS, PendingDecisions } from "@/components/copilot/ActionStatus";
import { inputClass } from "@/components/forms";
import { Card, EmptyState, ErrorPanel, KpiCard, PageHeader } from "@/components/ui";
import { formatCount, formatDateTime } from "@/lib/format";
import { toErrorView } from "@/lib/server/errors";
import { listRecoveryActions } from "@/lib/server/fieldwork";
import { copilotHref } from "@/lib/copilot/guides";

export const metadata: Metadata = { title: "Recovery actions" };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (value: string | string[] | undefined): string => (typeof value === "string" ? value : "");
const STATUSES = ["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;

export default async function ActionsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const projectId = /^[A-Za-z]{2,4}-\d{3,6}$/.test(one(params.projectId)) ? one(params.projectId).toUpperCase() : "ALL";
  const status = (STATUSES as readonly string[]).includes(one(params.status).toUpperCase()) ? one(params.status).toUpperCase() : "ALL";

  let result;
  try {
    result = await listRecoveryActions(JSON.stringify({ projectId, status }));
  } catch (err) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Recovery actions" />
        <ErrorPanel error={toErrorView(err)} />
      </div>
    );
  }
  const { data } = result;
  const filtered = projectId !== "ALL" || status !== "ALL";

  return (
    <div data-testid="actions-page" data-total={data.total} className="flex flex-col gap-5">
      <PageHeader
        title="Recovery actions"
        description="Internal follow-ups that an operator approved from a copilot investigation. Each one is a tracking record: it sent nothing, deployed no sample and changed no deadline, quota, vendor commitment or budget. Client, vendor and commercial decisions are not tracked in this application yet, so they stay listed as pending; completing an internal task does not mean any of them was approved."
      >
        <Link href="/copilot" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Bot aria-hidden className="size-3.5" />AI Fieldwork Copilot</Link>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Open" value={formatCount(data.countsByStatus.OPEN)} icon={ListTodo} testId="actions-open" hint="Approved, not started" />
        <KpiCard label="In progress" value={formatCount(data.countsByStatus.IN_PROGRESS)} icon={ListTodo} testId="actions-in-progress" />
        <KpiCard label="Completed" value={formatCount(data.countsByStatus.COMPLETED)} icon={ListTodo} testId="actions-completed" hint="Internal task done" />
        <KpiCard label="External decisions pending" value={formatCount(data.externalDecisionsPending)} icon={ListTodo} testId="actions-pending-decisions" tone={data.externalDecisionsPending > 0 ? "attention" : "default"} hint="On open and in-progress actions" />
      </div>

      {/* Keyed on the query: after a navigation the fields show the filters that are applied, not old choices. */}
      <form key={`${projectId}:${status}`} method="get" data-testid="actions-filters" className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <label htmlFor="filter-project" className="block text-xs font-medium text-slate-700">Project</label>
          <select id="filter-project" name="projectId" defaultValue={projectId} data-testid="actions-filter-project" className={`${inputClass} min-w-48`}>
            <option value="ALL">All projects</option>
            {data.filterOptions.projects.map((p) => <option key={p.projectId} value={p.projectId}>{p.projectId}{p.projectName ? ` · ${p.projectName}` : ""}</option>)}
            {projectId !== "ALL" && !data.filterOptions.projects.some((p) => p.projectId === projectId) ? <option value={projectId}>{projectId}</option> : null}
          </select>
        </div>
        <div>
          <label htmlFor="filter-status" className="block text-xs font-medium text-slate-700">Internal status</label>
          <select id="filter-status" name="status" defaultValue={status} data-testid="actions-filter-status" className={`${inputClass} min-w-40`}>
            <option value="ALL">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{ACTION_STATUS_LABELS[s]}</option>)}
          </select>
        </div>
        <button type="submit" data-testid="actions-filter-apply" className="rounded-lg bg-navy-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-navy-800">Apply</button>
        {filtered ? <Link href="/actions" data-testid="actions-filter-clear" className="py-2 text-sm font-semibold text-teal-700 hover:text-teal-800">Clear filters</Link> : null}
        <p className="ml-auto text-xs text-slate-500"><span data-testid="actions-shown">{data.total}</span> of {data.totalRecorded} recorded</p>
      </form>

      {data.actions.length === 0 ? (
        <EmptyState
          title={data.totalRecorded === 0 ? "No action has been recorded" : "No action matches these filters"}
          message={data.totalRecorded === 0
            ? "Actions start from a copilot investigation: it can propose an internal follow-up, and a signed-in operator reviews and confirms it before it is recorded here with its evidence. Opening the copilot runs nothing until you choose to investigate."
            : "Change or clear the filters."}
          action={data.totalRecorded === 0 || projectId !== "ALL" ? (
            <Link
              href={copilotHref(projectId !== "ALL" ? projectId : null, projectId !== "ALL" ? "recovery-options" : "portfolio-attention")}
              data-testid="actions-start-investigation"
              className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800"
            >
              <Bot aria-hidden className="size-4" />Start a recovery investigation
            </Link>
          ) : null}
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table data-testid="actions-table" className="w-full min-w-[980px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th scope="col" className="px-3 py-2">Action</th>
                  <th scope="col" className="px-3 py-2">Project</th>
                  <th scope="col" className="px-3 py-2">Approved internal task</th>
                  <th scope="col" className="px-3 py-2">Evidence</th>
                  <th scope="col" className="px-3 py-2">Operator approval</th>
                  <th scope="col" className="px-3 py-2">Internal status</th>
                  <th scope="col" className="px-3 py-2">Required external decision</th>
                </tr>
              </thead>
              <tbody>
                {data.actions.map((a) => (
                  <tr key={a.actionId} data-testid="action-row" data-action-id={a.actionId} data-status={a.status} data-project-id={a.projectId} className="border-b border-slate-100 align-top">
                    <td className="px-3 py-2.5">
                      <Link href={`/actions/${a.actionId}`} data-testid="action-link" className="font-mono text-sm font-semibold text-teal-800 hover:underline">{a.actionId}</Link>
                      <p className="mt-0.5 text-xs text-slate-500">{a.historyCount} history {a.historyCount === 1 ? "entry" : "entries"}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <Link href={`/projects/${a.projectId}`} className="font-mono text-xs text-slate-800 hover:underline">{a.projectId}</Link>
                      <p className="text-xs text-slate-600">{a.projectName}</p>
                    </td>
                    <td className="max-w-[300px] px-3 py-2.5">
                      <p data-testid="action-type" className="font-semibold text-slate-900">{a.actionTypeLabel}</p>
                      <p className="mt-0.5 text-xs text-slate-700">{a.description}</p>
                    </td>
                    <td className="max-w-[240px] px-3 py-2.5 text-xs text-slate-700">
                      <ul className="flex flex-col gap-0.5">
                        {a.evidenceSummary.map((e) => <li key={e.ref}><span className="font-mono text-teal-800">{e.ref}</span> {e.label}: <span className="font-semibold">{e.value === null ? "Not reported" : String(e.value)}</span></li>)}
                      </ul>
                      {a.evidenceCount > a.evidenceSummary.length ? <p className="mt-0.5 text-slate-500">and {a.evidenceCount - a.evidenceSummary.length} more</p> : null}
                      {a.scenarioStatus ? <p className="mt-0.5 text-slate-500">Simulated outcome at approval: {a.scenarioStatus.replaceAll("_", " ").toLowerCase()}</p> : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-700">
                      <span data-testid="action-approved-by" className="font-semibold text-slate-900">{a.approvedBy}</span>
                      <p>{formatDateTime(a.approvedAt)}</p>
                    </td>
                    <td className="px-3 py-2.5"><ActionStatusBadge status={a.status} /></td>
                    <td className="max-w-[260px] px-3 py-2.5"><PendingDecisions decisions={a.requiredExternalApprovals} compact /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <p data-testid="actions-notice" className="text-xs text-slate-500">{data.notice}</p>
    </div>
  );
}
