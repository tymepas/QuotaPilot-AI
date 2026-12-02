"use server";

// Server Actions: the dashboard's only entry points that can change anything.
//
// Every action first checks that the request is same-origin, carries a valid operator
// session and a matching CSRF token (authoriseRequest). The operator ID used for a change
// always comes from that session, never from the form. A change is then sent to the
// backend through the generated Graft client with a single-use grant signed for exactly
// the arguments being sent. No figure is calculated here: previews and results are the
// backend's own.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FlowError, FlowState, SignInState } from "@/lib/flow";
import { validationDetailsSchema } from "@/lib/schemas";
import { AccessError, BackendError, toErrorView } from "@/lib/server/errors";
import { previewCsvImport, previewProjectRegistration, previewSnapshot, type Result } from "@/lib/server/fieldwork";
import { safeReturnPath } from "@/lib/server/guard";
import { importCsv, recordSnapshot, recordSoftLaunchReview, registerProject, updateFieldworkStage } from "@/lib/server/operations";
import { assertSameOrigin, authoriseRequest, signIn, signOut } from "@/lib/server/session";
import type { Preview, Saved } from "@/lib/schemas";

const MAX_ARGUMENT_CHARS = 300_000;

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/**
 * Turns a "date and time (UTC)" form value into the ISO 8601 UTC text the backend expects.
 * Anything unexpected is passed through unchanged so the backend reports it.
 */
function utc(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return `${value}:00Z`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)) return `${value}Z`;
  return value;
}

function toFlowError(err: unknown): FlowError {
  const view = toErrorView(err);
  const error: FlowError = { code: view.code, title: view.title, message: view.message };
  if (err instanceof AccessError && err.code === "SIGN_IN_REQUIRED") error.signInRequired = true;
  if (err instanceof BackendError && err.code === "VALIDATION_FAILED") {
    const details = validationDetailsSchema.safeParse(err.details);
    if (details.success) {
      error.problems = details.data.errors;
      error.problemCount = details.data.errorCount;
    }
  }
  if (view.kind === "UNKNOWN") console.error(`[actions] unexpected failure (${err instanceof Error ? err.name : "unknown"})`);
  return error;
}

/** Runs a preview for an authorised operator. `args` are echoed back so a confirmation sends exactly what was previewed. */
async function previewFlow(form: FormData, build: () => string[], run: (args: string[]) => Promise<Result<Preview>>): Promise<FlowState> {
  try {
    await authoriseRequest(form.get("csrf"));
    const args = build();
    if (args.some((arg) => arg.length > MAX_ARGUMENT_CHARS)) {
      return { status: "error", error: { code: "PAYLOAD_TOO_LARGE", title: "Too much data", message: "The submitted data is larger than this application accepts in one change." } };
    }
    const result = await run(args);
    return { status: "preview", preview: result.data, args };
  } catch (err) {
    return { status: "error", error: toFlowError(err) };
  }
}

/** Saves a previously previewed change for an authorised operator. */
async function confirmFlow(form: FormData, argCount: number, run: (args: string[], operatorId: string) => Promise<Result<Saved>>): Promise<FlowState> {
  try {
    const session = await authoriseRequest(form.get("csrf"));
    const args: string[] = [];
    for (let index = 0; index < argCount; index += 1) {
      const value = form.get(`arg${index}`);
      if (typeof value !== "string" || value.length === 0 || value.length > MAX_ARGUMENT_CHARS) {
        return { status: "error", error: { code: "INVALID_INPUT", title: "Nothing was saved", message: "The previewed change was missing from the request. Preview it again." } };
      }
      args.push(value);
    }
    const result = await run(args, session.operatorId);
    revalidatePath("/", "layout");
    return { status: "saved", saved: result.data };
  } catch (err) {
    return { status: "error", error: toFlowError(err) };
  }
}

// ---------------------------------------------------------------------------------------
// Operator session

export async function signInAction(_previous: SignInState, form: FormData): Promise<SignInState> {
  try {
    await assertSameOrigin();
  } catch {
    return { error: "The request did not come from this dashboard, so it was refused." };
  }
  const result = await signIn(text(form, "accessCode"));
  if (!result.ok) {
    return {
      error: result.reason === "NOT_CONFIGURED"
        ? "Operator access is not set up on this server. Run \"npm run operator:set-code\" in the project folder."
        : result.reason === "LOCKED"
          ? "Too many wrong attempts. Wait a minute, then try again."
          : "That access code is not correct.",
    };
  }
  redirect(safeReturnPath(text(form, "next")));
}

export async function signOutAction(form: FormData): Promise<void> {
  try {
    await authoriseRequest(form.get("csrf"));
    await signOut();
  } catch {
    // A sign-out that fails its checks changes nothing.
  }
  redirect("/");
}

// ---------------------------------------------------------------------------------------
// Register a project for monitoring (a survey that is already in fieldwork)

const REGISTRATION_TEXT_FIELDS = [
  "projectId", "projectName", "clientName", "market", "marketCode", "audience", "fieldworkStage", "targetSample",
  "expectedIncidencePct", "incidencePolicy", "expectedLoiMinutes", "currency", "clientCpi", "budget", "timezone",
  "expectedUpdateIntervalHours", "overDeliveryTolerancePct",
] as const;
const REGISTRATION_TIME_FIELDS = ["startAt", "fullLaunchAt", "deadlineAt", "clientDeliveryAt"] as const;

