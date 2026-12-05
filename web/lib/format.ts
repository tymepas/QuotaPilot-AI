// Presentation-only formatting. No business calculation happens in the web app:
// every figure formatted here was calculated by the backend.

const numberFormat = new Intl.NumberFormat("en-GB");
const oneDecimal = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const twoDecimalMax = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC",
});
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** Shown wherever a value is unknown. Unknown is never rendered as zero. */
export const UNKNOWN = "—";

type Maybe = number | null | undefined;
const missing = (value: Maybe): value is null | undefined => value === null || value === undefined;

export const formatCount = (value: Maybe) => (missing(value) ? UNKNOWN : numberFormat.format(value));

export const formatDecimal = (value: Maybe) => (missing(value) ? UNKNOWN : oneDecimal.format(value));

export const formatPct = (value: Maybe) => (missing(value) ? UNKNOWN : `${oneDecimal.format(value)}%`);

export const formatPace = (value: Maybe) => (missing(value) ? UNKNOWN : `${oneDecimal.format(value)}/day`);

/** "3 Dec 2026, 09:00 UTC" */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return UNKNOWN;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? UNKNOWN : `${dateTimeFormat.format(date)} UTC`;
}

/** "3 Dec" */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return UNKNOWN;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? UNKNOWN : dateFormat.format(date);
}

/** Remaining time as the backend reported it, e.g. "2.33 days left" or "Deadline passed". */
export function formatRemaining(days: number, deadlinePassed: boolean): string {
  return deadlinePassed ? "Deadline passed" : `${twoDecimalMax.format(days)} days left`;
}

/** Age of the latest snapshot, e.g. "1.5 h old" or "3.9 days old". */
export function formatAge(hours: Maybe): string {
  if (missing(hours)) return UNKNOWN;
  return hours < 48 ? `${oneDecimal.format(hours)} h old` : `${oneDecimal.format(hours / 24)} days old`;
}

export const STAGE_LABELS: Record<string, string> = {
  SOFT_LAUNCH: "Soft launch",
  FULL_LAUNCH: "Full launch",
  COMPLETED: "Completed",
};

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * The same instant in a project's own time zone, e.g. "3 Dec 2026, 14:30 IST".
 * Times are stored and compared in UTC; this is for reading only.
 */
export function formatInZone(iso: string | null | undefined, timeZone: string | null | undefined): string {
  if (!iso || !timeZone) return UNKNOWN;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN;
  try {
    let format = zoneFormats.get(timeZone);
    if (!format) {
      format = new Intl.DateTimeFormat("en-GB", {
        day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone, timeZoneName: "short",
      });
      zoneFormats.set(timeZone, format);
    }
    return format.format(date);
  } catch {
    return UNKNOWN;
  }
}

/** Value for a "date and time (UTC)" form field, e.g. "2026-12-03T09:00". */
export function toUtcInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 16);
}

/** A count that may be unknown, for prose: "Not reported" instead of a dash. */
export const formatReported = (value: Maybe) => (missing(value) ? "Not reported" : numberFormat.format(value));

/** Money as given by the source, e.g. "GBP 2.40". Never converted or calculated here. */
export function formatMoney(value: Maybe, currency: string | null | undefined): string {
  if (missing(value)) return UNKNOWN;
  return `${currency ? `${currency} ` : ""}${new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
}

export const signedCount = (value: Maybe) => (missing(value) ? UNKNOWN : `${value > 0 ? "+" : ""}${numberFormat.format(value)}`);

export const SOURCE_LABELS: Record<string, string> = {
  SEED: "Demo seed",
  MANUAL: "Entered by operator",
  CSV: "CSV import",
};

export const CLOCK_LABELS: Record<string, string> = {
  DEMO_REFERENCE_TIME: "Demo reference time",
  TEST_CLOCK: "Test reference time",
  SYSTEM: "Live system clock",
};

/** One sentence on what each clock means, for people who are not engineers. */
export const CLOCK_NOTES: Record<string, string> = {
  DEMO_REFERENCE_TIME: "The synthetic fieldwork data is evaluated against this fixed time, so the demonstration gives the same results every time. It is not the current time.",
  TEST_CLOCK: "A fixed time set for automated tests, so results are reproducible. It is not the current time.",
  SYSTEM: "Figures are evaluated against the current time.",
};

export const MODE_LABELS: Record<string, string> = {
  demo: "Demo workspace",
  test: "Test workspace",
  operational: "Operational workspace",
};

export const OPERATION_LABELS: Record<string, string> = {
  registerProject: "Project registered for monitoring",
  recordSnapshot: "Snapshot recorded",
  importCsv: "CSV imported",
  recordSoftLaunchReview: "Soft launch decision recorded",
  updateFieldworkStage: "Fieldwork stage recorded",
  recordRecoveryAction: "Internal recovery action recorded",
  updateRecoveryActionStatus: "Internal action status changed",
};
