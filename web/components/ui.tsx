import { CircleAlert, Inbox, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { ErrorView } from "@/lib/server/errors";

export function Card({ children, className = "", ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={`rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}>
      {children}
    </div>
  );
}

export function CardHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-slate-100 px-5 py-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {description ? <p className="mt-0.5 text-xs text-slate-500">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** A single headline figure. `value` is always a backend figure, already formatted. */
export function KpiCard({
  label, value, hint, icon: Icon, testId, tone = "default",
}: { label: string; value: string; hint?: ReactNode; icon: LucideIcon; testId: string; tone?: "default" | "attention" }) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
        <span className={`rounded-lg p-1.5 ${tone === "attention" ? "bg-red-50 text-red-700" : "bg-teal-50 text-teal-700"}`}>
          <Icon aria-hidden className="size-4" />
        </span>
      </div>
      <p data-testid={testId} className="mt-2 text-2xl font-semibold tracking-tight text-navy-900 sm:text-3xl">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </Card>
  );
}

/** Label and value pair used in detail panels. */
export function Metric({ label, value, hint, testId }: { label: string; value: ReactNode; hint?: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd data-testid={testId} className="mt-0.5 text-lg font-semibold text-navy-900">{value}</dd>
      {hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

/** Truthful failure state. Shown instead of data, never alongside invented figures. */
export function ErrorPanel({ error }: { error: ErrorView }) {
  return (
    <div role="alert" data-testid="error-panel" data-error-kind={error.kind} className="rounded-xl border border-red-200 bg-red-50 p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-red-700" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-red-900">{error.title}</h2>
          <p className="mt-1 text-sm text-red-800">{error.message}</p>
          <p className="mt-2 font-mono text-xs text-red-700">Code: {error.code}</p>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ title, message, action }: { title: string; message: ReactNode; action?: ReactNode }) {
  return (
    <div data-testid="empty-state" className="flex flex-col items-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <Inbox aria-hidden className="size-8 text-slate-400" />
      <h2 className="mt-3 text-sm font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-slate-500">{message}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-md bg-slate-200/80 ${className}`} />;
}

export function PageHeader({ eyebrow, title, description, children }: { eyebrow?: ReactNode; title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1 text-xs font-medium text-slate-500">{eyebrow}</div> : null}
        <h1 className="text-xl font-semibold tracking-tight text-navy-900 sm:text-2xl">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm text-slate-600">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** Horizontal progress bar. `pct` is the backend's completion percentage; only the drawn width is clamped. */
export function ProgressBar({ pct, label }: { pct: number | null; label: string }) {
  const width = pct === null ? 0 : Math.min(100, Math.max(0, pct));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct === null ? undefined : Math.min(100, pct)}
      aria-valuetext={pct === null ? "Unknown" : `${pct}%`}
      className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200"
    >
      <div className="h-full rounded-full bg-teal-600" style={{ width: `${width}%` }} />
    </div>
  );
}
