"use client";

import { ErrorPanel } from "@/components/ui";

/** Last-resort boundary for unexpected rendering failures. Data-layer failures are handled in each page. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <ErrorPanel
        error={{ kind: "UNKNOWN", code: "RENDER_ERROR", title: "This page could not be displayed", message: "An unexpected error occurred while rendering. No fieldwork data is shown." }}
      />
      <div>
        <button type="button" onClick={reset} className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800">
          Try again
        </button>
      </div>
    </div>
  );
}
