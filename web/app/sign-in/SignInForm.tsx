"use client";

import { CircleAlert, LoaderCircle } from "lucide-react";
import { useActionState } from "react";
import { signInAction } from "@/app/actions";
import { inputClass, primaryButton } from "@/components/forms";
import type { SignInState } from "@/lib/flow";

const initial: SignInState = { error: null };

export function SignInForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signInAction, initial);
  return (
    <form action={action} data-testid="sign-in-form" className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <div>
        <label htmlFor="accessCode" className="block text-sm font-medium text-slate-800">Operator access code</label>
        <input
          id="accessCode"
          name="accessCode"
          type="password"
          required
          autoComplete="current-password"
          autoCapitalize="characters"
          spellCheck={false}
          aria-describedby="accessCode-hint"
          aria-invalid={state.error ? true : undefined}
          className={`${inputClass} font-mono`}
        />
        <p id="accessCode-hint" className="mt-1 text-xs text-slate-500">
          The code you chose with &quot;npm run operator:set-code&quot;, or the one issued by &quot;npm run operator:init&quot;. It is checked on this server and is never sent to the fieldwork backend.
        </p>
      </div>
      {state.error ? (
        <p role="alert" data-testid="sign-in-error" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {state.error}
        </p>
      ) : null}
      <div>
        <button type="submit" data-testid="sign-in-submit" disabled={pending} aria-busy={pending} className={primaryButton}>
          {pending ? <><LoaderCircle aria-hidden className="size-4 animate-spin" />Checking…</> : "Sign in"}
        </button>
      </div>
    </form>
  );
}
