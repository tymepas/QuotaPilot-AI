"use client";

// Communication drafts: editable text and a copy control. Nothing here sends anything.
// The operator copies a draft into their own mail or chat and sends it themselves.

import { Check, Copy, MailWarning, RotateCcw } from "lucide-react";
import { useState } from "react";
import { inputClass } from "@/components/forms";
import type { CommunicationDraft } from "@/lib/copilot/types";

const NOTICE = "Draft only. QuotaPilot sends nothing and knows no recipients. Review the text, edit it, then copy it into your own mail or chat and send it yourself.";

function DraftCard({ draft }: { draft: CommunicationDraft }) {
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const edited = subject !== draft.subject || body !== draft.body;

  async function copy() {
    const text = `Subject: ${subject}\n\n${body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied("copied");
    } catch {
      // Clipboard access can be refused by the browser: the text stays selectable in the box.
      setCopied("failed");
    }
  }

  return (
    <li data-testid="draft" data-kind={draft.kind} data-source={draft.source} data-edited={edited} className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">{draft.title}</h3>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
          {draft.source === "TEMPLATE" ? "Template filled from evidence" : "Written by the model, validated against evidence"} · {draft.evidenceRefs.length} evidence items
        </span>
      </div>
      <label htmlFor={`${draft.id}-subject`} className="mt-3 block text-xs font-medium text-slate-700">Subject</label>
      <input id={`${draft.id}-subject`} data-testid="draft-subject" value={subject} onChange={(e) => { setSubject(e.target.value); setCopied("idle"); }} maxLength={200} className={inputClass} />
      <label htmlFor={`${draft.id}-body`} className="mt-3 block text-xs font-medium text-slate-700">Message (editable)</label>
      <textarea
        id={`${draft.id}-body`} data-testid="draft-body" value={body} onChange={(e) => { setBody(e.target.value); setCopied("idle"); }}
        rows={Math.min(22, Math.max(8, body.split("\n").length + 1))} maxLength={6000} className={`${inputClass} resize-y font-mono text-xs leading-relaxed`}
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" data-testid="draft-copy" onClick={copy} className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800">
          {copied === "copied" ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />}
          {copied === "copied" ? "Copied" : "Copy draft"}
        </button>
        {edited ? (
          <button type="button" data-testid="draft-reset" onClick={() => { setSubject(draft.subject); setBody(draft.body); setCopied("idle"); }} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <RotateCcw aria-hidden className="size-3.5" />Restore the generated text
          </button>
        ) : null}
        <span role="status" data-testid="draft-copy-status" data-state={copied} className="text-xs text-slate-600">
          {copied === "copied" ? "Copied to the clipboard. Nothing was sent." : copied === "failed" ? "The browser refused clipboard access. Select the text and copy it." : ""}
        </span>
      </div>
      {edited ? <p className="mt-2 text-xs text-amber-900">You edited this draft. Figures you change are no longer checked against the evidence.</p> : null}
    </li>
  );
}

export function DraftsPanel({ drafts }: { drafts: CommunicationDraft[] }) {
  if (drafts.length === 0) return null;
  return (
    <section data-testid="drafts" aria-label="Communication drafts" className="rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="border-b border-slate-100 px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-900">Communication drafts</h2>
        <p data-testid="drafts-notice" className="mt-1 flex items-start gap-1.5 text-xs font-medium text-amber-900"><MailWarning aria-hidden className="mt-0.5 size-3.5 shrink-0" />{NOTICE}</p>
      </div>
      <ul className="flex flex-col gap-3 px-5 py-4">{drafts.map((d) => <DraftCard key={d.id} draft={d} />)}</ul>
    </section>
  );
}
