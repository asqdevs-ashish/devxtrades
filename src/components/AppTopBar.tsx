"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useAppStore } from "@/store/useAppStore";
import { useStatus } from "@/hooks/useStatus";
import { useOnlineStatus } from "@/hooks/useQuotes";
import { SymbolSearch } from "./SymbolSearch";
import { Btn, StatusBadge } from "./ui";
import { Icon } from "./icons";
import { InstallButton } from "./PwaManager";
import { BrandMark, Wordmark } from "./brand";
import { QuickThemeMenu, ThemeSwatchRow } from "./theme/ThemeCards";
import { AccountMenu, confirmAndSignOut } from "./auth/AccountMenu";
import { useOwner } from "@/lib/client/owner";

const NAV = [
  { href: "/", label: "Chart" },
  { href: "/markets", label: "Markets" },
  { href: "/screener", label: "Screener" },
  { href: "/alerts", label: "Alerts" },
  { href: "/paper", label: "Paper" },
  { href: "/backtest", label: "Backtest" },
  { href: "/journal", label: "Journal" },
  { href: "/calendar", label: "Calendar" },
  { href: "/status", label: "Status" },
  { href: "/settings", label: "Settings" },
];

export function AppTopBar() {
  const pathname = usePathname();
  const router = useRouter();
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setSlot = useAppStore((s) => s.setSlot);
  const setActiveSlot = useAppStore((s) => s.setActiveSlot);
  const { status, error: statusError, errorKind: statusErrorKind } = useStatus();
  const online = useOnlineStatus();
  const [showSearch, setShowSearch] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const owner = useOwner();

  const liveProviders = status?.providers.filter((p) => p.configured && p.provider !== "demo") ?? [];
  const binanceLive = status?.providers.find((p) => p.provider === "binance")?.configured;

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-elev)] px-2 sm:px-3">
      <Link href="/" className="flex shrink-0 items-center gap-2" aria-label="DEVXTRADES home">
        <BrandMark size={22} />
        <Wordmark className="hidden sm:inline" />
      </Link>

      <nav className="mask-fade hidden items-center gap-0.5 overflow-x-auto md:flex">
        {NAV.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`rounded px-2 py-1 text-[12px] ${active ? "bg-[var(--chip)] text-[var(--accent)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"}`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <button className="btn ml-1 hidden lg:inline-flex" onClick={() => setShowSearch(true)}>
        <Icon name="search" size={13} />
        <span className="text-[var(--text-muted)]">Search instrument</span>
        <kbd className="rounded border border-[var(--border)] px-1 text-[9px] text-[var(--text-muted)]">/</kbd>
      </button>

      <div className="ml-auto flex items-center gap-1.5">
        {!online || statusErrorKind === "unreachable" ? (
          // Browser offline, or the DEVXTRADES server did not answer the last status check: never LIVE.
          <span title={statusError ?? "Browser is offline"} data-testid="app-feed-status" data-status="disconnected" className="contents">
            <StatusBadge status="disconnected" />
          </span>
        ) : statusError ? (
          // The server answered with an error: a server-side problem, not a lost connection.
          <span title={statusError} data-testid="app-feed-status" data-status="error" className="contents">
            <StatusBadge status="error" detail={statusError} />
          </span>
        ) : settings.dataMode === "demo" ? (
          <span className="chip" style={{ color: "var(--demo)", background: "color-mix(in srgb, var(--demo) 14%, transparent)" }}>
            DEMO
          </span>
        ) : binanceLive ? (
          <span className="hidden items-center gap-1.5 sm:flex">
            <StatusBadge status="live" />
            <span className="text-[10px] text-[var(--text-muted)]">{liveProviders.length} provider(s)</span>
          </span>
        ) : (
          <StatusBadge status="not_configured" />
        )}

        <div className="flex overflow-hidden rounded border border-[var(--border)]">
          <button
            className={`px-2 py-1 text-[11px] ${settings.dataMode === "live" ? "bg-[var(--chip)] text-[var(--text)]" : "text-[var(--text-muted)]"}`}
            onClick={() => updateSettings({ dataMode: "live" })}
            title="Use configured live providers only"
          >
            LIVE
          </button>
          <button
            className={`px-2 py-1 text-[11px] ${settings.dataMode === "demo" ? "bg-[var(--chip)] text-[var(--demo)]" : "text-[var(--text-muted)]"}`}
            onClick={() => updateSettings({ dataMode: "demo" })}
            title="Simulated data, clearly labelled"
          >
            DEMO
          </button>
        </div>

        <InstallButton />
        <Link href="/settings" className="tool-grid-btn hidden sm:inline-flex" title="Settings · Data providers" aria-label="Settings">
          <Icon name="settings" size={15} />
        </Link>
        <span className="hidden md:contents">
          <QuickThemeMenu />
        </span>
        <button
          className="tool-grid-btn"
          onClick={() => updateSettings({ theme: settings.theme === "dark" ? "light" : settings.theme === "light" ? "system" : "dark" })}
          title={`Theme: ${settings.theme === "dark" ? "Dark" : settings.theme === "light" ? "Light" : "System"} (click for ${
            settings.theme === "dark" ? "Light" : settings.theme === "light" ? "System" : "Dark"
          })`}
          aria-label="Toggle theme"
          data-theme-setting={settings.theme}
        >
          <Icon name={settings.theme === "dark" ? "moon" : settings.theme === "light" ? "sun" : "monitor"} size={15} />
        </button>
        <span className="hidden md:contents">
          <AccountMenu />
        </span>
        <button className="tool-grid-btn md:hidden" onClick={() => setShowMenu(true)} aria-label="Menu">
          <Icon name="menu" size={16} />
        </button>
      </div>

      <SymbolSearch
        open={showSearch}
        onClose={() => setShowSearch(false)}
        onSelect={(inst) => {
          setSlot(0, { instrumentId: inst.id });
          setActiveSlot(0);
          if (pathname !== "/") router.push("/");
        }}
      />

      {showMenu ? (
        <div className="sheet md:hidden" onClick={(e) => e.target === e.currentTarget && setShowMenu(false)}>
          <div className="sheet-inner">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
              <h2 className="text-[13px] font-semibold">Navigate</h2>
              <button className="tool-grid-btn" onClick={() => setShowMenu(false)} aria-label="Close">
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 p-3">
              {NAV.map((item) => (
                <button
                  key={item.href}
                  className="btn justify-start py-2"
                  onClick={() => {
                    router.push(item.href);
                    setShowMenu(false);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="border-t border-[var(--border)] p-3">
              <Btn className="w-full" onClick={() => setShowSearch(true)}>
                <Icon name="search" size={13} /> Search instrument
              </Btn>
            </div>
            <div className="border-t border-[var(--border)] p-3" data-testid="mobile-theme">
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Colour theme</h3>
              <ThemeSwatchRow />
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] p-3 text-[12px]" data-testid="mobile-account">
              <Icon name="user" size={14} />
              <span className="min-w-0 flex-1 truncate">
                Signed in as <b>{owner ?? "owner"}</b>
              </span>
              <Btn
                onClick={() => {
                  router.push("/settings?tab=security");
                  setShowMenu(false);
                }}
              >
                <Icon name="shield" size={13} /> Devices
              </Btn>
              <Btn onClick={() => void confirmAndSignOut("this")} data-testid="mobile-logout">
                <Icon name="logout" size={13} /> Sign out
              </Btn>
            </div>
          </div>
        </div>
      ) : null}
    </header>
  );
}