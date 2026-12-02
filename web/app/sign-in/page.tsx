import { CircleAlert } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { safeReturnPath } from "@/lib/server/guard";
import { securityConfigured } from "@/lib/server/security";
import { getSession } from "@/lib/server/session";
import { SignInForm } from "./SignInForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Operator sign-in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const params = await searchParams;
  const next = safeReturnPath(typeof params.next === "string" ? params.next : null);
  if (await getSession()) redirect(next);
  const configured = securityConfigured();

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-6">
      <PageHeader
        title="Operator sign-in"
        description="Viewing fieldwork data needs no sign-in. Registering a project, recording a snapshot or importing data does, so that every change is attributed to an operator."
      />
      <Card className="p-5 sm:p-6">
        {configured ? <SignInForm next={next} /> : (
          <div role="alert" data-testid="sign-in-not-configured" className="flex items-start gap-3 text-sm text-slate-700">
            <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold text-slate-900">Operator access is not set up on this server.</p>
              <p className="mt-1">
                Run <span className="font-mono text-xs">npm run operator:set-code</span> in the project folder, then restart the Gateway and the dashboard.
                It creates the operator record and the signing keys locally; nothing is sent anywhere.
              </p>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
