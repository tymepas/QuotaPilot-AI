// Maps the recovery simulator's form fields to the scenario JSON that the backend method
// simulateRecoveryScenario documents, and back. A pure field mapping: nothing is calculated
// or validated here. Values are passed through as text and the backend validates every one
// (and refuses the whole scenario, listing each problem, when any is wrong).

export type Params = Record<string, string | string[] | undefined>;

const one = (params: Params, key: string): string => {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value ?? "").trim();
};
const many = (params: Params, key: string): string[] => {
  const value = params[key];
  return (Array.isArray(value) ? value : value === undefined ? [] : [value]).map((v) => v.trim()).filter(Boolean);
};

export const REQUEST_ROWS = [1, 2] as const;

/** A "date and time (UTC)" field value as the ISO 8601 UTC text the backend expects. Anything else passes through for the backend to report. */
function utcText(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return `${value}:00Z`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)) return `${value}Z`;
  return value;
}
export const EXTENSION_HOURS = [0, 12, 24, 48, 72, 96, 120, 168, 240, 336] as const;

/** True when the form asked for a simulation. */
export const wantsSimulation = (params: Params) => one(params, "run") === "1";

/** The scenario JSON for the backend, built only from what the operator entered. */
export function scenarioFromParams(projectId: string, params: Params): Record<string, unknown> {
  const actions: Array<Record<string, unknown>> = [];
  for (const commitmentId of many(params, "use")) {
    const completes = one(params, `n_${commitmentId}`);
    actions.push({ type: "USE_COMMITMENT", commitmentId, ...(completes ? { completes } : {}) });
  }
  for (const row of REQUEST_ROWS) {
    const vendorId = one(params, `rv_${row}`);
    const completes = one(params, `rn_${row}`);
    if (!vendorId && !completes) continue;
    const optional: Record<string, string> = {};
    for (const [field, key] of [["quotaCellId", `rq_${row}`], ["cpi", `rc_${row}`], ["currency", `rcur_${row}`], ["cpiBasis", `rb_${row}`], ["deliverBy", `rd_${row}`]] as const) {
      const value = one(params, key);
      if (value) optional[field] = field === "deliverBy" ? utcText(value) : value;
    }
    actions.push({ type: "REQUEST_ADDITIONAL", vendorId, completes, ...optional });
  }
  const hours = one(params, "ext");
  if (hours && hours !== "0") actions.push({ type: "EXTEND_DEADLINE", hours });
  const cellId = one(params, "rx");
  const newTarget = one(params, "rt");
  if (cellId || newTarget) actions.push({ type: "RELAX_QUOTA", cellId, newTarget });
  const scenario: Record<string, unknown> = { projectId, actions };
  const revision = one(params, "rev");
  if (revision) scenario.expectedRevision = revision;
  const budget = one(params, "budget");
  const currency = one(params, "bcur");
  // The currency field is prefilled for convenience; it describes a budget, so it is sent only with one.
  if (budget) {
    scenario.availableBudget = budget;
    if (currency) scenario.budgetCurrency = currency;
  }
  return scenario;
}

/** Query string that loads a backend-generated candidate scenario into the simulator form and runs it. */
export function paramsFromActions(actions: Array<Record<string, unknown>>, revision: number): string {
  const q = new URLSearchParams({ run: "1", rev: String(revision) });
  let row = 0;
  for (const a of actions) {
    if (a.type === "USE_COMMITMENT") {
      q.append("use", String(a.commitmentId));
      if (a.completes !== undefined && a.completes !== null) q.set(`n_${String(a.commitmentId)}`, String(a.completes));
    } else if (a.type === "EXTEND_DEADLINE") {
      q.set("ext", String(a.hours));
    } else if (a.type === "RELAX_QUOTA") {
      q.set("rx", String(a.cellId));
      q.set("rt", String(a.newTarget));
    } else if (a.type === "REQUEST_ADDITIONAL" && row < REQUEST_ROWS.length) {
      row += 1;
      q.set(`rv_${row}`, String(a.vendorId));
      q.set(`rn_${row}`, String(a.completes));
      if (typeof a.deliverBy === "string" && a.deliverBy) q.set(`rd_${row}`, a.deliverBy.slice(0, 16));
    }
  }
  return q.toString();
}

/** The value a form field should show: what the operator last entered. */
export const field = one;
export const fields = many;
