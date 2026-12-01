"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import clsx from "clsx";
import {
  AlertTriangle,
  Bell,
  ClipboardList,
  IndianRupee,
  FileBarChart,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  ScanSearch,
  Send,
  Settings,
  Truck,
  Undo2,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/brand";
import type { NavItem } from "./nav";

const ICONS: Record<NavItem["icon"], typeof Package> = {
  dashboard: LayoutDashboard,
  shipments: Package,
  send: Send,
  track: ScanSearch,
  exceptions: AlertTriangle,
  trace: Waypoints,
  cod: IndianRupee,
  returns: Undo2,
  couriers: Truck,
  reports: FileBarChart,
  notifications: Bell,
  settings: Settings,
  users: Users,
  audit: ClipboardList,
};

interface Props {
  /** Booking test mode is on: a banner on every page. */
  testMode?: boolean;
  brandName: string;
  logoUrl: string | null;
  items: NavItem[];
  user: { name: string; email: string; roleLabel: string };
  signOutAction: () => Promise<void>;
  children: ReactNode;
}

export function AppShell({ testMode, brandName, logoUrl, items, user, signOutAction, children }: Props) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const nav = (
    <nav className="flex flex-1 flex-col gap-0.5 px-3 py-4" aria-label="Main">
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setOpen(false)}
            aria-current={active ? "page" : undefined}
            className={clsx(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium",
              active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
            )}
          >
            <Icon className={clsx("size-4", active ? "text-brand" : "text-slate-400")} aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );

  const footer = (
    <div className="border-t border-slate-200 p-3">
      <div className="px-2 pb-2">
        <p className="truncate text-sm font-medium text-slate-900">{user.name || user.email}</p>
        <p className="truncate text-xs text-slate-500">{user.roleLabel}</p>
      </div>
      <form action={signOutAction}>
        <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-600 hover:bg-slate-100">
          <LogOut className="size-4" aria-hidden /> Sign out
        </button>
      </form>
    </div>
  );

  const brand = (
    <div className="flex h-14 items-center gap-2.5 border-b border-slate-200 px-5">
      <BrandMark name={brandName} logoUrl={logoUrl} size="sm" />
      <span className="truncate text-sm font-semibold text-slate-900">{brandName}</span>
    </div>
  );

  return (
    <div className="min-h-screen">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-slate-200 bg-white lg:flex">
        {brand}
        {nav}
        {footer}
      </aside>

      {/* Mobile top bar + drawer */}
      <div className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white px-4 lg:hidden">
        <button onClick={() => setOpen(true)} className="-ml-1 rounded-md p-1.5 text-slate-600" aria-label="Open menu">
          <Menu className="size-5" />
        </button>
        <span className="truncate text-sm font-semibold">{brandName}</span>
      </div>
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col bg-white shadow-xl">
            <button onClick={() => setOpen(false)} className="absolute right-3 top-3.5 rounded-md p-1 text-slate-500" aria-label="Close menu">
              <X className="size-5" />
            </button>
            {brand}
            {nav}
            {footer}
          </aside>
        </div>
      ) : null}

      <main className="lg:pl-60">
        {testMode ? (
          <div role="status" className="border-b border-amber-300 bg-amber-100 px-4 py-1.5 text-center text-xs font-semibold tracking-wide text-amber-900">
            TEST MODE: bookings are not real (Settings → Booking)
          </div>
        ) : null}
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">{children}</div>
      </main>
    </div>
  );
}
