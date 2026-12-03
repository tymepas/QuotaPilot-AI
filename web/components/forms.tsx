// Form building blocks shared by the registration, snapshot and import pages.
// Plain markup: usable from server and client components alike.

import type { ReactNode } from "react";

const INPUT = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/30 disabled:bg-slate-100 disabled:text-slate-500";

export const inputClass = INPUT;

interface FieldProps {
  label: string;
  name: string;
  hint?: ReactNode;
  required?: boolean;
  type?: "text" | "number" | "datetime-local" | "password";
  defaultValue?: string | number;
  placeholder?: string;
  inputMode?: "numeric" | "decimal" | "text";
  step?: string;
  min?: string;
  max?: string;
  maxLength?: number;
  autoComplete?: string;
  className?: string;
}

/** One labelled input. An optional field left empty is sent empty: unknown, never zero. */
export function Field({ label, name, hint, required = false, type = "text", className = "", ...rest }: FieldProps) {
  const hintId = hint ? `${name}-hint` : undefined;
  return (
    <div className={className}>
      <label htmlFor={name} className="block text-sm font-medium text-slate-800">
        {label}
        {required ? <span className="text-red-700" aria-hidden> *</span> : <span className="font-normal text-slate-500"> (optional)</span>}
      </label>
      <input id={name} name={name} type={type} required={required} aria-describedby={hintId} className={INPUT} {...rest} />
      {hint ? <p id={hintId} className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

/** A count that may be unknown. Empty means "not reported"; 0 means the source reported zero. */
export function CountField({ label, name, hint, required = false, defaultValue, className }: {
  label: string; name: string; hint?: ReactNode; required?: boolean; defaultValue?: string | number; className?: string;
}) {
  return (
    <Field
      label={label}
      name={name}
      type="number"
      inputMode="numeric"
      min="0"
      step="1"
      required={required}
      defaultValue={defaultValue}
      placeholder={required ? undefined : "Not reported"}
      hint={hint}
      className={className}
    />
  );
}

export function SelectField({ label, name, options, defaultValue, hint, required = false, className = "" }: {
  label: string;
  name: string;
  options: Array<{ value: string; label: string }>;
  defaultValue?: string;
  hint?: ReactNode;
  required?: boolean;
  className?: string;
}) {
  const hintId = hint ? `${name}-hint` : undefined;
  return (
    <div className={className}>
      <label htmlFor={name} className="block text-sm font-medium text-slate-800">
        {label}
        {required ? <span className="text-red-700" aria-hidden> *</span> : null}
      </label>
      <select id={name} name={name} defaultValue={defaultValue} required={required} aria-describedby={hintId} className={INPUT}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {hint ? <p id={hintId} className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

/** A titled group of fields. */
export function FormSection({ title, description, children, testId }: { title: string; description?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <fieldset data-testid={testId} className="rounded-xl border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <legend className="float-left mb-1 w-full text-sm font-semibold text-slate-900">{title}</legend>
      {description ? <p className="clear-both mb-4 text-xs text-slate-500">{description}</p> : <div className="clear-both mb-3" />}
      {children}
    </fieldset>
  );
}

export const primaryButton = "inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600";
export const secondaryButton = "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400";
