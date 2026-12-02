// Errors the data layer can raise. Pages turn each one into a truthful on-screen state;
// none of them is ever replaced with fabricated data.

/** The Gateway could not be reached, or did not answer in time. */
export class GatewayUnavailableError extends Error {
  readonly kind = "GATEWAY_UNAVAILABLE";
  constructor(message = "The GraftCode Gateway is not reachable.") {
    super(message);
    this.name = "GatewayUnavailableError";
  }
}

/** The backend answered with its own error envelope (for example NOT_FOUND). */
export class BackendError extends Error {
  readonly kind = "BACKEND_ERROR";
  constructor(readonly code: string, message: string, readonly details?: unknown) {
    super(message);
    this.name = "BackendError";
  }
}

/** The Gateway answered, but not with the envelope or shape this app expects. */
export class ContractError extends Error {
  readonly kind = "CONTRACT_ERROR";
  constructor(message: string) {
    super(message);
    this.name = "ContractError";
  }
}

/** The request was not allowed by the web server: no operator session, or a failed request check. */
export class AccessError extends Error {
  readonly kind = "ACCESS_DENIED";
  constructor(readonly code: "SIGN_IN_REQUIRED" | "REQUEST_REJECTED" | "NOT_CONFIGURED", message: string) {
    super(message);
    this.name = "AccessError";
  }
}

export interface ErrorView {
  kind: "GATEWAY_UNAVAILABLE" | "BACKEND_ERROR" | "CONTRACT_ERROR" | "ACCESS_DENIED" | "UNKNOWN";
  code: string;
  title: string;
  message: string;
}

const BACKEND_TITLES: Record<string, string> = {
  WRITES_DISABLED: "Changes are disabled on this service instance",
  VALIDATION_FAILED: "Nothing was saved",
  GRANT_REQUIRED: "The change was not authorised",
  GRANT_INVALID: "The change was not authorised",
  GRANT_EXPIRED: "The authorisation expired before the change was saved",
  GRANT_MISMATCH: "The change was not authorised",
  GRANT_REPLAYED: "This change was already submitted",
  DATA_SCHEMA_UNSUPPORTED: "The data store has an unsupported format",
  DATA_CORRUPT: "The data store could not be read",
  STORE_BUSY: "Another change is being saved",
};

/** Maps any thrown value to what the UI is allowed to show. Raw transport errors are not shown. */
export function toErrorView(err: unknown): ErrorView {
  if (err instanceof GatewayUnavailableError) {
    return {
      kind: "GATEWAY_UNAVAILABLE",
      code: "GATEWAY_UNAVAILABLE",
      title: "Fieldwork backend is not reachable",
      message: "The GraftCode Gateway did not respond, so no fieldwork data can be shown. Start it with \"npm run gateway:start\" and reload.",
    };
  }
  if (err instanceof BackendError) {
    return { kind: "BACKEND_ERROR", code: err.code, title: BACKEND_TITLES[err.code] ?? "The fieldwork backend returned an error", message: err.message };
  }
  if (err instanceof ContractError) {
    return {
      kind: "CONTRACT_ERROR",
      code: "CONTRACT_ERROR",
      title: "Unexpected response from the fieldwork backend",
      message: "The Gateway answered, but the response did not match the expected contract. The generated Graft client may be out of date: run \"npm run graft:sync\".",
    };
  }
  if (err instanceof AccessError) {
    return {
      kind: "ACCESS_DENIED",
      code: err.code,
      title: err.code === "SIGN_IN_REQUIRED" ? "Sign in to continue" : err.code === "NOT_CONFIGURED" ? "Operator access is not set up" : "The request was refused",
      message: err.message,
    };
  }
  return { kind: "UNKNOWN", code: "UNKNOWN", title: "Something went wrong", message: "The request could not be completed." };
}
