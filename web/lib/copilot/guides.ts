// Guided investigation questions. They are ordinary questions: choosing one fills the
// question box, and the operator can edit it before running the investigation.

import type { Scope } from "./types";

export interface GuidedQuestion {
  id: string;
  scope: Scope;
  group: "Portfolio" | "Project" | "Recovery";
  question: string;
}

export const GUIDED_QUESTIONS: GuidedQuestion[] = [
  { id: "portfolio-attention", scope: "portfolio", group: "Portfolio", question: "Which projects require my immediate attention?" },
  { id: "portfolio-deadlines", scope: "portfolio", group: "Portfolio", question: "Which projects may miss their fieldwork deadline?" },
  { id: "portfolio-quotas", scope: "portfolio", group: "Portfolio", question: "Which projects have critical mandatory quota requirements?" },
  { id: "portfolio-vendors", scope: "portfolio", group: "Portfolio", question: "Which projects need vendor follow-up?" },
  { id: "portfolio-freshness", scope: "portfolio", group: "Portfolio", question: "Which projects have stale or insufficient observations?" },

  { id: "project-risk", scope: "project", group: "Project", question: "Why is this project at risk?" },
  { id: "project-achievable", scope: "project", group: "Project", question: "Is the remaining sample achievable before the deadline?" },
  { id: "project-quotas", scope: "project", group: "Project", question: "Which quotas are behind pace?" },
  { id: "project-aggregate", scope: "project", group: "Project", question: "Why is aggregate delivery not enough to establish successful completion?" },
  { id: "project-incidence", scope: "project", group: "Project", question: "How is incidence performing against expectations?" },
  { id: "project-loi", scope: "project", group: "Project", question: "Is the observed LOI higher than expected?" },
  { id: "project-traffic", scope: "project", group: "Project", question: "What are the important survey traffic outcomes?" },
  { id: "project-quality", scope: "project", group: "Project", question: "Are vendor rejections affecting delivery?" },

  { id: "recovery-options", scope: "project", group: "Recovery", question: "What recovery options are supported by the current evidence?" },
  { id: "recovery-commitments", scope: "project", group: "Recovery", question: "Evaluate the confirmed vendor commitments." },
  { id: "recovery-compare", scope: "project", group: "Recovery", question: "Compare the available recovery options." },
  { id: "recovery-no-extension", scope: "project", group: "Recovery", question: "Can this project recover without extending the deadline?" },
  { id: "recovery-extension", scope: "project", group: "Recovery", question: "What would a hypothetical extension achieve?" },
  { id: "recovery-missing", scope: "project", group: "Recovery", question: "What capacity or approvals are still missing?" },
  { id: "recovery-confirm", scope: "project", group: "Recovery", question: "What should I ask the client or vendors to confirm?" },
];

/** A link into the copilot for the project being viewed, with a question already chosen. */
export function copilotHref(projectId: string | null, guideId?: string): string {
  const params = new URLSearchParams();
  if (projectId) { params.set("scope", "project"); params.set("projectId", projectId); } else params.set("scope", "portfolio");
  if (guideId) params.set("guide", guideId);
  return `/copilot?${params.toString()}`;
}
