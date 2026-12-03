// Entry point into the copilot from an operational view. The project being viewed and a
// fitting question travel in the link, so the operator does not choose them again.

import { Bot } from "lucide-react";
import Link from "next/link";
import { copilotHref } from "@/lib/copilot/guides";

export function CopilotLink({ projectId = null, guide, label, testId = "copilot-entry" }: { projectId?: string | null; guide: string; label: string; testId?: string }) {
  return (
    <Link
      href={copilotHref(projectId, guide)} data-testid={testId} data-guide={guide}
      className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50"
    >
      <Bot aria-hidden className="size-3.5" />
      {label}
    </Link>
  );
}
