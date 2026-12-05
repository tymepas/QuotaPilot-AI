import { ArrowLeft, Info } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { confirmRegistrationAction, previewRegistrationAction } from "@/app/actions";
import { ChangeFlow } from "@/components/ChangeFlow";
import { Field, FormSection, SelectField } from "@/components/forms";
import { ErrorPanel, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { toErrorView, type ErrorView } from "@/lib/server/errors";
import { getRegistrationOptions } from "@/lib/server/fieldwork";
import { changeAvailability, requireOperator } from "@/lib/server/guard";
import type { RegistrationOptions } from "@/lib/schemas";
import { QuotaGroupsEditor } from "./QuotaGroupsEditor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Register a project for monitoring" };

const backLink = (
  <Link href="/projects" className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800">
    <ArrowLeft aria-hidden className="size-3.5" />
    Project Monitoring
  </Link>
);

async function loadOptions(): Promise<{ ok: true; options: RegistrationOptions } | { ok: false; error: ErrorView }> {
  try {
    return { ok: true, options: (await getRegistrationOptions()).data };
  } catch (err) {
    return { ok: false, error: toErrorView(err) };
  }
}

export default async function RegisterProjectPage() {
  const operator = await requireOperator("/projects/new");
  const [loaded, availability] = await Promise.all([loadOptions(), changeAvailability()]);

  const header = (
    <PageHeader
      eyebrow={backLink}
      title="Register a project for monitoring"
      description="Tell QuotaPilot about a survey that is already in fieldwork on your survey platform, so it can be monitored here."
    />
  );
  if (!loaded.ok) return <div className="flex flex-col gap-6">{header}<ErrorPanel error={loaded.error} /></div>;

  const { options } = loaded;
  const stages = options.stages.filter((stage) => stage.registrable).map((stage) => ({ value: stage.code, label: stage.label }));
  const policies = options.incidencePolicies.map((policy) => ({ value: policy.code, label: `${policy.label}${policy.default ? " (default)" : ""}` }));
  const overridable = options.thresholds.values.filter((threshold) => threshold.overridable);
  const utcHint = "Date and time in UTC.";

  return (
    <div className="flex flex-col gap-6">
      {header}

      <p data-testid="registration-note" className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-teal-700" />
        <span>
          <span className="font-semibold text-slate-900">Registration only starts monitoring.</span>{" "}
          {options.note} It changes nothing in your survey platform.
        </span>
      </p>

      <ChangeFlow
        previewAction={previewRegistrationAction}
        confirmAction={confirmRegistrationAction}
        csrfToken={operator.csrfToken}
        changesEnabled={availability.enabled}
        changesNote={availability.reason}
        previewLabel="Preview registration"
        confirmLabel="Confirm and start monitoring"
        savedExtra={<Link href="/projects/new" className="font-semibold text-teal-800 underline">Register another project</Link>}
      >
        <FormSection title="Project" description="Identifiers and names as you use them. The project ID cannot be changed later.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Project ID" name="projectId" required placeholder="QP-2701" maxLength={12} hint="2 to 4 letters, a dash, 3 to 6 digits." />
            <Field label="Project name" name="projectName" required maxLength={options.limits.text} />
            <Field label="Client" name="clientName" required maxLength={options.limits.text} />
            <Field label="Market" name="market" required placeholder="United Kingdom" maxLength={options.limits.text} />
            <Field label="Market code" name="marketCode" placeholder="GB" maxLength={2} hint="Two-letter country code." />
            <Field label="Audience" name="audience" maxLength={options.limits.longText} hint="Who the survey targets." />
          </div>
        </FormSection>

        <FormSection
          title="Fieldwork status and schedule"
          description={`The survey must already be in fieldwork. Times are entered in UTC and shown again in the project's time zone. Figures are evaluated as of ${formatDateTime(options.clock.referenceTime)} (this workspace's reference time).`}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <SelectField label="Current fieldwork stage" name="fieldworkStage" required options={stages} hint="A completed survey cannot be registered." />
            <Field label="Fieldwork start (UTC)" name="startAt" type="datetime-local" required hint={utcHint} />
            <Field label="Full launch (UTC)" name="fullLaunchAt" type="datetime-local" hint="Leave empty while the survey is in soft launch." />
            <Field label="Fieldwork deadline (UTC)" name="deadlineAt" type="datetime-local" required hint="When fieldwork must close." />
            <Field label="Client delivery (UTC)" name="clientDeliveryAt" type="datetime-local" hint="When results are due to the client. Kept separate from the fieldwork deadline." />
            <Field label="Project time zone" name="timezone" required defaultValue={options.defaults.timezone} placeholder="Europe/London" hint="IANA time zone name, or UTC." />
            <Field label="Expected update interval (hours)" name="expectedUpdateIntervalHours" type="number" inputMode="decimal" step="0.25" min="0.25"
              defaultValue={options.defaults.expectedUpdateIntervalHours}
              hint="How often a new snapshot is expected. Data is overdue after this, stale after twice this." />
          </div>
        </FormSection>

        <FormSection title="Sample and expectations" description="The baseline that observed delivery is compared with.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Target sample (net valid completes)" name="targetSample" type="number" inputMode="numeric" min="1" step="1" required />
            <Field label="Expected incidence (%)" name="expectedIncidencePct" type="number" inputMode="decimal" min="0.01" max="100" step="0.01" required />
            <Field label="Expected median LOI (minutes)" name="expectedLoiMinutes" type="number" inputMode="decimal" min="0.1" step="0.1" required />
            <SelectField label="Incidence definition" name="incidencePolicy" options={policies} defaultValue={options.defaults.incidencePolicy}
              hint="How incidence is calculated from counts. Source-reported incidence is always shown separately." />
            <Field label="Over-delivery tolerance (%)" name="overDeliveryTolerancePct" type="number" inputMode="decimal" min="0" max="100" step="0.1"
              defaultValue={options.defaults.overDeliveryTolerancePct} hint="Delivery above target within this share is not flagged." />
          </div>
          <dl className="mt-4 grid grid-cols-1 gap-3 text-xs text-slate-600 sm:grid-cols-2">
            {options.incidencePolicies.map((policy) => (
              <div key={policy.code} className="rounded-lg bg-slate-50 px-3 py-2">
                <dt className="font-semibold text-slate-800">{policy.label}</dt>
                <dd className="mt-0.5">{policy.definition} Denominator: {policy.denominator}</dd>
              </div>
            ))}
          </dl>
        </FormSection>

        <FormSection title="Commercial" description="Optional. Unknown values stay unknown; monitoring does not need them.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Currency" name="currency" required placeholder="GBP" maxLength={3} hint="Three-letter currency code." />
            <Field label="Client CPI" name="clientCpi" type="number" inputMode="decimal" min="0" step="0.01" placeholder="Not provided" />
            <Field label="Budget" name="budget" type="number" inputMode="decimal" min="0" step="0.01" placeholder="Not provided" />
          </div>
        </FormSection>

        <FormSection
          title="Quota groups"
          testId="quota-section"
          description="Optional. Define each quota group as the survey platform enforces it: marginal (one dimension) or interlocked (combined dimensions). Cell IDs are stable identifiers used by snapshots and CSV imports."
        >
          <QuotaGroupsEditor kinds={options.quota.kinds} enforcements={options.quota.enforcements} maxGroups={options.limits.quotaGroups} />
        </FormSection>

        <details className="rounded-xl border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <summary className="cursor-pointer text-sm font-semibold text-slate-900">Risk thresholds for this project (optional)</summary>
          <p className="mt-2 text-xs text-slate-500">
            Rule set {options.thresholds.version}. {options.thresholds.note} Leave a box empty to use the value shown; an override is recorded with the project and shown wherever it is applied.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {overridable.map((threshold) => (
              <Field
                key={threshold.key}
                label={threshold.key}
                name={`override:${threshold.key}`}
                type="number"
                inputMode="decimal"
                step="any"
                placeholder={`${threshold.value} ${threshold.unit}`}
                hint={`Default ${threshold.value} ${threshold.unit}${threshold.min !== null ? `, minimum ${threshold.min}` : ""}${threshold.max !== null ? `, maximum ${threshold.max}` : ""}.`}
              />
            ))}
          </div>
        </details>
      </ChangeFlow>
    </div>
  );
}
