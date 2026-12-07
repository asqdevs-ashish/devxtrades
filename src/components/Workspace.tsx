"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { DEFAULT_WORKSPACE, useAppStore, type BottomTab, type WorkspaceLayout } from "@/store/useAppStore";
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
import { Splitter } from "./Splitter";
import type { ChartType } from "@/lib/chart/types";

const BOTTOM_TABS: Array<{ value: BottomTab; label: string }> = [
  { value: "alerts", label: "Alerts" },
  { value: "paper", label: "Paper trading" },
  { value: "backtest", label: "Strategy tester" },
  { value: "journal", label: "Journal" },
  { value: "data", label: "Data & health" },
];

/** Size limits (px). Charts always keep at least MIN_CHART_* so a splitter can never squash them to nothing. */
const RIGHT_MIN = 220;
const RIGHT_MAX = 560;
const BOTTOM_MIN = 110;
const ORDERBOOK_MIN = 90;
const WATCHLIST_MIN = 140;
const MIN_CHART_W = 300;
const MIN_CHART_H = 160;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

function subscribeResize(cb: () => void) {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
}
/** Window size that re-renders on resize (limits like "70% of the window" must follow the window). */
function useWindowSize(): { vw: number; vh: number } {
  const vw = useSyncExternalStore(subscribeResize, () => window.innerWidth, () => 1600);
  const vh = useSyncExternalStore(subscribeResize, () => window.innerHeight, () => 900);
  return { vw, vh };
}

