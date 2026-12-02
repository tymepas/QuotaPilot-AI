"use client";

// Fields of the CSV import form: which template, and the file's content.
// The file is read in the browser and sent as text; all parsing and validation happen in
// the backend. No column is guessed or mapped here.

import { Download } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { FormSection, inputClass, secondaryButton } from "@/components/forms";
import { formatCount } from "@/lib/format";

export interface TemplateInfo {
  kind: string;
  title: string;
  grain: string;
  fileName: string;
  description: string;
  csv: string;
  columns: Array<{ name: string; required: boolean; type: string; description: string }>;
}

export function ImportFields({ templates, maxBytes, maxRows, rules }: { templates: TemplateInfo[]; maxBytes: number; maxRows: number; rules: string[] }) {
  const [kind, setKind] = useState(templates[0]?.kind ?? "");
  const [csvText, setCsvText] = useState("");
  const [fileNote, setFileNote] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const template = templates.find((item) => item.kind === kind) ?? templates[0];

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > maxBytes) {
      setFileNote(`"${file.name}" is ${formatCount(file.size)} bytes. The limit is ${formatCount(maxBytes)} bytes. Split the file and import it in parts.`);
      event.target.value = "";
      return;
    }
    const content = await file.text();
    setCsvText(content);
    setFileNote(`Loaded "${file.name}" (${formatCount(file.size)} bytes). Check it below, then preview.`);
    area.current?.dispatchEvent(new CustomEvent("qp:edited", { bubbles: true }));
  }

  if (!template) return null;
  return (
    <>
      <FormSection title="1. Choose what the file contains" description="Each kind of observation has its own template. A file must match one template exactly; there is no universal sheet and no automatic column matching.">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div>
            <label htmlFor="kind" className="block text-sm font-medium text-slate-800">Template</label>
            <select id="kind" name="kind" data-testid="import-kind" value={kind} onChange={(event) => setKind(event.target.value)} className={inputClass}>
              {templates.map((item) => <option key={item.kind} value={item.kind}>{item.title}</option>)}
            </select>
            <p className="mt-2 text-xs text-slate-600">{template.description}</p>
            <a
              data-testid="template-download"
              download={template.fileName}
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(template.csv)}`}
              className={`${secondaryButton} mt-3 px-3 py-1.5 text-xs`}
            >
              <Download aria-hidden className="size-3.5" />Download the {template.title.toLowerCase()} template
            </a>
          </div>
          <div className="overflow-x-auto lg:col-span-2">
            <table data-testid="template-columns" className="w-full min-w-[520px] border-collapse text-left text-xs">
              <caption className="pb-1 text-left font-semibold text-slate-800">Columns of this template, in order</caption>
              <thead>
                <tr className="text-slate-600">
                  <th scope="col" className="py-1 pr-3 font-medium">Column</th>
                  <th scope="col" className="px-3 py-1 font-medium">Required</th>
                  <th scope="col" className="px-3 py-1 font-medium">Value</th>
                  <th scope="col" className="py-1 pl-3 font-medium">Meaning</th>
                </tr>
              </thead>
              <tbody>
                {template.columns.map((column) => (
                  <tr key={column.name} className="border-t border-slate-100 align-top">
                    <th scope="row" className="whitespace-nowrap py-1 pr-3 font-mono font-medium text-slate-800">{column.name}</th>
                    <td className="px-3 py-1 text-slate-700">{column.required ? "Yes" : "No"}</td>
                    <td className="px-3 py-1 text-slate-700">{column.type}</td>
                    <td className="py-1 pl-3 text-slate-700">{column.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </FormSection>

      <FormSection title="2. Provide the file" description={`Choose a .csv file or paste its content. Limits: ${formatCount(maxBytes)} bytes and ${formatCount(maxRows)} data rows per file.`}>
        <div className="flex flex-col gap-3">
          <div>
            <label htmlFor="csvFile" className="block text-sm font-medium text-slate-800">CSV file</label>
            <input id="csvFile" type="file" accept=".csv,text/csv" data-testid="import-file" onChange={onFile}
              className="mt-1 block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-800 hover:file:bg-slate-200" />
            {fileNote ? <p role="status" data-testid="import-file-note" className="mt-1 text-xs text-slate-600">{fileNote}</p> : null}
          </div>
          <div>
            <label htmlFor="csvText" className="block text-sm font-medium text-slate-800">File content</label>
            <textarea
              ref={area}
              id="csvText"
              name="csvText"
              data-testid="import-text"
              required
              rows={10}
              spellCheck={false}
              value={csvText}
              onChange={(event) => setCsvText(event.target.value)}
              placeholder={template.csv}
              className={`${inputClass} font-mono text-xs leading-relaxed`}
            />
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600">
            {rules.map((rule) => <li key={rule}>{rule}</li>)}
          </ul>
        </div>
      </FormSection>
    </>
  );
}
