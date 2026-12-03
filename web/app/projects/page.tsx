import type { Metadata } from "next";
import Link from "next/link";
import { ProjectTable } from "@/components/ProjectTable";
import { Card, CardHeader, EmptyState, ErrorPanel, PageHeader } from "@/components/ui";
import { formatCount, formatDateTime } from "@/lib/format";
import { toErrorView, type ErrorView } from "@/lib/server/errors";
import { listProjects } from "@/lib/server/fieldwork";
import type { Meta, ProjectSummary } from "@/lib/schemas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Project Monitoring" };

type Loaded = { ok: true; projects: ProjectSummary[]; meta: Meta } | { ok: false; error: ErrorView };

async function load(): Promise<Loaded> {
  try {
    const list = await listProjects();
    return { ok: true, projects: list.data.projects, meta: list.meta };
  } catch (err) {
    return { ok: false, error: toErrorView(err) };
  }
}

export default async function ProjectsPage() {
  const result = await load();
  const header = (
    <PageHeader
      title="Project Monitoring"
      description="Every registered fieldwork project with its monitoring baseline, delivery, pace and data freshness. Select a project for its history."
    >
      <Link href="/projects/new" data-testid="register-project-link" className="inline-flex items-center rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">Register a project for monitoring</Link>
    </PageHeader>
  );
  if (!result.ok) {
    return <div className="flex flex-col gap-6">{header}<ErrorPanel error={result.error} /></div>;
  }
  if (result.projects.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState title="No projects registered" message="This workspace holds no projects yet. Register a survey that is already in fieldwork to start monitoring it." />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {header}
      <Card>
        <CardHeader
          title={`${formatCount(result.projects.length)} projects`}
          description={`As of ${formatDateTime(result.meta.referenceTime)}. Ordered by risk level, then nearest deadline.`}
        />
        <ProjectTable projects={result.projects} />
      </Card>
    </div>
  );
}
