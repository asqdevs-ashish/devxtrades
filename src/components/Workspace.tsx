"use client";

import { useEffect, useRef, useState } from "react";
import { useAppStore } from "@/store/useAppStore";
import { useAlertEngine } from "@/hooks/useAlertEngine";
import { AppTopBar } from "./AppTopBar";
import { ChartPanel } from "./chart/ChartPanel";
import { WatchlistPanel } from "./WatchlistPanel";
import { OrderBookPanel } from "./OrderBookPanel";
import { AlertsPanel } from "./panels/AlertsPanel";
import { PaperPanel } from "./panels/PaperPanel";
import { BacktestPanel } from "./panels/BacktestPanel";
import { JournalPanel } from "./panels/JournalPanel";
import { DataPanel } from "./panels/DataPanel";
import { Icon } from "./icons";
import { LoadingScreen } from "./brand";
import type { ChartType } from "@/lib/chart/types";

type BottomTab = "alerts" | "paper" | "backtest" | "journal" | "data";
const BOTTOM_TABS: Array<{ value: BottomTab; label: string }> = [
  { value: "alerts", label: "Alerts" },
  { value: "paper", label: "Paper trading" },
  { value: "backtest", label: "Strategy tester" },
  { value: "journal", label: "Journal" },
  { value: "data", label: "Data & health" },
];