function defaultBottomHeight(tab: BottomTab): number {
  const vh = typeof window === "undefined" ? 900 : window.innerHeight;
  const base = Math.round(Math.min(300, Math.max(150, vh * 0.24)));
  return tab === "backtest" ? Math.round(Math.min(420, Math.max(base, vh * 0.34))) : base;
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
  const workspace = useAppStore((s) => s.workspace) ?? DEFAULT_WORKSPACE;
  const updateWorkspace = useAppStore((s) => s.updateWorkspace);

  /** Sizes while a splitter is being dragged. Only the released size is written to the store (and to SQLite). */
  const [live, setLive] = useState<Partial<WorkspaceLayout> | null>(null);
  const [hoveredTime, setHoveredTime] = useState<number | null>(null);
  const [mobilePane, setMobilePane] = useState<null | "watchlist" | "alerts" | "paper" | "data">(null);
  /** Tablet (md–lg): the right panel opens as an overlay drawer instead of taking width from the chart. */
  const [drawerOpen, setDrawerOpen] = useState(false);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const isLg = useMediaQuery("(min-width: 1024px)");
  const isMd = useMediaQuery("(min-width: 768px)");
  /**
   * Phone in landscape (wide but short, e.g. 844×390): the docked bottom panel would leave the chart almost no height.
   * There the panel opens as an overlay above its tab bar, closed by default. This state is per session only, so the
   * saved desktop layout (bottomOpen, heights) is never changed by turning a phone sideways.
   */
  const isShort = useMediaQuery("(min-width: 768px) and (max-height: 520px)");
  const [shortPanelOpen, setShortPanelOpen] = useState(false);
  const { vw, vh } = useWindowSize();

  const hydrated = useAppStore((s) => s.hydrated);

  useAlertEngine();

  // The workspace (watchlists, drawings, layouts) is restored from SQLite before the charts mount, so nothing
  // is drawn against default slots and then overwritten.
  if (!hydrated) return <LoadingScreen label="Loading workspace" />;

  const ws: WorkspaceLayout = { ...DEFAULT_WORKSPACE, ...workspace, ...(live ?? {}) };
  const bottomTab = ws.bottomTab;
  const active = slots[activeSlot] ?? slots[0];
  const count = settings.layout === "single" ? 1 : settings.layout === "two" ? 2 : 4;
  const rightMax = Math.max(RIGHT_MIN, Math.min(RIGHT_MAX, vw - 520));
  const rightWidth = clamp(ws.rightWidth, RIGHT_MIN, rightMax);
  const bottomMax = Math.max(BOTTOM_MIN, Math.round(vh * 0.7));
  const bottomHeight = clamp(ws.bottomHeights[bottomTab] ?? defaultBottomHeight(bottomTab), BOTTOM_MIN, bottomMax);
  const rightInFlow = isLg && ws.rightOpen;
  const rightAsDrawer = !isLg && isMd && drawerOpen;
  const panelOpen = isShort ? shortPanelOpen : ws.bottomOpen;

  const toggleRight = () => {
    if (isLg) updateWorkspace({ rightOpen: !ws.rightOpen });
    else setDrawerOpen((v) => !v);
  };

  // Splitter helpers: `base` is the committed value; the drag delta is applied on top of it.
  const splitFraction = (axis: "x" | "y", delta: number) => {
    const el = gridRef.current;
    const size = el ? (axis === "x" ? el.clientWidth : el.clientHeight) : 1;
    const minPx = axis === "x" ? MIN_CHART_W : MIN_CHART_H;
    const lo = Math.min(0.5, minPx / Math.max(1, size));
    const base = axis === "x" ? workspace.chartSplitX ?? 0.5 : workspace.chartSplitY ?? 0.5;
    return clamp(base + delta / Math.max(1, size), lo, 1 - lo);
  };
  const rightFor = (delta: number) => clamp((workspace.rightWidth ?? DEFAULT_WORKSPACE.rightWidth) - delta, RIGHT_MIN, rightMax);
  const bottomFor = (delta: number) =>
    clamp((workspace.bottomHeights?.[bottomTab] ?? defaultBottomHeight(bottomTab)) - delta, BOTTOM_MIN, bottomMax);
  const orderBookFor = (delta: number) => {
    const total = asideRef.current?.clientHeight ?? 800;
    return clamp((workspace.orderBookHeight ?? DEFAULT_WORKSPACE.orderBookHeight) - delta, ORDERBOOK_MIN, Math.max(ORDERBOOK_MIN, total - WATCHLIST_MIN - 80));
  };

  const chart = (i: number) => (
    <div
      key={i}
      className={`chart-slot flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${count > 1 && activeSlot === i ? "chart-slot-active" : ""}`}
      data-testid={`chart-slot-${i}`}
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
  );

  const colSplitter = (
    <Splitter
      orientation="vertical"
      label="Resize chart columns"
      testId="split-charts-x"
      value={ws.chartSplitX * 100}
      min={0}
      max={100}
      onDrag={(d) => setLive({ chartSplitX: splitFraction("x", d) })}
      onDragEnd={(d) => {
        updateWorkspace({ chartSplitX: splitFraction("x", d) });
        setLive(null);
      }}
      onReset={() => updateWorkspace({ chartSplitX: 0.5 })}
    />
  );
  const rowSplitter = (
    <Splitter
      orientation="horizontal"
      label="Resize chart rows"
      testId="split-charts-y"
      value={ws.chartSplitY * 100}
      min={0}
      max={100}
      onDrag={(d) => setLive({ chartSplitY: splitFraction("y", d) })}
      onDragEnd={(d) => {
        updateWorkspace({ chartSplitY: splitFraction("y", d) });
        setLive(null);
      }}
      onReset={() => updateWorkspace({ chartSplitY: 0.5 })}
    />
  );

  // 2 charts: side by side from lg, stacked below. 4 charts: 2×2 from md, stacked on phones. Both splits are draggable.
  let charts: React.ReactNode;
  if (count === 1) {
    charts = chart(0);
  } else if (count === 2) {
    const horizontal = isLg;
    const frac = horizontal ? ws.chartSplitX : ws.chartSplitY;
    charts = (
      <div className={`flex min-h-0 min-w-0 flex-1 ${horizontal ? "flex-row" : "flex-col"}`}>
        <div className="flex min-h-0 min-w-0" style={{ flex: `0 0 calc(${(frac * 100).toFixed(3)}% - 3px)` }}>
          {chart(0)}
        </div>
        {horizontal ? colSplitter : rowSplitter}
        <div className="flex min-h-0 min-w-0 flex-1">{chart(1)}</div>
      </div>
    );
  } else if (!isMd) {
    charts = <div className="flex min-h-0 flex-1 flex-col divide-y divide-[var(--border)]">{[0, 1, 2, 3].map((i) => chart(i))}</div>;
  } else {
    const row = (a: number, b: number) => (
      <>
        <div className="flex min-h-0 min-w-0" style={{ flex: `0 0 calc(${(ws.chartSplitX * 100).toFixed(3)}% - 3px)` }}>
          {chart(a)}
        </div>
        {colSplitter}
        <div className="flex min-h-0 min-w-0 flex-1">{chart(b)}</div>
      </>
    );
    charts = (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 min-w-0 flex-row" style={{ flex: `0 0 calc(${(ws.chartSplitY * 100).toFixed(3)}% - 3px)` }}>
          {row(0, 1)}
        </div>
        {rowSplitter}
        <div className="flex min-h-0 min-w-0 flex-1 flex-row">{row(2, 3)}</div>
      </div>
    );
  }

  const rightPanel = (
    <aside
      ref={asideRef}
      className={`flex shrink-0 flex-col overflow-hidden border-l border-[var(--border)] bg-[var(--panel)] ${
        rightAsDrawer ? "absolute inset-y-0 right-0 z-40 shadow-2xl" : ""
      }`}
      style={{ width: rightAsDrawer ? Math.min(rightWidth, Math.round(vw * 0.8)) : rightWidth }}
      data-testid="right-panel"
      aria-label="Watchlist and order book"
    >
      <div className="flex items-center justify-between border-b border-[var(--border)] px-2 py-1">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Market</span>
        <button className="tool-grid-btn" onClick={toggleRight} title="Collapse right panel" aria-label="Collapse right panel">
          <Icon name="panelRight" size={14} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <WatchlistPanel
          activeInstrumentId={active.instrumentId}
          onSelect={(inst) => {
            setSlot(activeSlot, { instrumentId: inst.id });
            if (rightAsDrawer) setDrawerOpen(false);
          }}
        />
      </div>
      <Splitter
        orientation="horizontal"
        label="Resize order book"
        testId="split-orderbook"
        value={ws.orderBookHeight}
        onDrag={(d) => setLive({ orderBookHeight: orderBookFor(d) })}
        onDragEnd={(d) => {
          updateWorkspace({ orderBookHeight: orderBookFor(d) });
          setLive(null);
        }}
        onReset={() => updateWorkspace({ orderBookHeight: DEFAULT_WORKSPACE.orderBookHeight })}
      />
      <div className="shrink-0 overflow-auto" style={{ height: clamp(ws.orderBookHeight, ORDERBOOK_MIN, 2000) }} data-testid="orderbook-block">
        <OrderBookPanel instrumentId={active.instrumentId} />
      </div>
      <div className="shrink-0 border-t border-[var(--border)] px-2 py-1.5">
        <button
          className="btn w-full justify-between"
          onClick={() => updateSettings({ layout: settings.layout === "single" ? "two" : settings.layout === "two" ? "four" : "single" })}
        >
          <span>Layout: {settings.layout === "single" ? "1 chart" : settings.layout === "two" ? "2 charts" : "4 charts"}</span>
          <Icon name="grid" size={13} />
        </button>
        <div className="mt-1 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={settings.syncCrosshair} onChange={(e) => updateSettings({ syncCrosshair: e.target.checked })} />
            Sync crosshair
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={settings.syncInterval} onChange={(e) => updateSettings({ syncInterval: e.target.checked })} />
            Sync interval
          </label>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bg)]">
      <AppTopBar />

      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div ref={gridRef} className="flex min-h-0 min-w-0 flex-1" data-testid="chart-grid" data-layout={settings.layout}>
            {charts}
          </div>

          {/* Bottom panel (tablet + desktop) */}
          <div
            className="relative hidden shrink-0 flex-col border-t border-[var(--border)] bg-[var(--panel)] md:flex"
            data-testid="bottom-panel"
            data-overlay={isShort ? "true" : undefined}
          >
            {panelOpen && !isShort ? (
              <Splitter
                orientation="horizontal"
                label="Resize bottom panel"
                testId="split-bottom"
                value={bottomHeight}
                min={BOTTOM_MIN}
                max={bottomMax}
                onDrag={(d) => setLive({ bottomHeights: { ...workspace.bottomHeights, [bottomTab]: bottomFor(d) } })}
                onDragEnd={(d) => {
                  updateWorkspace({ bottomHeights: { ...workspace.bottomHeights, [bottomTab]: bottomFor(d) } });
                  setLive(null);
                }}
                onReset={() => {
                  const next = { ...workspace.bottomHeights };
                  delete next[bottomTab];
                  updateWorkspace({ bottomHeights: next });
                }}
              />
            ) : null}
            <div className="flex items-center gap-1 border-b border-[var(--border)] px-1">
              {BOTTOM_TABS.map((t) => (
                <button
                  key={t.value}
                  className={`tab ${bottomTab === t.value && panelOpen ? "tab-active" : ""}`}
                  onClick={() => {
                    if (!isShort) return updateWorkspace({ bottomTab: t.value, bottomOpen: true });
                    if (bottomTab !== t.value) updateWorkspace({ bottomTab: t.value });
                    setShortPanelOpen(bottomTab !== t.value || !shortPanelOpen);
                  }}
                >
                  {t.label}
                  {t.value === "alerts" && alerts.length ? <span className="ml-1 rounded bg-[var(--chip)] px-1 text-[10px]">{alerts.length}</span> : null}
                  {t.value === "paper" && positions.length ? (
                    <span className="ml-1 rounded bg-[var(--chip)] px-1 text-[10px]">{positions.length}</span>
                  ) : null}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1 px-1">
                <button
                  className={`tool-grid-btn ${rightInFlow || rightAsDrawer ? "active" : ""}`}
                  onClick={toggleRight}
                  title="Toggle watchlist"
                  aria-label="Toggle watchlist panel"
                  aria-pressed={rightInFlow || rightAsDrawer}
                >
                  <Icon name="panelRight" size={14} />
                </button>
                <button
                  className="tool-grid-btn"
                  onClick={() => (isShort ? setShortPanelOpen((v) => !v) : updateWorkspace({ bottomOpen: !ws.bottomOpen }))}
                  title={panelOpen ? "Collapse panel" : "Expand panel"}
                  aria-label={panelOpen ? "Collapse bottom panel" : "Expand bottom panel"}
                >
                  <Icon name="chevronDown" size={14} style={{ transform: panelOpen ? "" : "rotate(180deg)" }} />
                </button>
              </div>
            </div>
            {panelOpen ? (
              <div
                className={`overflow-auto p-2 ${isShort ? "absolute inset-x-0 bottom-full z-30 border-t border-[var(--border)] bg-[var(--panel)] shadow-2xl" : ""}`}
                style={{ height: isShort ? Math.round(vh * 0.62) : bottomHeight }}
                data-testid="bottom-panel-body"
              >
                {bottomTab === "alerts" ? (
                  <AlertsPanel defaultInstrumentId={active.instrumentId} defaultTimeframe={active.timeframe} />
                ) : bottomTab === "paper" ? (
                  <PaperPanel instrumentId={active.instrumentId} />
                ) : bottomTab === "backtest" ? (
                  <BacktestPanel instrumentId={active.instrumentId} timeframe={active.timeframe} chartType={settings.chartType as ChartType} />
                ) : bottomTab === "journal" ? (
                  <JournalPanel instrumentId={active.instrumentId} />
                ) : (
                  <DataPanel instrumentId={active.instrumentId} timeframe={active.timeframe} />
                )}
              </div>
            ) : null}
          </div>

          {/* Mobile bottom nav */}
          <nav className="flex shrink-0 items-center justify-around border-t border-[var(--border)] bg-[var(--bg-elev)] py-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] md:hidden">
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

        {/* Right panel: resizable + collapsible on desktop, overlay drawer on tablets. */}
        {rightInFlow ? (
          <>
            <Splitter
              orientation="vertical"
              label="Resize right panel"
              testId="split-right"
              value={rightWidth}
              min={RIGHT_MIN}
              max={rightMax}
              onDrag={(d) => setLive({ rightWidth: rightFor(d) })}
              onDragEnd={(d) => {
                updateWorkspace({ rightWidth: rightFor(d) });
                setLive(null);
              }}
              onReset={() => updateWorkspace({ rightWidth: DEFAULT_WORKSPACE.rightWidth })}
            />
            {rightPanel}
          </>
        ) : rightAsDrawer ? (
          <>
            <div className="absolute inset-0 z-30 bg-black/30" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
            {rightPanel}
          </>
        ) : isLg ? (
          <button
            className="right-rail"
            onClick={() => updateWorkspace({ rightOpen: true })}
            title="Show watchlist and order book"
            aria-label="Expand right panel"
            data-testid="expand-right-panel"
          >
            <Icon name="panelRight" size={14} />
            <span className="right-rail-label">Watchlist</span>
          </button>
        ) : null}
      </div>

      {/* Mobile sheets */}
      {mobilePane ? (
        <div className="sheet md:hidden" onClick={(e) => e.target === e.currentTarget && setMobilePane(null)}>
          <div className="sheet-inner" style={{ maxHeight: "88vh" }}>
            <div className="sticky top-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--panel)] px-4 py-2">
              <h2 className="text-[13px] font-semibold">
                {mobilePane === "watchlist" ? "Watchlist" : mobilePane === "alerts" ? "Alerts" : mobilePane === "paper" ? "Paper trading" : "Data & health"}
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
