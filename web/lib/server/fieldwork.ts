// The web app's only route to fieldwork data: the GENERATED Graft client
// (@graft/npm-quotapilot-fieldwork), calling the backend hosted by GraftCode Gateway
// over WebSocket. Server-side only.
//
// There is no business logic here. Each function names a backend method, waits for its
// JSON envelope and checks its shape. All figures are calculated by the backend.
//
// The backend service code is never imported: the generated client defaults to an
// "inmemory" host, so a remote ws:// or wss:// host is required explicitly and anything
// else is refused rather than silently running locally.
//
// This file holds the READ and PREVIEW methods (class FieldworkService). Methods that
// change data are in ./operations.ts and need an operator grant.

import { FieldworkOperations, FieldworkService, GraftConfig } from "@graft/npm-quotapilot-fieldwork";
import { z } from "zod";
import {
  auditTrailSchema, healthSchema, importTemplateSchema, importTemplatesSchema, metaSchema, portfolioSchema, previewSchema,
  projectDetailsSchema, projectListSchema, registrationOptionsSchema, snapshotListSchema, vendorsSchema,
} from "../schemas";
import { GRAFT_TIMEOUT_MS, graftHost } from "./config";
import { BackendError, ContractError, GatewayUnavailableError } from "./errors";

const envelopeSchema = z.union([
  z.object({ ok: z.literal(true), data: z.unknown(), meta: metaSchema }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
    meta: metaSchema,
  }),
]);

let configured = false;

function configure(): void {
  if (configured) return;
  const host = graftHost();
  if (!/^wss?:\/\//i.test(host)) {
    throw new ContractError("QUOTAPILOT_GRAFT_HOST must be a ws:// or wss:// Gateway address. In-memory execution is not allowed.");
  }
  // Must be set before the first generated call: the runtime context is cached afterwards.
  GraftConfig.host = host;
  GraftConfig.stateless = true;
  configured = true;
}

/** The generated read and preview class, configured for the remote Gateway. */
function service(): typeof FieldworkService {
  configure();
  return FieldworkService;
}

/** The generated class of methods that change data. Used only by ./operations.ts. */
export function operationsClient(): typeof FieldworkOperations {
  configure();
  return FieldworkOperations;
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GatewayUnavailableError("The GraftCode Gateway did not answer in time.")), timeoutMs);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export interface Result<T> {
  data: T;
  meta: z.infer<typeof metaSchema>;
}

/** Runs one generated Graft call and returns its validated data. */
export async function call<S extends z.ZodType>(
  method: string,
  schema: S,
  run: () => Promise<string>,
  timeoutMs: number = GRAFT_TIMEOUT_MS,
): Promise<Result<z.infer<S>>> {
  let raw: unknown;
  try {
    raw = await withTimeout(Promise.resolve().then(run), timeoutMs);
  } catch (err) {
    if (err instanceof ContractError || err instanceof GatewayUnavailableError) throw err;
    // Transport failure inside the generated client (connection refused, socket closed, ...).
    // Only the error class is logged: arguments may carry an operator grant.
    console.error(`[fieldwork] ${method}: Gateway call failed (${err instanceof Error ? err.name : "unknown error"})`);
    throw new GatewayUnavailableError();
  }

  let parsed: unknown;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    throw new ContractError(`${method} did not return JSON text.`);
  }
  const envelope = envelopeSchema.safeParse(parsed);
  if (!envelope.success) throw new ContractError(`${method} did not return the expected envelope.`);
  if (!envelope.data.ok) throw new BackendError(envelope.data.error.code, envelope.data.error.message, envelope.data.error.details);

  const data = schema.safeParse(envelope.data.data);
  if (!data.success) {
    console.error(`[fieldwork] ${method}: response shape mismatch at ${data.error.issues[0]?.path.join(".") ?? "?"}`);
    throw new ContractError(`${method} returned data in an unexpected shape.`);
  }
  return { data: data.data, meta: envelope.data.meta };
}

export const getServiceHealth = () => call("getServiceHealth", healthSchema, () => service().getServiceHealth());

export const getPortfolioOverview = () => call("getPortfolioOverview", portfolioSchema, () => service().getPortfolioOverview());

export const listProjects = () => call("listProjects", projectListSchema, () => service().listProjects());

export const getProjectDetails = (projectId: string) =>
  call("getProjectDetails", projectDetailsSchema, () => service().getProjectDetails(projectId));

export const getProjectSnapshots = (projectId: string) =>
  call("getProjectSnapshots", snapshotListSchema, () => service().getProjectSnapshots(projectId));

export const getProjectVendors = (projectId: string) =>
  call("getProjectVendors", vendorsSchema, () => service().getProjectVendors(projectId));

/** `scope` is a project ID, or "ALL" for every project. */
export const getAuditTrail = (scope: string) => call("getAuditTrail", auditTrailSchema, () => service().getAuditTrail(scope));

export const getRegistrationOptions = () =>
  call("getRegistrationOptions", registrationOptionsSchema, () => service().getRegistrationOptions());

export const listImportTemplates = () => call("listImportTemplates", importTemplatesSchema, () => service().listImportTemplates());

export const getImportTemplate = (kind: string) =>
  call("getImportTemplate", importTemplateSchema, () => service().getImportTemplate(kind));

// Previews run the backend's own validation and calculation on a throw-away copy. Nothing is saved.

export const previewProjectRegistration = (payloadJson: string) =>
  call("previewProjectRegistration", previewSchema, () => service().previewProjectRegistration(payloadJson));

export const previewSnapshot = (payloadJson: string) =>
  call("previewSnapshot", previewSchema, () => service().previewSnapshot(payloadJson));

export const previewCsvImport = (kind: string, csvText: string) =>
  call("previewCsvImport", previewSchema, () => service().previewCsvImport(kind, csvText));
