import { FlaskConical } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { TableWrap, td, th } from "@/components/analytics/common";
import { RiskBadge, StageBadge } from "@/components/status";
import { CopilotLink } from "@/components/copilot/CopilotLink";
import { Card, CardHeader, ErrorPanel, PageHeader } from "@/components/ui";
import { formatCount, formatDay, formatPace, formatRemaining, UNKNOWN } from "@/lib/format";
import { toErrorView } from "@/lib/server/errors";
import { getPortfolioIntelligence } from "@/lib/server/fieldwork";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Recovery Simulator" };

export default async function RecoveryIndexPage() {
  const header = (
    <PageHeader
      title="Recovery Simulator"
      description="Choose an active project to evaluate recovery options against its observed data and recorded vendor commitments."
    >
      <CopilotLink guide="portfolio-deadlines" label="Ask the copilot which projects may miss their deadline" />
    </PageHeader>
  );
  let intel;
  try {
    intel = (await getPortfolioIntelligence(JSON.stringify({ sort: "projectedShortfall", direction: "DESC" }))).data;
  } catch (err) {
    return <div className="flex flex-col gap-6">{header}<ErrorPanel error={toErrorView(err)} /></div>;
  }
  const active = intel.projects.filter((p) => p.fieldworkStage !== "COMPLETED");
  return (
    <div className="flex flex-col gap-5">
      {header}
      <div role="note" className="flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm font-semibold text-teal-900">
        <FlaskConical aria-hidden className="size-4" />Simulation only. No operational changes are applied anywhere in the simulator.
      </div>
      <Card>
        <CardHeader title="Active projects" description="Largest baseline projected shortfall first; projects that cannot be projected (stale data, soft launch) come last and say why." />
        <TableWrap label="Projects for recovery" testId="recovery-projects">
          <thead><tr><th className={th}>Project</th><th className={th}>Stage</th><th className={th}>Valid / target</th><th className={th}>Required / observed pace</th><th className={th}>Baseline shortfall</th><th className={th}>Deadline</th><th className={th}>Risk</th><th className={th}></th></tr></thead>
          <tbody>
            {active.map((p) => (
              <tr key={p.projectId} data-testid={`recovery-project-${p.projectId}`}>
                <td className={td}><span className="font-medium text-navy-900">{p.projectName}</span><span className="block font-mono text-xs text-slate-500">{p.projectId}</span></td>
                <td className={td}><StageBadge stage={p.fieldworkStage} /></td>
                <td className={td}>{formatCount(p.netValidCompletes)} / {formatCount(p.targetSample)}</td>
                <td className={td}>{formatPace(p.requiredPerDay)} / {formatPace(p.observedPerDay)}</td>
                <td className={`${td} font-semibold`}>{p.projectedShortfall === null ? <span className="text-xs font-normal text-slate-500">Not projected ({p.projectionKind === "NOT_AVAILABLE" ? "stale or missing data" : "soft launch"})</span> : p.projectedShortfall === 0 ? "None" : formatCount(p.projectedShortfall)}{p.hardQuotaCellsFlagged > 0 ? <span className="block text-xs font-normal text-orange-800">{p.hardQuotaCellsFlagged} hard quota cell(s) flagged</span> : null}</td>
                <td className={td}>{formatDay(p.deadlineAt)}<span className="block text-xs text-slate-500">{formatRemaining(p.remainingDays, p.deadlinePassed)}</span></td>
                <td className={td}><RiskBadge level={p.riskLevel} label={p.riskLabel} /></td>
                <td className={td}><Link href={`/projects/${encodeURIComponent(p.projectId)}/recovery`} data-testid={`open-recovery-${p.projectId}`} className="text-xs font-semibold text-teal-700 hover:text-teal-800">Simulate</Link></td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
        {active.length === 0 ? <p className="p-5 text-sm text-slate-600">No active project. {UNKNOWN}</p> : null}
      </Card>
    </div>
  );
}