function registrationArgs(form: FormData): string[] {
  const payload: Record<string, unknown> = {};
  for (const field of REGISTRATION_TEXT_FIELDS) payload[field] = text(form, field);
  for (const field of REGISTRATION_TIME_FIELDS) payload[field] = utc(text(form, field));

  const overrides: Record<string, string> = {};
  for (const [name, value] of form.entries()) {
    if (name.startsWith("override:") && typeof value === "string" && value.trim() !== "") overrides[name.slice("override:".length)] = value.trim();
  }
  payload.ruleOverrides = Object.keys(overrides).length > 0 ? overrides : null;

  const groupsText = text(form, "quotaGroupsJson");
  try {
    payload.quotaGroups = groupsText ? JSON.parse(groupsText) : [];
  } catch {
    payload.quotaGroups = "unreadable"; // the backend rejects it with a field error
  }
  return [JSON.stringify(payload)];
}

export async function previewRegistrationAction(_previous: FlowState, form: FormData): Promise<FlowState> {
  return previewFlow(form, () => registrationArgs(form), ([payload]) => previewProjectRegistration(payload));
}

export async function confirmRegistrationAction(_previous: FlowState, form: FormData): Promise<FlowState> {
  return confirmFlow(form, 1, ([payload], operatorId) => registerProject(payload, operatorId));
}

// ---------------------------------------------------------------------------------------
// Record a fieldwork snapshot

const SNAPSHOT_FIELDS = [
  "starts", "grossCompletes", "rejectedCompletes", "pendingReviewCompletes", "terminates", "overQuotas", "qualifiedOverQuotas",
  "dropouts", "technicalFailures", "medianLoiMinutes", "reportedIncidencePct",
] as const;

function snapshotArgs(form: FormData): string[] {
  const payload: Record<string, unknown> = {
    projectId: text(form, "projectId"),
    snapshotAt: utc(text(form, "snapshotAt")),
    correctsSnapshotId: text(form, "correctsSnapshotId"),
  };
  // An empty box stays empty: the backend stores it as "not reported", never as zero.
  for (const field of SNAPSHOT_FIELDS) payload[field] = text(form, field);

  const quota: Array<{ cellId: string; validCompletes: string }> = [];
  const vendors = new Map<string, Record<string, string>>();
  for (const [name, value] of form.entries()) {
    if (typeof value !== "string" || value.trim() === "") continue;
    if (name.startsWith("quota:")) quota.push({ cellId: name.slice("quota:".length), validCompletes: value.trim() });
    if (name.startsWith("vendor:")) {
      const [, vendorId, field] = name.split(":");
      if (!vendorId || !field) continue;
      vendors.set(vendorId, { ...(vendors.get(vendorId) ?? { vendorId }), [field]: value.trim() });
    }
  }
  payload.quota = quota;
  payload.vendors = [...vendors.values()];
  return [JSON.stringify(payload)];
}

export async function previewSnapshotAction(_previous: FlowState, form: FormData): Promise<FlowState> {
  return previewFlow(form, () => snapshotArgs(form), ([payload]) => previewSnapshot(payload));
}

export async function confirmSnapshotAction(_previous: FlowState, form: FormData): Promise<FlowState> {
  return confirmFlow(form, 1, ([payload], operatorId) => recordSnapshot(payload, operatorId));
}

// ---------------------------------------------------------------------------------------
// CSV import

export async function previewImportAction(_previous: FlowState, form: FormData): Promise<FlowState> {
  return previewFlow(form, () => {
    const csvValue = form.get("csvText");
    // The file content is passed on exactly as given: its hash identifies the import.
    return [text(form, "kind"), typeof csvValue === "string" ? csvValue : ""];
  }, ([kind, csvText]) => previewCsvImport(kind, csvText));
}

export async function confirmImportAction(_previous: FlowState, form: FormData): Promise<FlowState> {
  return confirmFlow(form, 2, ([kind, csvText], operatorId) => importCsv(kind, csvText, operatorId));
}

// ---------------------------------------------------------------------------------------
// Decisions recorded directly (no preview step: one small, explicit record each)

async function directFlow(form: FormData, build: () => string, run: (payload: string, operatorId: string) => Promise<Result<Saved>>): Promise<FlowState> {
  try {
    const session = await authoriseRequest(form.get("csrf"));
    const result = await run(build(), session.operatorId);
    revalidatePath("/", "layout");
    return { status: "saved", saved: result.data };
  } catch (err) {
    return { status: "error", error: toFlowError(err) };
  }
}

/** Records a person's soft launch decision. It launches and changes nothing in any survey platform. */
export async function recordReviewAction(_previous: FlowState, form: FormData): Promise<FlowState> {
  return directFlow(form,
    () => JSON.stringify({ projectId: text(form, "projectId"), decision: text(form, "decision"), reason: text(form, "reason") }),
    recordSoftLaunchReview);
}

/** Records that fieldwork moved to a later stage. It records what happened; it does not make it happen. */
export async function updateStageAction(_previous: FlowState, form: FormData): Promise<FlowState> {
  return directFlow(form,
    () => JSON.stringify({ projectId: text(form, "projectId"), fieldworkStage: text(form, "fieldworkStage"), effectiveAt: utc(text(form, "effectiveAt")) }),
    updateFieldworkStage);
}
