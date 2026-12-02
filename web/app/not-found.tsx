import Link from "next/link";

export default function NotFound() {
  return (
    <div data-testid="not-found" className="flex flex-col items-start gap-3 rounded-xl border border-slate-200 bg-white p-6">
      <h1 className="text-lg font-semibold text-navy-900">Not found</h1>
      <p className="text-sm text-slate-600">That page or project does not exist in the fieldwork backend.</p>
      <Link href="/" className="text-sm font-semibold text-teal-700 hover:text-teal-800">Back to the Command Centre</Link>
    </div>
  );
}
