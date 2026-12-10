"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  ClipboardList,
  ExternalLink,
  LogOut,
  MessageSquare,
  Package,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { PwaInstallBanner } from "@/components/admin/pwa-install-banner";

interface AdminShellProps {
  admin: {
    id: number;
    name: string;
    email: string;
  };
  storeUrl: string;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: "/admin", label: "Orders", icon: ClipboardList },
  { href: "/admin/inbox", label: "Inbox", icon: MessageSquare },
  { href: "/admin/products", label: "Products", icon: Package },
  { href: "/admin/settings", label: "Settings", icon: Settings },
] as const;

export function AdminShell({ admin, storeUrl, children }: AdminShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/admin/logout", { method: "POST" });
    } finally {
      router.push("/admin/login");
      router.refresh();
    }
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F3F8FA] text-[#102A3D]">
      <header className="no-print sticky top-0 z-30 border-b border-[#D7E6EE] bg-[#10334B] text-white shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/admin" className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#138B89] text-white shadow-inner">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-base font-extrabold tracking-tight text-white">
                    AYAT Hearing Care
                  </span>
                  <span className="hidden rounded-full bg-[#F5B735] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#10334B] sm:inline-block">
                    Admin
                  </span>
                </div>
                <p className="text-[11px] text-[#B8D4E3]">
                  Better Hearing, Better Life · COD Operations
                </p>
              </div>
            </Link>
          </div>

          <nav className="order-3 flex w-full items-center gap-1.5 overflow-x-auto pb-0.5 md:order-none md:w-auto md:overflow-visible md:pb-0 sm:gap-2">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.href === "/admin"
                  ? pathname === "/admin"
                  : pathname.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                    isActive
                      ? "bg-[#138B89] text-white shadow-sm"
                      : "text-[#D4E7F1] hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5">
            <a
              href={storeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden items-center gap-1 rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-semibold text-[#D4E7F1] transition hover:bg-white/10 hover:text-white md:inline-flex"
            >
              <span>Landing Site</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>

            <div className="hidden text-right sm:block">
              <div className="text-xs font-bold text-white">{admin.name}</div>
              <div className="text-[11px] text-[#B8D4E3]">{admin.email}</div>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500/80 disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{loggingOut ? "Signing out..." : "Sign Out"}</span>
            </button>
          </div>
        </div>
        <PwaInstallBanner />
      </header>

      <main className="mx-auto max-w-7xl px-3 py-4 sm:px-6 sm:py-6">{children}</main>
    </div>
  );
}