function readLocal(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function Workspace() {
  const slots = useAppStore((s) => s.slots);
  const activeSlot = useAppStore((s) => s.activeSlot);
  const setActiveSlot = useAppStore((s) => s.setActiveSlot);
  const setSlot = useAppStore((s) => s.setSlot);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const alerts = useAppStore((s) => s.alerts);
  const positions = useAppStore((s) => s.paper.positions);

  const [bottomTab, setBottomTab] = useState<BottomTab>("alerts");
  // Bottom panel height/open state: remembered per device; default about a quarter of the window.
  const [bottomOpen, setBottomOpen] = useState(() => readLocal("devxtrades:bottom-open") !== "0");
  const [panelH, setPanelH] = useState(() => {
    const saved = Number(readLocal("devxtrades:bottom-h"));
    if (saved > 80) return saved;
    return typeof window === "undefined" ? 220 : Math.round(Math.min(300, Math.max(150, window.innerHeight * 0.24)));
  });
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem("devxtrades:bottom-h", String(panelH));
      localStorage.setItem("devxtrades:bottom-open", bottomOpen ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [panelH, bottomOpen]);
  const [rightOpen, setRightOpen] = useState(true);
  const [hoveredTime, setHoveredTime] = useState<number | null>(null);
  const [mobilePane, setMobilePane] = useState<null | "watchlist" | "alerts" | "paper" | "data">(null);

  const hydrated = useAppStore((s) => s.hydrated);

  useAlertEngine();

  useEffect(() => {
    document.documentElement.classList.toggle("light", settings.theme === "light");
  }, [settings.theme]);

  // The workspace (watchlists, drawings, layouts) is restored from SQLite before the charts mount, so nothing
  // is drawn against default slots and then overwritten.
  if (!hydrated) return <LoadingScreen label="Loading workspace" />;

  const active = slots[activeSlot] ?? slots[0];
  const count = settings.layout === "single" ? 1 : settings.layout === "two" ? 2 : 4;
  const gridClass =
    count === 1
      ? "grid-cols-1 grid-rows-1"
      : count === 2
        ? "grid-cols-1 grid-rows-2 lg:grid-cols-2 lg:grid-rows-1"
        : "grid-cols-1 grid-rows-4 md:grid-cols-2 md:grid-rows-2";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bg)]">
      <AppTopBar />

      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className={`grid min-h-0 flex-1 divide-y divide-[var(--border)] lg:divide-y-0 ${gridClass}`}>
            {Array.from({ length: count }).map((_, i) => (
              <div
                key={i}
                className={`flex min-h-0 min-w-0 flex-col border-[var(--border)] lg:border-r ${activeSlot === i ? "" : "lg:border-l-0"} ${
                  i > 0 ? "border-t lg:border-t-0" : ""
                } ${i % 2 === 1 && count === 4 ? "lg:border-r-0" : ""}`}
                onFocus={() => setActiveSlot(i)}
                onMouseDown={() => setActiveSlot(i)}
              >
                <ChartPanel
                  slotIndex={i}
                  compact={count > 1}
                  onHoverTime={settings.syncCrosshair ? setHoveredTime : undefined}
                  syncedTime={settings.syncCrosshair ? hoveredTime : null}
                />
              </div>
            ))}
          </div>

          {/* Bottom panel (desktop) */}
          <div className="hidden shrink-0 border-t border-[var(--border)] bg-[var(--panel)] md:block">
            {bottomOpen ? (
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize bottom panel"
                title="Drag to resize"
                className="h-1.5 cursor-row-resize hover:bg-[var(--accent)]/40"
                onPointerDown={(e) => {
                  (e.target as HTMLElement).setPointerCapture(e.pointerId);
                  dragRef.current = { startY: e.clientY, startH: panelH };
                }}
                onPointerMove={(e) => {
                  if (!dragRef.current) return;
                  const next = dragRef.current.startH + (dragRef.current.startY - e.clientY);
                  setPanelH(Math.round(Math.min(window.innerHeight * 0.7, Math.max(110, next))));
                }}
                onPointerUp={() => {
                  dragRef.current = null;
                }}
              />
            ) : null}
            <div className="flex items-center gap-1 border-b border-[var(--border)] px-1">
              {BOTTOM_TABS.map((t) => (
                <button
                  key={t.value}
                  className={`tab ${bottomTab === t.value && bottomOpen ? "tab-active" : ""}`}
                  onClick={() => {
                    setBottomTab(t.value);
                    setBottomOpen(true);
                  }}
                >
                  {t.label}
                  {t.value === "alerts" && alerts.length ? (
                    <span className="ml-1 rounded bg-[var(--chip)] px-1 text-[10px]">{alerts.length}</span>
                  ) : null}
                  {t.value === "paper" && positions.length ? (
                    <span className="ml-1 rounded bg-[var(--chip)] px-1 text-[10px]">{positions.length}</span>
                  ) : null}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1 px-1">
                <button className="tool-grid-btn" onClick={() => setRightOpen((v) => !v)} title="Toggle watchlist">
                  <Icon name="grid" size={14} />
                </button>
                <button
                  className="tool-grid-btn"
                  onClick={() => setBottomOpen((v) => !v)}
                  title={bottomOpen ? "Collapse panel" : "Expand panel"}
                >
                  <Icon name="chevronDown" size={14} style={{ transform: bottomOpen ? "" : "rotate(180deg)" }} />
                </button>
              </div>
            </div>
            {bottomOpen ? (
              <div className="overflow-auto p-2" style={{ height: panelH }}>
                {bottomTab === "alerts" ? (
                  <AlertsPanel defaultInstrumentId={active.instrumentId} defaultTimeframe={active.timeframe} />
                ) : bottomTab === "paper" ? (
                  <PaperPanel instrumentId={active.instrumentId} />
                ) : bottomTab === "backtest" ? (
                  <BacktestPanel
                    instrumentId={active.instrumentId}
                    timeframe={active.timeframe}
                    chartType={settings.chartType as ChartType}
                  />
                ) : bottomTab === "journal" ? (
                  <JournalPanel instrumentId={active.instrumentId} />
                ) : (
                  <DataPanel instrumentId={active.instrumentId} timeframe={active.timeframe} />
                )}
              </div>
            ) : null}
          </div>

          {/* Mobile bottom nav */}
          <nav className="flex shrink-0 items-center justify-around border-t border-[var(--border)] bg-[var(--bg-elev)] py-1 md:hidden">
            {[
              { key: "watchlist", label: "Watchlist", icon: "grid" },
              { key: "alerts", label: "Alerts", icon: "bell" },
              { key: "paper", label: "Paper", icon: "wallet" },
              { key: "data", label: "Data", icon: "gauge" },
            ].map((item) => (
              <button
                key={item.key}
                className="flex flex-1 flex-col items-center gap-0.5 py-1 text-[9px] text-[var(--text-muted)]"
                onClick={() => setMobilePane(item.key as typeof mobilePane)}
              >
                <Icon name={item.icon} size={16} />
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        {/* Right sidebar */}
        {rightOpen ? (
          <aside className="hidden w-[264px] shrink-0 flex-col overflow-hidden border-l border-[var(--border)] bg-[var(--panel)] lg:flex">
            <div className="flex min-h-0 flex-1 flex-col">
              <WatchlistPanel
                activeInstrumentId={active.instrumentId}
                onSelect={(inst) => setSlot(activeSlot, { instrumentId: inst.id })}
              />
            </div>
            <div className="shrink-0 border-t border-[var(--border)]">
              <OrderBookPanel instrumentId={active.instrumentId} />
            </div>
            <div className="shrink-0 border-t border-[var(--border)] px-2 py-1.5">
              <button className="btn w-full justify-between" onClick={() => updateSettings({ layout: settings.layout === "single" ? "two" : settings.layout === "two" ? "four" : "single" })}>
                <span>
                  Layout: {settings.layout === "single" ? "1 chart" : settings.layout === "two" ? "2 charts" : "4 charts"}
                </span>
                <Icon name="grid" size={13} />
              </button>
              <div className="mt-1 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={settings.syncCrosshair}
                    onChange={(e) => updateSettings({ syncCrosshair: e.target.checked })}
                  />
                  Sync crosshair
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={settings.syncInterval}
                    onChange={(e) => updateSettings({ syncInterval: e.target.checked })}
                  />
                  Sync interval
                </label>
              </div>
            </div>
          </aside>
        ) : null}
      </div>

      {/* Mobile sheets */}
      {mobilePane ? (
        <div className="sheet md:hidden" onClick={(e) => e.target === e.currentTarget && setMobilePane(null)}>
          <div className="sheet-inner" style={{ maxHeight: "88vh" }}>
            <div className="sticky top-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--panel)] px-4 py-2">
              <h2 className="text-[13px] font-semibold">
                {mobilePane === "watchlist"
                  ? "Watchlist"
                  : mobilePane === "alerts"
                    ? "Alerts"
                    : mobilePane === "paper"
                      ? "Paper trading"
                      : "Data & health"}
              </h2>
              <button className="tool-grid-btn" onClick={() => setMobilePane(null)} aria-label="Close">
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="max-h-[calc(88vh-44px)] overflow-auto p-2">
              {mobilePane === "watchlist" ? (
                <WatchlistPanel
                  compact
                  activeInstrumentId={active.instrumentId}
                  onSelect={(inst) => {
                    setSlot(activeSlot, { instrumentId: inst.id });
                    setMobilePane(null);
                  }}
                />
              ) : mobilePane === "alerts" ? (
                <AlertsPanel defaultInstrumentId={active.instrumentId} defaultTimeframe={active.timeframe} />
              ) : mobilePane === "paper" ? (
                <PaperPanel instrumentId={active.instrumentId} />
              ) : (
                <DataPanel instrumentId={active.instrumentId} timeframe={active.timeframe} />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}