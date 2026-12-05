import type { Metadata, Viewport } from "next";
import { Suspense, type ReactNode } from "react";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import { MobileNav, Sidebar } from "@/components/Navigation";
import { RuntimeBar } from "@/components/RuntimeBar";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "QuotaPilot AI", template: "%s · QuotaPilot AI" },
  description: "Intelligent market research fieldwork operations copilot. Monitor. Analyse. Anticipate. Recover. Deliver.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b1f3a" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-sm">
          Skip to content
        </a>
        <Sidebar />
        <MobileNav />
        <div className="lg:pl-64 print:pl-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 sm:px-6 lg:px-8">
            <p className="text-xs text-slate-500">
              <span className="font-semibold text-slate-700">Synthetic demonstration data</span>
              <span className="hidden sm:inline"> · fictional clients, projects and figures</span>
            </p>
            <ConnectionStatus />
          </div>
          <Suspense fallback={null}>
            <RuntimeBar />
          </Suspense>
          <main id="main" className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8 print:max-w-none print:p-0">
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
