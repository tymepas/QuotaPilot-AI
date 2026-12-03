import { Info } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { confirmImportAction, previewImportAction } from "@/app/actions";
import { ChangeFlow } from "@/components/ChangeFlow";
import { ErrorPanel, PageHeader } from "@/components/ui";
import { toErrorView, type ErrorView } from "@/lib/server/errors";
import { getImportTemplate, listImportTemplates } from "@/lib/server/fieldwork";
import { changeAvailability, requireOperator } from "@/lib/server/guard";
import { ImportFields, type TemplateInfo } from "./ImportFields";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Import data" };

type Loaded =
  | { ok: true; templates: TemplateInfo[]; maxBytes: number; maxRows: number; rules: string[] }
  | { ok: false; error: ErrorView };

async function load(): Promise<Loaded> {
  try {
    const list = (await listImportTemplates()).data;
    const templates = await Promise.all(list.templates.map(async (template) => (await getImportTemplate(template.kind)).data));
    return { ok: true, templates, maxBytes: list.limits.maxBytes, maxRows: list.limits.maxRows, rules: list.rules };
  } catch (err) {
    return { ok: false, error: toErrorView(err) };
  }
}

export default async function ImportPage() {
  const operator = await requireOperator("/import");
  const [result, availability] = await Promise.all([load(), changeAvailability()]);

  const header = (
    <PageHeader
      title="Import fieldwork data"
      description="Load snapshots, quota observations and vendor data from CSV files exported from your survey platform or suppliers."
    />
  );
  if (!result.ok) return <div className="flex flex-col gap-6">{header}<ErrorPanel error={result.error} /></div>;

  return (
    <div data-testid="import-page" className="flex flex-col gap-6">
      {header}
      <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-teal-700" />
        <span>
          <span className="font-semibold text-slate-900">A file is saved completely or not at all.</span>{" "}
          The preview checks every row in the backend and lists each problem with its row number. Importing the same file twice changes nothing.
          Projects must be <Link href="/projects/new" className="font-semibold text-teal-700 underline">registered</Link> before data for them is imported.
        </span>
      </p>
      <ChangeFlow
        previewAction={previewImportAction}
        confirmAction={confirmImportAction}
        csrfToken={operator.csrfToken}
        changesEnabled={availability.enabled}
        changesNote={availability.reason}
        previewLabel="Validate and preview"
        confirmLabel="Confirm and import"
        savedExtra={<Link href="/import" className="font-semibold text-teal-800 underline">Import another file</Link>}
      >
        <ImportFields templates={result.templates} maxBytes={result.maxBytes} maxRows={result.maxRows} rules={result.rules} />
      </ChangeFlow>
    </div>
  );
}
