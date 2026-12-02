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
