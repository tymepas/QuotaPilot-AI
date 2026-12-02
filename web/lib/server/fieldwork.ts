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

import { FieldworkService, GraftConfig } from "@graft/npm-quotapilot-fieldwork";
import { z } from "zod";
import {
  healthSchema, metaSchema, portfolioSchema, projectDetailsSchema, projectListSchema, snapshotListSchema,
} from "../schemas";
import { GRAFT_TIMEOUT_MS, graftHost } from "./config";
import { BackendError, ContractError, GatewayUnavailableError } from "./errors";

const envelopeSchema = z.union([
  z.object({ ok: z.literal(true), data: z.unknown(), meta: metaSchema }),
  z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }), meta: metaSchema }),
]);

let configured = false;

function service(): typeof FieldworkService {
  if (!configured) {
    const host = graftHost();
    if (!/^wss?:\/\//i.test(host)) {
      throw new ContractError("QUOTAPILOT_GRAFT_HOST must be a ws:// or wss:// Gateway address. In-memory execution is not allowed.");
    }
    // Must be set before the first generated call: the runtime context is cached afterwards.
    GraftConfig.host = host;
    GraftConfig.stateless = true;
    configured = true;
  }
  return FieldworkService;
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GatewayUnavailableError("The GraftCode Gateway did not answer in time.")), GRAFT_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export interface Result<T> {
  data: T;
  meta: z.infer<typeof metaSchema>;
}

/** Invokes one generated Graft method and returns its validated data. */
async function invoke<S extends z.ZodType>(
  method: string,
  schema: S,
  run: (svc: typeof FieldworkService) => Promise<string>,
): Promise<Result<z.infer<S>>> {
  let raw: unknown;
  try {
    raw = await withTimeout(Promise.resolve().then(() => run(service())));
  } catch (err) {
    if (err instanceof ContractError || err instanceof GatewayUnavailableError) throw err;
    // Transport failure inside the generated client (connection refused, socket closed, ...).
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
  if (!envelope.data.ok) throw new BackendError(envelope.data.error.code, envelope.data.error.message);

  const data = schema.safeParse(envelope.data.data);
  if (!data.success) {
    console.error(`[fieldwork] ${method}: response shape mismatch at ${data.error.issues[0]?.path.join(".") ?? "?"}`);
    throw new ContractError(`${method} returned data in an unexpected shape.`);
  }
  return { data: data.data, meta: envelope.data.meta };
}

export const getServiceHealth = () => invoke("getServiceHealth", healthSchema, (s) => s.getServiceHealth());

export const getPortfolioOverview = () => invoke("getPortfolioOverview", portfolioSchema, (s) => s.getPortfolioOverview());

export const listProjects = () => invoke("listProjects", projectListSchema, (s) => s.listProjects());

export const getProjectDetails = (projectId: string) =>
  invoke("getProjectDetails", projectDetailsSchema, (s) => s.getProjectDetails(projectId));

export const getProjectSnapshots = (projectId: string) =>
  invoke("getProjectSnapshots", snapshotListSchema, (s) => s.getProjectSnapshots(projectId));
