"use client";

import {
  Bot, ClipboardPlus, FileUp, FolderKanban, LayoutDashboard, LifeBuoy, Menu, MessagesSquare, Users, X, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

interface NavItem {
  label: string;
  href?: string;
  icon: LucideIcon;
  match?: (path: string) => boolean;
}

/** Modules that work today. */
const ACTIVE: NavItem[] = [
  { label: "Command Centre", href: "/", icon: LayoutDashboard, match: (p) => p === "/" },
  { label: "Project Monitoring", href: "/projects", icon: FolderKanban, match: (p) => p.startsWith("/projects") && p !== "/projects/new" && !p.endsWith("/recovery") },
  { label: "Vendor Intelligence", href: "/vendors", icon: Users, match: (p) => p.startsWith("/vendors") },
  { label: "Recovery Simulator", href: "/recovery", icon: LifeBuoy, match: (p) => p.startsWith("/recovery") || (p.startsWith("/projects/") && p.endsWith("/recovery")) },
  { label: "Register Project", href: "/projects/new", icon: ClipboardPlus, match: (p) => p === "/projects/new" },
  { label: "Import Data", href: "/import", icon: FileUp, match: (p) => p.startsWith("/import") },
];

/** Later-phase modules: shown for orientation, clearly not operational, not links. */
const PLANNED: NavItem[] = [
  { label: "AI Fieldwork Copilot", icon: Bot },
  { label: "Communications", icon: MessagesSquare },
];

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-md">
      <span aria-hidden className="grid size-8 place-items-center rounded-lg bg-teal-500 text-sm font-bold text-navy-950">QP</span>
      <span className="leading-tight">
        <span className="block text-sm font-semibold text-white">QuotaPilot AI</span>
        <span className="block text-[11px] text-slate-300">Fieldwork operations copilot</span>
      </span>
    </Link>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? "/";
  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      <ul className="flex flex-col gap-1">
        {ACTIVE.map((item) => {
          const active = item.match?.(pathname) ?? false;
          return (
            <li key={item.label}>
              <Link
                href={item.href!}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active ? "bg-white/10 text-white" : "text-slate-200 hover:bg-white/5 hover:text-white"
                }`}
              >
                <item.icon aria-hidden className={`size-4 ${active ? "text-teal-300" : "text-slate-300"}`} />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <div>
        <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Planned modules</p>
        <ul className="mt-2 flex flex-col gap-1">
          {PLANNED.map((item) => (
            <li key={item.label} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-400">
              <item.icon aria-hidden className="size-4" />
              <span className="flex-1">{item.label}</span>
              <span className="rounded border border-slate-500 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-slate-300">Planned</span>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

/** Fixed sidebar for large screens. */
export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col gap-8 overflow-y-auto bg-navy-900 px-4 py-5 lg:flex">
      <div className="px-1"><Brand /></div>
      <NavList />
      <p className="mt-auto px-3 text-[11px] leading-relaxed text-slate-400">
        Phase 2 · synthetic data. QuotaPilot monitors surveys that are already in fieldwork; it does not create or launch surveys.
      </p>
    </aside>
  );
}

/** Top bar with a slide-down menu for small screens. */
export function MobileNav() {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-30 bg-navy-900 lg:hidden">
      <div className="flex h-14 items-center justify-between px-4">
        <Brand />
        <button
          type="button"
          data-testid="mobile-menu-button"
          aria-expanded={open}
          aria-controls="mobile-menu"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((value) => !value)}
          className="grid size-10 place-items-center rounded-lg text-slate-100 hover:bg-white/10"
        >
          {open ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
        </button>
      </div>
      {open ? (
        <div id="mobile-menu" data-testid="mobile-menu" className="max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-t border-white/10 px-3 pb-5 pt-3">
          <NavList onNavigate={() => setOpen(false)} />
        </div>
      ) : null}
    </header>
  );
}
