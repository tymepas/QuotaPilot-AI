// The internal action taxonomy as the copilot presents it. The backend owns the taxonomy
// (services/fieldwork/src/actions.js) and validates every proposal; these labels are for
// display and must name the same types.

import type { ActionTypeName } from "./types";

export const ACTION_LABELS: Record<ActionTypeName, string> = {
  REQUEST_VENDOR_CAPACITY_CONFIRMATION: "Request vendor capacity confirmation",
  REQUEST_ADDITIONAL_SAMPLE: "Request additional sample",
  REQUEST_TARGETED_QUOTA_RECOVERY: "Request targeted quota recovery",
  REQUEST_UPDATED_OBSERVATIONS: "Request updated observations",
  INVESTIGATE_LOW_INCIDENCE: "Investigate low incidence",
  INVESTIGATE_LOI_DEVIATION: "Investigate LOI deviation",
  REVIEW_QUALITY_REJECTIONS: "Review quality rejections",
  REQUEST_DEADLINE_EXTENSION: "Request deadline extension",
  REQUEST_QUOTA_RELAXATION: "Request quota relaxation",
  ESCALATE_DELIVERY_RISK: "Escalate delivery risk",
  REQUEST_BUDGET_APPROVAL: "Request budget approval",
};

/** The external decision each type waits for. Recording the internal task is never that decision. */
export const EXTERNAL_DECISIONS: Record<ActionTypeName, string | null> = {
  REQUEST_VENDOR_CAPACITY_CONFIRMATION: "Vendor's written confirmation. Recording this task creates no vendor commitment.",
  REQUEST_ADDITIONAL_SAMPLE: "Vendor's answer. Recording this task deploys no sample.",
  REQUEST_TARGETED_QUOTA_RECOVERY: "Vendor's confirmation for the quota cell. Recording this task changes no quota.",
  REQUEST_UPDATED_OBSERVATIONS: "A current observation from the survey platform or vendor.",
  INVESTIGATE_LOW_INCIDENCE: null,
  INVESTIGATE_LOI_DEVIATION: null,
  REVIEW_QUALITY_REJECTIONS: null,
  REQUEST_DEADLINE_EXTENSION: "Client approval. Recording this task does not extend the deadline.",
  REQUEST_QUOTA_RELAXATION: "Client approval. Recording this task changes no quota target.",
  ESCALATE_DELIVERY_RISK: "A management decision.",
  REQUEST_BUDGET_APPROVAL: "Commercial approval. Recording this task approves no spend.",
};
