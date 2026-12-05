import { Clock, LockKeyhole, LogIn, LogOut, ShieldCheck, UserRound } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { signOutAction } from "@/app/actions";
import { CLOCK_LABELS, CLOCK_NOTES, formatDateTime, MODE_LABELS } from "@/lib/format";
import { getServiceHealth } from "@/lib/server/fieldwork";
import { csrfTokenFor, getSession } from "@/lib/server/session";

/** Why operator sign-in exists, in one sentence (also on the sign-in page). */
export const SIGN_IN_PURPOSE = "Sign in as an operator to register projects, update fieldwork data and approve internal recovery actions. Viewing data and running investigations need no sign-in.";

const chip = "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset";

/**
 * Says which workspace and which clock the figures on screen come from, whether this
 * service instance accepts changes, and who is signed in. All of it is reported by the
 * backend instance or by the server's own session; nothing is assumed.
 */
export async function RuntimeBar() {
  // Always rendered per request. A statically generated page (the not-found page) would
  // otherwise show the workspace and sign-in state as they were when the app was built.
  await connection();
  const [session, health] = await Promise.all([
    getSession(),
    getServiceHealth().then((result) => result.data, () => null),
  ]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-200 bg-slate-50 px-4 py-2 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center gap-2">
        {health ? (
          <>
            <span
              data-testid="runtime-mode"
              data-mode={health.mode}
              data-clock={health.clock.mode}
              title={CLOCK_NOTES[health.clock.mode]}
              className={`${chip} ${health.clock.fixed ? "bg-indigo-50 text-indigo-900 ring-indigo-200" : "bg-white text-slate-700 ring-slate-300"}`}
            >
              <Clock aria-hidden className="size-3.5" />
              <span>{MODE_LABELS[health.mode] ?? health.mode}</span>
              <span className="hidden sm:inline">
                · {CLOCK_LABELS[health.clock.mode] ?? health.clock.mode}
                {health.clock.fixed ? `: ${formatDateTime(health.clock.referenceTime)}` : ""}
              </span>
            </span>
            <span
              data-testid="changes-status"
              data-enabled={health.writes.enabled ? "true" : "false"}
              title={health.writes.note}
              className={`${chip} ${health.writes.enabled ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-white text-slate-700 ring-slate-300"}`}
            >
              {health.writes.enabled ? <ShieldCheck aria-hidden className="size-3.5" /> : <LockKeyhole aria-hidden className="size-3.5" />}
              {health.writes.enabled ? "Changes enabled" : "Read-only"}
            </span>
          </>
        ) : (
          <span data-testid="runtime-mode" data-mode="unknown" className={`${chip} bg-white text-slate-600 ring-slate-300`}>Workspace unknown: backend not reachable</span>
        )}
      </div>

      {session ? (
        <form action={signOutAction} className="flex items-center gap-2">
          <input type="hidden" name="csrf" value={csrfTokenFor(session)} />
          <span data-testid="operator-status" data-signed-in="true" className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <UserRound aria-hidden className="size-3.5" />
            Signed in as <span data-testid="operator-id" className="font-semibold text-slate-900">{session.operatorId}</span>
          </span>
          <button type="submit" data-testid="sign-out" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-teal-700 hover:bg-white hover:text-teal-800">
            <LogOut aria-hidden className="size-3.5" />
            Sign out
          </button>
        </form>
      ) : (
        <div className="flex items-center gap-2">
          <span id="operator-sign-in-help" data-testid="operator-sign-in-help" className="hidden text-xs text-slate-500 lg:inline">
            Monitoring and investigations need no sign-in. Sign in to change data.
          </span>
          <Link
            href="/sign-in"
            data-testid="operator-status"
            data-signed-in="false"
            aria-describedby="operator-sign-in-help"
            title={SIGN_IN_PURPOSE}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-teal-700 hover:bg-white hover:text-teal-800"
          >
            <LogIn aria-hidden className="size-3.5" />
            Operator sign-in
          </Link>
        </div>
      )}
    </div>
  );
}
