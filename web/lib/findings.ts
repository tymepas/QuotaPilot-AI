// Plain-language titles for the backend's finding, issue and approval codes. Presentation only:
// the code, severity, message and evidence all stay exactly as the backend reported them, and
// the code remains available as secondary detail for diagnosis.

export const FINDING_TITLES: Record<string, string> = {
  // Delivery and pace
  BASELINE_UNAVAILABLE: "No baseline projection",
  PACE_SUFFICIENT: "Delivery pace is sufficient",
  PROJECTED_SHORTFALL: "Projected to fall short at the deadline",
  PROJECTED_SHORTFALL_MAJOR: "Projected to fall well short at the deadline",
  NO_TIME_BEFORE_DEADLINE: "No time left before the deadline",
  STALE_DATA: "Fieldwork data is out of date",
  FIELDWORK_COMPLETED: "Fieldwork completed",
  SOFT_LAUNCH_REVIEW: "Soft launch review due",
  NET_VALID_FELL: "Net valid completes fell",
  // Quotas
  CELL_PROJECTED_SHORTFALL: "Quota cell projected to fall short",
  CELL_LAGGING: "Quota cell lagging",
  CELL_COUNT_FELL: "Quota cell count fell",
  CELL_NOT_PROJECTED: "Quota cell not projected",
  CELL_NOT_REPORTED: "Quota cell not reported",
  CLOSED_BELOW_CELL_TARGET: "Closed below a quota cell target",
  HARD_CELL_PROJECTED_SHORTFALL_MAJOR: "Mandatory quota cell projected well short",
  HARD_QUOTA_CELL_BEHIND_PACE: "Mandatory quota cell behind pace",
  HARD_QUOTA_REQUIREMENT_REOPENED: "Mandatory quota cell reopened after rejections",
  QUOTA_CELL_FAR_BEHIND: "Quota cell far behind overall progress",
  QUOTA_CELL_LAGGING: "Quota cell behind overall progress",
  TARGET_COVERED_HARD_QUOTA_UNMET: "Total target covered, mandatory quota unmet",
  JOINT_QUOTA_FEASIBILITY_NOT_ESTABLISHED: "Combined quota feasibility not established",
  PARTITION_NO_LONGER_RECONCILES: "Quota cells no longer add up to the project",
  PROJECT_CAPACITY_NOT_APPLIED_TO_CELLS: "Project-level capacity not applied to quota cells",
  QUOTA_CAPACITY_OVERLAP: "Quota capacity may overlap",
  OVERLAP_UNCERTAIN: "Possible overlap between quota capacities",
  SOFT_TARGET: "Soft quota target",
  // Incidence, length of interview and quality
  INCIDENCE_BELOW_EXPECTED: "Incidence below expected",
  INCIDENCE_WELL_BELOW_EXPECTED: "Incidence well below expected",
  INCIDENCE_DECLINING: "Incidence declining",
  LOI_ABOVE_EXPECTED: "Interview length above expected",
  LOI_ABOVE_TOLERANCE: "Interview length above tolerance",
  LOI_NOT_REPORTED_RECENTLY: "Interview length not reported recently",
  HIGH_REJECTION_RATE: "High rejection rate",
  REJECTION_RATE_ABOVE_THRESHOLD: "Rejection rate above threshold",
  PENDING_REVIEW_NOT_REPORTED: "Pending quality reviews not reported",
  PENDING_REVIEW_OUTSTANDING: "Completes awaiting quality review",
  TECHNICAL_FAILURES_NOT_REPORTED: "Technical failures not reported",
  // Vendors and commitments
  VENDOR_NOT_REPORTING: "Vendor has not reported",
  VENDOR_REJECTION_ABOVE_PEERS: "Vendor rejections above other vendors",
  VENDOR_TRAFFIC_NOT_REPORTED: "Vendor traffic not reported",
  COMMITMENT_CAPACITY_UNKNOWN: "Vendor capacity not stated",
  COMMITMENT_TIMING_NOT_STATED: "Vendor delivery date not confirmed",
  COMMITMENT_OVERDUE: "Vendor commitment overdue",
  COMMITMENT_DECLINED: "Vendor commitment declined",
  COMMITMENT_POSSIBLY_OUT_OF_DATE: "Vendor commitment may be out of date",
  TIMING_NOT_STATED: "Delivery date not stated",
  INCREMENTALITY_UNKNOWN: "Not known whether capacity is additional",
  INCREMENTALITY_UNVERIFIED: "Additional capacity not verified",
  CAPACITY_UNKNOWN: "Capacity not known",
  CAPACITY_EXCEEDED: "More than the recorded capacity",
  CAPACITY_ALREADY_IN_BASELINE: "Capacity already in normal delivery",
  DELIVERY_AFTER_DEADLINE: "Delivers after the deadline",
  DELIVERY_DATE_IN_PAST: "Delivery date already passed",
  // Cost, budget and approvals
  COST_UNKNOWN: "Cost not known",
  OVER_BUDGET: "Over the stated budget",
  BUDGET_CURRENCY_MISMATCH: "Budget in a different currency",
  EXTENSION_BEYOND_CLIENT_DELIVERY: "Extension goes past client delivery",
  BUDGET_CONFIRMATION: "Budget confirmation",
  CLIENT_APPROVAL: "Client approval",
  CAPACITY_CONFIRMATION: "Capacity confirmation",
  CONFIRM_CAPACITY: "Written vendor confirmation",
  DEADLINE_EXTENSION: "Deadline extension approval",
  QUOTA_RELAXATION: "Quota relaxation approval",
  INCREMENTAL_COST: "Commercial approval of the cost",
  ADD_SUPPLIER: "Approval to add a supplier",
  NON_OVERLAP_EVIDENCE: "Evidence of no overlap",
};

/** A readable title for a code. An unmapped code is turned into words, never hidden. */
export function findingTitle(code: string): string {
  const known = FINDING_TITLES[code];
  if (known) return known;
  const words = code.toLowerCase().replaceAll("_", " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : code;
}
