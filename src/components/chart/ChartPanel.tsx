"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChartEngine } from "@/lib/chart/engine";
import type { ChartContextInfo, ChartPoint, ChartViewState, DraftProgress, Drawing } from "@/lib/chart/types";
import { CHART_TYPE_LABELS, type ChartType, type ScaleMode } from "@/lib/chart/types";
import { TIMEFRAMES } from "@/lib/market/timeframes";
import { getInstrument } from "@/lib/market/instruments";
import { buildIndicatorInstances, chartKey, useAppStore } from "@/store/useAppStore";
import { combineConfigs } from "@/lib/chart/emaProfile";
import type { FeedStatus } from "@/lib/market/types";
import { useMarketSeries } from "@/hooks/useMarketSeries";
import { useStatus } from "@/hooks/useStatus";
import { useOnlineStatus } from "@/hooks/useQuotes";
import { useChartTheme } from "@/hooks/useTheme";
import { formatCompact } from "@/lib/market/sessions";
import { Btn, IconBtn, StatusBadge } from "../ui";
import { PROVIDER_LABELS } from "@/lib/providers/catalog";
import { DRAWABLE_TYPES, DRAWING_TOOLS, TOOL_GROUPS, TOOL_MAP, VARIABLE_POINTS } from "@/lib/chart/drawings";
import { downloadCsv } from "@/lib/client/csv";
import { flushStateSyncNow } from "@/lib/client/serverStorage";
import type { Alert } from "@/lib/alerts";
import { toast } from "../toast";
import { Icon } from "../icons";
import { SymbolSearch } from "../SymbolSearch";
import { DrawingToolbar } from "./DrawingToolbar";
import { IndicatorManager } from "./IndicatorManager";
import { ChartContextMenu, type MenuEntry } from "./ChartContextMenu";
import { ChartPreferences } from "./ChartPreferences";

const QUICK_TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1D", "1W"];
const NO_DRAWINGS: Drawing[] = [];

/** Short feed label for the Go to real-time button (never claims LIVE for a feed that is not live). */
const FEED_LABEL: Partial<Record<FeedStatus, string>> = {
  delayed: "DELAYED",
  historical: "HISTORICAL",
  rate_limited: "RATE LIMITED",
  stale: "STALE",
  closed: "MARKET CLOSED",
  connecting: "CONNECTING",
  disconnected: "DISCONNECTED",
  error: "ERROR",
  not_configured: "NOT CONFIGURED",
  unavailable: "UNAVAILABLE",
  demo: "DEMO",
};

const DRAWING_TYPES = DRAWABLE_TYPES;

/** Event every chart listens to before the app reloads: flush zoom/scroll so nothing is lost. */
export const FLUSH_EVENT = "devx:flush";

/** Saves every chart's view and the workspace to SQLite, then reloads the page (latest served build). */
export async function reloadApplication(): Promise<void> {
  toast("Saving workspace…", "Symbol, timeframe, zoom, drawings, indicators, panels and theme are kept.", "info");
  window.dispatchEvent(new Event(FLUSH_EVENT));
  // Give the store one tick to serialize the flushed views.
  await new Promise((r) => setTimeout(r, 30));
  await flushStateSyncNow().catch(() => false);
  window.location.reload();
}

/** Wall-clock time for event handlers (kept outside the component so render stays pure). */
function nowMs(): number {
  return Date.now();
}

function draftHint(p: DraftProgress): string {
  const def = TOOL_MAP.get(p.tool as never);
  const label = def?.label ?? p.tool;
  if (p.needed === 0) return `${label}: press and drag to draw`;
  if (p.needed === VARIABLE_POINTS) {
    return p.placed === 0
      ? `${label}: click to add points`
      : `${label}: ${p.placed} point${p.placed === 1 ? "" : "s"} · double-click or Enter to finish`;
  }
  const step = Math.min(p.placed + 1, p.needed);
  const named: Partial<Record<string, string[]>> = {
    longPosition: ["entry", "stop loss", "take profit"],
    shortPosition: ["entry", "stop loss", "take profit"],
    fibExtension: ["swing A", "swing B", "retracement C"],
    pitchfork: ["handle", "first reaction", "second reaction"],
    channel: ["line start", "line end", "channel width"],
  };
  const name = named[p.tool]?.[step - 1];
  return `${label}: click point ${step} of ${p.needed}${name ? ` (${name})` : ""}${p.placed === 0 && p.needed === 2 ? " · or press and drag" : ""}`;
}

export function ChartPanel({
  slotIndex,
  compact = false,
  onHoverTime,
  syncedTime,
}: {
  slotIndex: number;
  compact?: boolean;
  onHoverTime?: (t: number | null) => void;
  syncedTime?: number | null;
}) {
  const slots = useAppStore((s) => s.slots);
  const setSlot = useAppStore((s) => s.setSlot);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setDrawings = useAppStore((s) => s.setDrawings);
  const addIndicator = useAppStore((s) => s.addIndicator);
  const addEma = useAppStore((s) => s.addEma);
  const updateIndicator = useAppStore((s) => s.updateIndicator);
  const removeIndicator = useAppStore((s) => s.removeIndicator);
  const toggleIndicator = useAppStore((s) => s.toggleIndicator);
  const clearIndicators = useAppStore((s) => s.clearIndicators);
  const toggleFavourite = useAppStore((s) => s.toggleFavourite);
  const undoDrawings = useAppStore((s) => s.undoDrawings);
  const redoDrawings = useAppStore((s) => s.redoDrawings);
  const setPreferredProvider = useAppStore((s) => s.setPreferredProvider);
  const setChartView = useAppStore((s) => s.setChartView);
  const upsertAlert = useAppStore((s) => s.upsertAlert);
  const favourites = useAppStore((s) => s.favouriteInstruments);
  // Canvas colours of the active colour theme (preview included). Changing it repaints only: zoom, history,
  // drawings, EMAs and indicators are untouched.
  const chartTheme = useChartTheme();
  const chartThemeRef = useRef(chartTheme);
  useEffect(() => {
    chartThemeRef.current = chartTheme;
  }, [chartTheme]);

  const activeSlotIndex = useAppStore((s) => s.activeSlot);
  const isActive = activeSlotIndex === slotIndex;
  const slot = slots[slotIndex] ?? slots[0];
  const instrument = getInstrument(slot.instrumentId);
  const key = chartKey(slot.instrumentId, slot.timeframe);
  // Only this chart's slices (and the global EMA profile) re-render this panel.
  const drawingsForKey = useAppStore((s) => s.drawings[key]);
  const chartIndicators = useAppStore((s) => s.indicators[key]);
  const emaProfile = useAppStore((s) => s.emaProfile);
  const history = useAppStore((s) => s.drawingHistory[key]);
  const preferredProvider = settings.preferredProviders?.[slot.instrumentId] ?? null;
  const { candles, dataKey, series, quote, loading, refreshing, loadingHistory, error, stream, status, statusNote, live, refresh, loadOlder } = useMarketSeries(
    slot.instrumentId,
    slot.timeframe,
    settings.dataMode,
    preferredProvider,
  );
  const { status: serverStatus, refresh: refreshStatus } = useStatus(120_000);
  const online = useOnlineStatus();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ChartEngine | null>(null);
  /** Chart key of the data the engine is currently showing (views are saved under this key). */
  const engineKeyRef = useRef<string | null>(null);
  /** Set by Refresh chart: the next data update moves the chart to the newest candle again (fresh bars included). */
  const goLiveRef = useRef(false);
  const [tool, setTool] = useState("cursor");
  const [draft, setDraft] = useState<DraftProgress | null>(null);
  const [atRealtime, setAtRealtime] = useState(true);
  /** Open context menu; its entries are built when it opens (in the event), never during render. */
  const [menu, setMenu] = useState<{ info: ChartContextInfo; entries: MenuEntry[] } | null>(null);
  const [locked, setLocked] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusTextFor, setFocusTextFor] = useState<string | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [showIndicators, setShowIndicators] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMobileTools, setShowMobileTools] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  /** Bar replay: when set, only bars [0, replayIndex) are shown and indicators are computed on them (no look-ahead). */
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(500);

  /** Global EMAs (same settings on every chart) + this chart's own indicators. Values are computed per chart below. */
  const configs = useMemo(() => combineConfigs(emaProfile, chartIndicators ?? []), [emaProfile, chartIndicators]);
  const drawingList = drawingsForKey ?? NO_DRAWINGS;
  const viewCandles = useMemo(
    () => (replayIndex !== null ? candles.slice(0, Math.max(2, Math.min(replayIndex, candles.length))) : candles),
    [candles, replayIndex],
  );
  const instances = useMemo(() => buildIndicatorInstances(viewCandles, configs), [viewCandles, configs]);
  const selected = useMemo(() => drawingList.find((d) => d.id === selectedId) ?? null, [drawingList, selectedId]);

  /** Commit a drawing list as one undo step (immediately persisted: localStorage now, SQLite debounced). */
  const commitDrawings = useCallback(
    (next: Drawing[], coalesce?: string) => {
      setDrawings(key, next, coalesce ? { coalesce } : undefined);
    },
    [key, setDrawings],
  );

  const handlers = useRef<{
    onDrawingsChange: (next: Drawing[], commit: boolean) => void;
    onSelectionChange: (id: string | null) => void;
    onHover: (info: { candle: { t: number } } | null) => void;
    onViewStateChange: (view: ChartViewState) => void;
    onPaneWeightsChange: (w: Record<string, number>) => void;
    onNeedHistory: (oldest: number) => void;
    onContextMenu: (info: ChartContextInfo) => void;
  }>({
    onContextMenu: () => undefined,
    onDrawingsChange: () => undefined,
    onSelectionChange: () => undefined,
    onHover: () => undefined,
    onViewStateChange: () => undefined,
    onPaneWeightsChange: () => undefined,
    onNeedHistory: () => undefined,
  });

  useEffect(() => {
    handlers.current.onDrawingsChange = (next, commit) => {
      // Intermediate drag frames stay inside the engine; only the finished action becomes state + one undo step.
      if (commit) commitDrawings(next);
    };
    handlers.current.onSelectionChange = setSelectedId;
    handlers.current.onHover = (info) => onHoverTime?.(info ? info.candle.t : null);
    handlers.current.onViewStateChange = (view) => {
      if (engineKeyRef.current) setChartView(engineKeyRef.current, view);
    };
    handlers.current.onPaneWeightsChange = (w) => updateSettings({ paneWeights: w });
    handlers.current.onNeedHistory = (oldest) => {
      if (replayIndex === null) loadOlder(oldest);
    };
  }, [commitDrawings, onHoverTime, setChartView, updateSettings, loadOlder, replayIndex]);

  // Create the engine once per canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const st = useAppStore.getState().settings;
    const engine = new ChartEngine(
      canvas,
      {
        chartType: st.chartType,
        scaleMode: st.scaleMode,
        showGrid: st.showGrid,
        showVolume: st.showVolume,
        showSessions: st.showSessions,
        showVolumeProfile: st.showVolumeProfile,
        theme: chartThemeRef.current,
        precision: instrument?.pricePrecision ?? 2,
        drawingMode: st.drawingMode ?? "return",
        paneWeights: st.paneWeights ?? {},
        risk: {
          accountBalance: st.accountBalance,
          riskPercent: st.riskPercent,
          accountCurrency: "USD",
        },
      },
      {
        symbol: instrument?.symbol ?? "",
        timeframe: slot.timeframe,
        precision: instrument?.pricePrecision ?? 2,
        instrumentId: slot.instrumentId,
      },
      {
        onHover: (info) => handlers.current.onHover(info ? { candle: info.candle } : null),
        onDrawingsChange: (next, commit) => handlers.current.onDrawingsChange(next, commit),
        onSelectionChange: (id) => handlers.current.onSelectionChange(id),
        onToolChange: (t) => setTool(t),
        onDraftChange: (p) => setDraft(p),
        onRealtimeChange: (v) => setAtRealtime(v),
        onViewStateChange: (v) => handlers.current.onViewStateChange(v),
        onPaneWeightsChange: (w) => handlers.current.onPaneWeightsChange(w),
        onContextMenu: (info) => handlers.current.onContextMenu(info),
        onRequestText: (d) => setFocusTextFor(d.id),
        onNeedHistory: (t) => handlers.current.onNeedHistory(t),
      },
    );
    engineRef.current = engine;
    const charts = ((window as unknown as { __devx?: Record<string, unknown> }).__devx ??= {}) as { charts?: Record<number, ChartEngine> };
    charts.charts = { ...(charts.charts ?? {}), [slotIndex]: engine };
    return () => {
      engine.destroy();
      engineRef.current = null;
      if (charts.charts) delete charts.charts[slotIndex];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Flush the debounced view state before reloads / tab close / Reload Application.
  useEffect(() => {
    const flush = () => engineRef.current?.flushViewState();
    const onVisibility = () => document.visibilityState === "hidden" && flush();
    window.addEventListener(FLUSH_EVENT, flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener(FLUSH_EVENT, flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setOptions({
      chartType: settings.chartType as ChartType,
      scaleMode: settings.scaleMode as ScaleMode,
      showGrid: settings.showGrid,
      showVolume: settings.showVolume,
      showSessions: settings.showSessions,
      showVolumeProfile: settings.showVolumeProfile,
      drawingsVisible: !hidden,
      drawingsLocked: locked,
      theme: chartTheme,
      precision: instrument?.pricePrecision ?? 2,
      magnet: settings.magnet,
      drawingMode: settings.drawingMode ?? "return",
      paneWeights: settings.paneWeights ?? {},
      risk: {
        accountBalance: settings.accountBalance,
        riskPercent: settings.riskPercent,
        accountCurrency: "USD",
        contractSize: instrument?.contractSize,
        pipSize: instrument?.pipSize,
        quoteCurrency: instrument?.quote,
      },
    });
  }, [settings, hidden, locked, instrument, chartTheme]);

  // Data → engine. A symbol/timeframe switch first saves the old chart's view, clears the canvas, and restores the
  // saved view of the new chart when its candles arrive. Ticks on the same chart never reset the view.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const meta = {
      symbol: instrument?.symbol,
      timeframe: slot.timeframe,
      precision: instrument?.pricePrecision ?? 2,
      instrumentId: slot.instrumentId,
      provider: series?.provider,
      exchange: series?.exchange,
      status: series?.status,
      live: series?.live,
      exchangeTs: series?.exchangeTs,
      receivedAt: series?.receivedAt,
    };
    if (engineKeyRef.current !== key) {
      engine.flushViewState();
      engineKeyRef.current = key;
      engine.setPendingView(useAppStore.getState().chartViews[key] ?? null);
      engine.setData([], meta);
    }
    if (!dataKey || !viewCandles.length) return;
    engine.setData(viewCandles, meta);
    if (goLiveRef.current) {
      goLiveRef.current = false;
      engine.scrollToRealtime();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewCandles, dataKey, key, instrument?.symbol]);

  // Replay playback timer.
  useEffect(() => {
    if (replayIndex === null || !replayPlaying) return;
    const t = setInterval(() => {
      setReplayIndex((i) => {
        if (i === null) return i;
        if (i >= candles.length) {
          setReplayPlaying(false);
          return candles.length;
        }
        return i + 1;
      });
    }, replaySpeed);
    return () => clearInterval(t);
  }, [replayIndex, replayPlaying, replaySpeed, candles.length]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const exportCsv = () => {
    const visible = instances.filter((i) => i.visible);
    const header = ["time_utc", "open", "high", "low", "close", "volume", ...visible.flatMap((i) => i.plots.map((p) => `${i.label} ${p.key}`))];
    const rows = viewCandles.map((c, idx) => [
      new Date(c.t).toISOString(),
      c.o,
      c.h,
      c.l,
      c.c,
      c.v,
      ...visible.flatMap((i) => i.plots.map((p) => p.values[idx] ?? null)),
    ]);
    downloadCsv(`${instrument?.symbol.replace(/[^A-Za-z0-9]/g, "") ?? "chart"}-${slot.timeframe}-${series?.provider ?? "data"}.csv`, [header, ...rows]);
  };

  useEffect(() => {
    engineRef.current?.setIndicators(instances);
  }, [instances]);

  useEffect(() => {
    engineRef.current?.setDrawings(drawingList);
  }, [drawingList]);

  useEffect(() => {
    engineRef.current?.setTool(tool);
  }, [tool]);

  useEffect(() => {
    engineRef.current?.setSyncedTime(syncedTime ?? null);
  }, [syncedTime]);

  const undo = useCallback(() => undoDrawings(key), [undoDrawings, key]);
  const redo = useCallback(() => redoDrawings(key), [redoDrawings, key]);

  const canUndo = Boolean(history?.past.length);
  const canRedo = Boolean(history?.future.length);

  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        engineRef.current?.resetView();
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (k === "y" || (k === "z" && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isActive, undo, redo]);

  const supported = series?.supportedTimeframes?.length ? new Set(series.supportedTimeframes) : null;
  const tfDisabled = (tf: string) => Boolean(supported && !supported.has(tf));
  const alternatives = series?.alternatives ?? [];

  const changePct = useMemo(() => {
    if (quote?.changePct24h !== null && quote?.changePct24h !== undefined) return quote.changePct24h;
    if (candles.length > 1) {
      const first = candles[candles.length - Math.min(candles.length, 96)].c;
      const last = candles[candles.length - 1].c;
      return first > 0 ? ((last - first) / first) * 100 : 0;
    }
    return null;
  }, [quote, candles]);

  const price = quote?.price ?? candles[candles.length - 1]?.c ?? null;
  const precision = instrument?.pricePrecision ?? 2;
  const isFav = favourites.includes(slot.instrumentId);

  /** EMAs are global: adding one here adds it to every chart (a duplicate length + source is refused). */
  const handleAddIndicator = (indicatorId: string) => {
    if (indicatorId === "ema") {
      const used = new Set(emaProfile.emas.filter((e) => e.source === "close").map((e) => e.length));
      let length = 20;
      while (used.has(length) && length < 1000) length++;
      const res = addEma({ length }, key);
      if (res.ok) toast(`EMA ${length} added`, "Global EMA: shown on every chart", "up");
      else toast("EMA not added", res.reason, "info");
      return;
    }
    addIndicator(key, indicatorId);
  };

  const screenshot = () => {
    const data = engineRef.current?.exportImage();
    if (!data) return;
    const a = document.createElement("a");
    a.href = data;
    a.download = `${instrument?.symbol.replace("/", "") ?? "chart"}-${slot.timeframe}.png`;
    a.click();
  };

  const fullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else el.requestFullscreen?.().catch(() => undefined);
  };

  /**
   * Refresh chart = return to live:
   * 1. jump to the newest candle already loaded and resume live follow (instant, also works offline),
   * 2. refetch the latest candles + quote + provider status and reconnect a dropped stream (no duplicate socket),
   * 3. once the fresh candles are applied, the newest one sits at the right edge with the normal right margin.
   * Zoom (bar spacing), timeframe, indicators, EMAs, drawings, theme and panels are untouched. Never "fit all data".
   */
  const refreshChart = useCallback(async () => {
    setReplayIndex(null);
    setReplayPlaying(false);
    engineRef.current?.scrollToRealtime();
    goLiveRef.current = true;
    const res = await refresh();
    refreshStatus();
    engineRef.current?.scrollToRealtime();
    // Fresh candles are applied on the next render; the data effect consumes the flag. Never keep it armed for long,
    // so a later tick can not pull the user back to live after they panned away again.
    setTimeout(() => {
      goLiveRef.current = false;
    }, 2500);
    if (res.ok) {
      const liveNow = res.status === "live";
      toast(
        liveNow ? "Chart refreshed · live" : "Chart refreshed",
        liveNow
          ? `Jumped to the newest candle and following live (${res.bars} bars from ${res.provider ?? "provider"}). Zoom, indicators and drawings kept.`
          : `Showing the latest available candle (feed: ${FEED_LABEL[res.status ?? "connecting"] ?? res.status}). Zoom, indicators and drawings kept.`,
        liveNow ? "up" : "info",
      );
    } else {
      toast("Refresh failed", `${res.error ?? "Provider did not answer"}. Showing the latest cached candle; your chart settings are unchanged.`, "down");
    }
  }, [refresh, refreshStatus]);

  const goToRealtime = () => engineRef.current?.scrollToRealtime();

  const lastPrice = candles[candles.length - 1]?.c ?? null;
  const addPriceAlert = (level: number) => {
    if (!instrument) return;
    const above = lastPrice === null || level >= lastPrice;
    const createdAt = nowMs();
    const alert: Alert = {
      id: `al_${createdAt}`,
      name: `${instrument.symbol} crosses ${above ? "above" : "below"} ${level.toFixed(precision)}`,
      instrumentId: slot.instrumentId,
      symbol: instrument.symbol,
      timeframe: slot.timeframe,
      root: {
        id: "alert-root",
        logic: "AND",
        items: [{ id: "r1", left: { kind: "price", field: "close" }, op: above ? "crosses_above" : "crosses_below", right: { kind: "constant", value: Number(level.toFixed(precision)) } }],
      },
      channels: ["in_app", ...(settings.notificationsEnabled ? (["browser"] as const) : [])],
      enabled: true,
      createdAt,
      lastTriggeredAt: null,
      triggerCount: 0,
      cooldownMs: 5 * 60_000,
      expiresAt: null,
    };
    upsertAlert(alert);
    toast("Alert created", `${alert.name} · checked by the server every 30s`, "info");
  };

  const menuEntries = (info: ChartContextInfo): MenuEntry[] => {
    // Read the engine only when an item is chosen (never during render).
    const engine = { current: () => engineRef.current };
    const level = info.price ?? lastPrice;
    const atTime = info.time ?? candles[candles.length - 1]?.t ?? null;
    const at: ChartPoint | null = level !== null && atTime !== null ? { time: atTime, price: level } : null;
    const drawing = info.drawingId ? drawingList.find((d) => d.id === info.drawingId) ?? null : null;
    const entries: MenuEntry[] = [];
    if (drawing) {
      const label = TOOL_MAP.get(drawing.type)?.label ?? drawing.type;
      entries.push({ heading: label });
      if (["text", "note", "callout", "priceLabel", "horizontal", "trendline", "rectangle"].includes(drawing.type)) {
        entries.push({ id: "edit-text", label: "Edit text…", icon: "text", onSelect: () => setFocusTextFor(drawing.id) });
      }
      entries.push(
        { id: "duplicate", label: "Duplicate", icon: "copy", onSelect: () => engine.current()?.duplicateSelected() },
        {
          id: "lock",
          label: drawing.locked ? "Unlock" : "Lock",
          icon: "lock",
          onSelect: () => commitDrawings(drawingList.map((d) => (d.id === drawing.id ? { ...d, locked: !d.locked } : d))),
        },
        {
          id: "hide",
          label: "Hide",
          icon: "eye",
          onSelect: () => commitDrawings(drawingList.map((d) => (d.id === drawing.id ? { ...d, hidden: true } : d))),
        },
        {
          id: "delete-drawing",
          label: "Delete drawing",
          icon: "trash",
          shortcut: "Del",
          danger: true,
          onSelect: () => {
            commitDrawings(drawingList.filter((d) => d.id !== drawing.id));
            setSelectedId(null);
          },
        },
        "separator",
      );
    }
    entries.push(
      { id: "refresh", label: "Refresh chart", icon: "refresh", onSelect: () => void refreshChart() },
      { id: "reload", label: "Reload application", icon: "power", onSelect: () => void reloadApplication() },
      "separator",
      { id: "reset", label: "Reset chart view", icon: "reset", shortcut: "Alt+R", onSelect: () => engine.current()?.resetView() },
      { id: "autoscale", label: "Auto scale (fit prices)", icon: "autoScale", onSelect: () => engine.current()?.autoScale() },
      { id: "fit", label: "Fit all data", icon: "fit", onSelect: () => engine.current()?.fitContent() },
      { id: "zoom-in", label: "Zoom in", icon: "zoomIn", shortcut: "+", onSelect: () => engine.current()?.zoomBy(1.25) },
      { id: "zoom-out", label: "Zoom out", icon: "zoomOut", shortcut: "−", onSelect: () => engine.current()?.zoomBy(0.8) },
    );
    entries.push({
      id: "realtime",
      label: atRealtime ? "Go to real-time (already following)" : "Go to real-time",
      icon: "realtime",
      shortcut: "End",
      disabled: atRealtime,
      onSelect: goToRealtime,
    });
    entries.push("separator");
    if (level !== null) {
      entries.push({ id: "add-alert", label: `Add alert at ${level.toFixed(precision)}`, icon: "bell", onSelect: () => addPriceAlert(level) });
    }
    if (at) {
      entries.push(
        { id: "add-hline", label: `Add horizontal line at ${at.price.toFixed(precision)}`, icon: "hline", onSelect: () => engine.current()?.addDrawing("horizontal", [at]) },
        { id: "add-vline", label: "Add vertical line here", icon: "vline", onSelect: () => engine.current()?.addDrawing("vertical", [at]) },
      );
    }
    if (drawingList.length || configs.length) entries.push("separator");
    if (drawingList.length) {
      entries.push({
        id: "remove-drawings",
        label: `Remove all drawings (${drawingList.length})`,
        icon: "trash",
        danger: true,
        onSelect: () => {
          commitDrawings([]);
          setSelectedId(null);
          toast("Drawings removed", "Undo with Ctrl+Z", "info");
        },
      });
    }
    if (configs.length) {
      const emaCount = emaProfile.emas.length;
      entries.push({
        id: "remove-indicators",
        label: `Remove all indicators (${configs.length})${emaCount ? " · EMAs on every chart" : ""}`,
        icon: "layers",
        danger: true,
        onSelect: () => {
          clearIndicators(key);
          toast("Indicators removed", emaCount ? "Global EMAs were removed from every chart. Undo with Ctrl+Z" : "Undo with Ctrl+Z", "info");
        },
      });
    }
    entries.push(
      "separator",
      { id: "settings", label: "Chart settings…", icon: "sliders", onSelect: () => setShowSettings(true) },
      { id: "fullscreen", label: isFullscreen ? "Exit fullscreen" : "Fullscreen", icon: "maximize", onSelect: fullscreen },
    );
    return entries;
  };

  const openMenu = (info: ChartContextInfo) => setMenu({ info, entries: menuEntries(info) });
  // The engine's right-click / long-press callback always opens the menu with this render's state.
  useEffect(() => {
    handlers.current.onContextMenu = openMenu;
  });

  const openOverflowMenu = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    openMenu({ clientX: r.left, clientY: r.bottom + 4, price: null, time: null, paneId: null, drawingId: null, region: "plot" });
  };

  const timeframeOptions = TIMEFRAMES.map((t) => ({ value: t.id, label: t.label }));
  const effectiveStatus = !online ? "disconnected" : status;
  // NOT CONFIGURED (no key yet) and UNAVAILABLE (a configured provider's plan does not include it) both explain why
  // there is no data and where to fix it; neither is a server connection problem.
  const notConfigured = (status === "not_configured" || status === "unavailable") && online;
  const updateSelectedDrawing = (patch: Partial<Drawing>) => {
    if (!selectedId) return;
    const list = useAppStore.getState().drawings[key] ?? [];
    commitDrawings(
      list.map((d) => (d.id === selectedId ? { ...d, ...patch } : d)),
      `prop:${selectedId}:${Object.keys(patch).join(",")}${patch.style ? `:${Object.keys(patch.style).join(",")}` : ""}`,
    );
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg)]" ref={wrapRef}>
      {/* Header */}
      <div className="chart-header flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border)] bg-[var(--panel)] px-2 py-1.5">
        <button
          className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-[var(--panel-2)]"
          onClick={() => setShowSearch(true)}
          title="Change symbol"
        >
          <Icon name="search" size={13} className="text-[var(--text-muted)]" />
          <span className="text-[13px] font-semibold">{instrument?.symbol ?? slot.instrumentId}</span>
          <span className="chip">{instrument?.exchange ?? instrument?.assetClass}</span>
          <Icon name="chevronDown" size={12} className="text-[var(--text-muted)]" />
        </button>
        <button
          onClick={() => toggleFavourite(slot.instrumentId)}
          title={isFav ? "Remove from favourites" : "Add to favourites"}
          style={{ color: isFav ? "var(--warn)" : "var(--text-muted)" }}
        >
          <Icon name="star" size={13} />
        </button>
        <div className="flex items-baseline gap-2">
          <span className="num text-[15px] font-semibold" style={{ color: "var(--text)" }}>
            {price !== null ? price.toFixed(precision) : "—"}
          </span>
          <span
            className="num text-[11px]"
            style={{ color: (changePct ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}
          >
            {changePct === null ? "" : `${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%`}
          </span>
        </div>
        {quote && Number.isFinite(quote.bid ?? NaN) ? (
          <span className="chart-bidask num hidden text-[10px] text-[var(--text-muted)] sm:inline">
            B {quote.bid?.toFixed(precision)} · A {quote.ask?.toFixed(precision)} ·{" "}
            {quote.bid && quote.ask
              ? instrument?.pipSize
                ? `${((quote.ask - quote.bid) / instrument.pipSize).toFixed(1)} pips`
                : `spread ${(quote.ask - quote.bid).toFixed(precision)}`
              : "—"}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <span data-testid={`feed-status-${slotIndex}`} data-status={effectiveStatus} className="contents">
            <StatusBadge status={effectiveStatus} detail={statusNote ?? series?.note} />
          </span>
          {series?.sourceLabel ? (
            <span
              className="hidden max-w-[260px] truncate text-[10px] text-[var(--text-muted)] lg:inline"
              title={`${series.sourceLabel} · ${series.providerSymbol}${series.volumeNote ? ` · ${series.volumeNote}` : ""}`}
              data-testid="chart-source"
            >
              {series.sourceLabel}
            </span>
          ) : null}
          {alternatives.length > 1 && settings.dataMode === "live" ? (
            <select
              className="input hidden py-0.5 text-[10px] md:block"
              style={{ width: "auto", maxWidth: 220 }}
              value={preferredProvider ?? ""}
              onChange={(e) => setPreferredProvider(slot.instrumentId, e.target.value || null)}
              aria-label="Data source"
              title="Data source for this instrument"
            >
              <option value="">Source: auto ({series?.noSource ? "none available" : series?.provider ?? "…"})</option>
              {alternatives.map((a) => (
                <option key={a.provider} value={a.provider} disabled={!a.ready} title={a.notSupported}>
                  {PROVIDER_LABELS[a.provider] ?? a.provider} · {a.kind}
                  {a.ready ? "" : a.notSupported ? " (not on this plan)" : " (not configured)"}
                </option>
              ))}
            </select>
          ) : (
            <span className="hidden text-[10px] text-[var(--text-muted)] md:inline">{series?.noSource ? "NO SOURCE" : series?.provider?.toUpperCase()}</span>
          )}
          {live ? (
            <span
              className="text-[10px]"
              data-testid="chart-stream-status"
              data-stream={stream?.status ?? "none"}
              data-subscription={live.subscription ?? ""}
              title={
                stream?.status === "open"
                  ? `BiQuote SignalR stream connected${live.lastTickAt ? ` · last tick ${new Date(live.lastTickAt).toLocaleTimeString()}` : " · no tick yet"}. Ticks update the open bar; each closed bar is replaced by BiQuote's own candle.`
                  : `BiQuote stream ${stream?.status ?? "not started"}${stream?.lastError ? `: ${stream.lastError}` : ""}. Candles are refreshed over REST every 30 s meanwhile.`
              }
              style={{ color: stream?.status === "open" && live.subscription !== "closed" ? "var(--up)" : "var(--warn)" }}
            >
              {stream?.status === "open"
                ? live.subscription === "closed"
                  ? "stream · market closed"
                  : "● stream"
                : stream?.status === "reconnecting"
                  ? "stream reconnecting…"
                  : "stream connecting…"}
            </span>
          ) : stream?.status === "reconnecting" ? (
            <span className="text-[10px]" style={{ color: "var(--warn)" }}>
              reconnecting…
            </span>
          ) : null}
          <button
            type="button"
            className={`tool-grid-btn ${refreshing ? "spin" : ""}`}
            title="Refresh chart: fetch the latest data, jump to the newest candle and follow live (keeps zoom, EMAs, indicators, drawings)"
            aria-label="Refresh chart"
            onClick={() => void refreshChart()}
            disabled={refreshing}
          >
            <Icon name="refresh" size={13} />
          </button>
          <IconBtn name="camera" label="Save chart image" size={13} onClick={screenshot} />
          <span className="hidden sm:contents">
            <IconBtn name="download" label="Export candles + indicators (CSV)" size={13} onClick={exportCsv} disabled={!candles.length} />
            <IconBtn
              name="play"
              label={replayIndex === null ? "Bar replay" : "Exit bar replay"}
              size={13}
              active={replayIndex !== null}
              onClick={() => {
                if (replayIndex === null) {
                  setReplayIndex(Math.max(30, candles.length - 150));
                  setReplayPlaying(false);
                } else {
                  setReplayIndex(null);
                  setReplayPlaying(false);
                }
              }}
              disabled={candles.length < 40}
            />
          </span>
          <IconBtn name="settings" label="Chart settings" size={13} onClick={() => setShowSettings(true)} />
          <IconBtn name="maximize" label="Fullscreen" size={13} onClick={fullscreen} />
          <button
            type="button"
            className="tool-grid-btn"
            title="More chart actions"
            aria-label="More chart actions"
            aria-haspopup="menu"
            onClick={(e) => openOverflowMenu(e.currentTarget)}
          >
            <Icon name="more" size={14} />
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="chart-toolbar flex flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-elev)] px-2 py-1">
        <div className="mask-fade flex items-center gap-0.5 overflow-x-auto">
          {QUICK_TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              className={`btn border-transparent bg-transparent px-1.5 ${slot.timeframe === tf ? "btn-active" : ""}`}
              disabled={tfDisabled(tf)}
              title={tfDisabled(tf) ? `${tf} is not available from ${series?.provider ?? "this source"}` : undefined}
              onClick={() => {
                if (settings.syncInterval) {
                  slots.forEach((_s, i) => setSlot(i, { timeframe: tf }));
                } else {
                  setSlot(slotIndex, { timeframe: tf });
                }
              }}
            >
              {tf}
            </button>
          ))}
          <select
            className="input ml-1 border-transparent bg-transparent px-1 text-[11px]"
            style={{ width: 74 }}
            value={QUICK_TIMEFRAMES.includes(slot.timeframe) ? "" : slot.timeframe}
            onChange={(e) => e.target.value && setSlot(slotIndex, { timeframe: e.target.value })}
            aria-label="More timeframes"
          >
            <option value="">More…</option>
            {timeframeOptions.map((t) => (
              <option key={t.value} value={t.value} disabled={tfDisabled(t.value)}>
                {t.label}
                {tfDisabled(t.value) ? " (n/a)" : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="mx-1 h-4 w-px bg-[var(--border)]" />
        <IconBtn name="undo" label="Undo drawing or indicator change (Ctrl+Z)" size={14} onClick={undo} disabled={!canUndo} />
        <IconBtn name="redo" label="Redo drawing or indicator change (Ctrl+Y)" size={14} onClick={redo} disabled={!canRedo} />
        <div className="mx-1 h-4 w-px bg-[var(--border)]" />
        <button
          className="btn gap-1"
          onClick={() => setShowIndicators(true)}
          title="Indicators"
        >
          <Icon name="layers" size={13} /> Indicators
          <span className="rounded bg-[var(--chip)] px-1 text-[10px]">{configs.length}</span>
        </button>
        <select
          className="input hidden py-1 text-[11px] sm:block"
          style={{ width: 124 }}
          value={settings.chartType}
          onChange={(e) => updateSettings({ chartType: e.target.value as ChartType })}
          aria-label="Chart type"
        >
          {Object.entries(CHART_TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          className="input hidden py-1 text-[11px] sm:block"
          style={{ width: 88 }}
          value={settings.scaleMode}
          onChange={(e) => updateSettings({ scaleMode: e.target.value as ScaleMode })}
          aria-label="Scale"
        >
          <option value="linear">Linear</option>
          <option value="log">Log</option>
          <option value="percent">Percent</option>
        </select>
        <div className="ml-auto flex items-center gap-1">
          <button
            className={`btn hidden sm:inline-flex ${settings.showSessions ? "btn-active" : ""}`}
            onClick={() => updateSettings({ showSessions: !settings.showSessions })}
            title="Forex session overlay"
          >
            Sessions
          </button>
          <button
            className={`btn hidden sm:inline-flex ${settings.showVolume ? "btn-active" : ""}`}
            onClick={() => updateSettings({ showVolume: !settings.showVolume })}
          >
            Volume
          </button>
          <button
            className={`btn hidden lg:inline-flex ${settings.showVolumeProfile ? "btn-active" : ""}`}
            onClick={() => updateSettings({ showVolumeProfile: !settings.showVolumeProfile })}
            title="Visible-range volume profile with POC, VAH and VAL"
          >
            Vol profile
          </button>
          <button className={`btn md:hidden ${tool !== "cursor" ? "btn-active" : ""}`} onClick={() => setShowMobileTools(true)}>
            <Icon name="pencil" size={13} /> Draw
          </button>
        </div>
      </div>

      {notConfigured ? (
        <div
          data-testid="chart-provider-message"
          data-status={status}
          className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-1.5 text-[11px] text-[var(--warn)]"
        >
          {error ?? (status === "unavailable" ? "No configured provider offers this instrument." : "No provider configured for this instrument.")}{" "}
          <a className="underline" href="/settings">
            Settings → Data providers
          </a>
        </div>
      ) : null}
      {replayIndex !== null ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--demo)_10%,transparent)] px-3 py-1 text-[11px]" style={{ color: "var(--demo)" }}>
          <b>BAR REPLAY</b>
          <span className="num">
            bar {Math.min(replayIndex, candles.length)} / {candles.length}
            {viewCandles.length ? ` · ${new Date(viewCandles[viewCandles.length - 1].t).toLocaleString()}` : ""}
          </span>
          <Btn onClick={() => setReplayIndex((i) => (i === null ? i : Math.max(2, i - 1)))} title="Step back">
            ◀
          </Btn>
          <Btn onClick={() => setReplayPlaying((p) => !p)} active={replayPlaying}>
            {replayPlaying ? "Pause" : "Play"}
          </Btn>
          <Btn onClick={() => setReplayIndex((i) => (i === null ? i : Math.min(candles.length, i + 1)))} title="Step forward">
            ▶
          </Btn>
          <select className="input py-0.5 text-[11px]" style={{ width: "auto" }} value={replaySpeed} onChange={(e) => setReplaySpeed(Number(e.target.value))} aria-label="Replay speed">
            <option value={1000}>1 bar/s</option>
            <option value={500}>2 bars/s</option>
            <option value={200}>5 bars/s</option>
            <option value={100}>10 bars/s</option>
          </select>
          <span className="text-[var(--text-muted)]">Future bars are hidden; indicators use only visible bars.</span>
          <Btn className="ml-auto" onClick={() => { setReplayIndex(null); setReplayPlaying(false); }}>
            Exit replay
          </Btn>
        </div>
      ) : null}
      {series?.fallbackFrom ? (
        <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-1 text-[11px] text-[var(--warn)]">
          Source changed: {PROVIDER_LABELS[series.fallbackFrom] ?? series.fallbackFrom} is unavailable, so this chart shows{" "}
          {series.sourceLabel ?? series.provider}.
        </div>
      ) : null}
      {status === "rate_limited" ? (
        <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--down)_10%,transparent)] px-3 py-1 text-[11px] text-[var(--down)]">
          RATE LIMITED: {error ?? series?.note ?? "free-tier limit reached"}
        </div>
      ) : null}
      {status === "historical" && settings.dataMode === "live" ? (
        <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] px-3 py-1 text-[11px] text-[var(--accent)]">
          HISTORICAL · {series?.sourceLabel ?? "end-of-day data"}. Last observation{" "}
          {series?.exchangeTs ? new Date(series.exchangeTs).toISOString().slice(0, 10) : "n/a"}. Not a live price.
        </div>
      ) : null}
      {settings.dataMode === "demo" ? (
        <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--demo)_10%,transparent)] px-3 py-1.5 text-[11px]" style={{ color: "var(--demo)" }}>
          DEMO mode — simulated prices. Not a live market feed and never mixed with live data.
        </div>
      ) : null}

      {/* Chart body */}
      <div className="relative flex min-h-0 flex-1">
        <div className="hidden md:block">
          <DrawingToolbar
            tool={tool}
            onToolChange={setTool}
            locked={locked}
            onToggleLock={() => setLocked((v) => !v)}
            hidden={hidden}
            onToggleHidden={() => setHidden((v) => !v)}
            hasSelection={Boolean(selectedId)}
            onDelete={() => {
              engineRef.current?.deleteSelected();
              setSelectedId(null);
            }}
            magnet={Boolean(settings.magnet)}
            onToggleMagnet={() => updateSettings({ magnet: !settings.magnet })}
            drawings={drawingList}
            onUpdateDrawing={(id, patch) => {
              commitDrawings(drawingList.map((d) => (d.id === id ? { ...d, ...patch } : d)));
            }}
            onDeleteDrawing={(id) => {
              commitDrawings(drawingList.filter((d) => d.id !== id));
              if (selectedId === id) setSelectedId(null);
            }}
            onSelectDrawing={(id) => {
              setTool("cursor");
              engineRef.current?.select(id);
            }}
            onClearAll={() => {
              commitDrawings([]);
              setSelectedId(null);
            }}
          />
        </div>
        <div className="chart-surface group/chart relative min-h-0 min-w-0 flex-1" data-testid={`chart-surface-${slotIndex}`}>
          <canvas ref={canvasRef} className="block h-full w-full touch-none" aria-label="Price chart" data-tool={tool} data-realtime={atRealtime ? "1" : "0"} />
          {loading || (!dataKey && !error) ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[var(--bg)]/40 text-[11px] text-[var(--text-muted)]">
              Loading candles…
            </div>
          ) : null}
          {loadingHistory ? (
            <div className="pointer-events-none absolute left-3 top-10 rounded bg-[var(--panel)]/90 px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
              Loading older bars…
            </div>
          ) : null}
          {!loading && dataKey && !candles.length ? (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
              <p className="text-[12px] text-[var(--text-dim)]">No candles available</p>
              <p className="max-w-sm text-[11px] text-[var(--text-muted)]">
                {error ?? "Switch provider mode or choose another instrument."}
              </p>
            </div>
          ) : null}
          {draft ? (
            <div className="draft-hint" role="status" data-testid="draft-hint">
              <span>{draftHint(draft)}</span>
              <span className="text-[var(--text-muted)]">Esc / right-click to cancel</span>
            </div>
          ) : null}

          {/* Navigation controls (TradingView-style, appear on hover; always keyboard reachable). */}
          <div className="chart-nav" role="toolbar" aria-label="Chart navigation">
            <button className="chart-nav-btn" title="Zoom out (−)" aria-label="Zoom out" onClick={() => engineRef.current?.zoomBy(0.8)}>
              <Icon name="minus" size={14} />
            </button>
            <button className="chart-nav-btn" title="Zoom in (+)" aria-label="Zoom in" onClick={() => engineRef.current?.zoomBy(1.25)}>
              <Icon name="plus" size={14} />
            </button>
            <button className="chart-nav-btn" title="Fit all data" aria-label="Fit content" onClick={() => engineRef.current?.fitContent()}>
              <Icon name="fit" size={14} />
            </button>
            <button className="chart-nav-btn" title="Auto scale prices" aria-label="Auto scale" onClick={() => engineRef.current?.autoScale()}>
              <Icon name="autoScale" size={14} />
            </button>
            <button className="chart-nav-btn" title="Reset chart view (Alt+R)" aria-label="Reset chart view" onClick={() => engineRef.current?.resetView()}>
              <Icon name="reset" size={14} />
            </button>
            <button
              className="chart-nav-btn"
              title={atRealtime ? "Already at the newest candle (following live)" : "Scroll to the newest candle and follow live"}
              aria-label="Scroll to latest bar"
              disabled={atRealtime}
              onClick={goToRealtime}
            >
              <Icon name="realtime" size={14} />
            </button>
          </div>
          {!atRealtime ? (
            <button
              className={`realtime-btn ${effectiveStatus === "live" ? "" : "realtime-btn-warn"}`}
              title={
                effectiveStatus === "live"
                  ? "Go to the newest candle and follow live (End). Zoom, timeframe, EMAs, indicators and drawings are kept."
                  : `Go to the newest available candle. The feed is ${FEED_LABEL[effectiveStatus] ?? effectiveStatus}: this is not a live price.`
              }
              aria-label="Go to real-time"
              data-testid="go-realtime"
              data-feed={effectiveStatus}
              onClick={goToRealtime}
            >
              <Icon name="realtime" size={14} />
              <span>{effectiveStatus === "live" ? "Go to real-time" : `Go to latest · ${FEED_LABEL[effectiveStatus] ?? effectiveStatus}`}</span>
            </button>
          ) : null}

          {selected ? (
            <DrawingInspector
              drawing={selected}
              autoFocusText={focusTextFor === selected.id}
              onTextFocused={() => setFocusTextFor(null)}
              onUpdate={updateSelectedDrawing}
              onDelete={() => {
                engineRef.current?.deleteSelected();
                setSelectedId(null);
              }}
              onDuplicate={() => engineRef.current?.duplicateSelected()}
              onClose={() => {
                engineRef.current?.select(null);
                setSelectedId(null);
              }}
            />
          ) : null}
          {!compact ? (
            <div className="pointer-events-none absolute left-2 top-9 hidden items-center gap-3 rounded bg-[var(--bg)]/70 px-1 text-[10px] text-[var(--text-muted)] lg:flex">
              <span>{candles.length} bars</span>
              <span data-testid="chart-legend-source">{series?.noSource ? "no source selected" : `${series?.provider ?? ""} · ${series?.providerSymbol ?? ""}`}</span>
              {series?.exchangeTs ? (
                <span title={`Provider timestamp of the latest bar${series.volumeNote ? ` · Volume: ${series.volumeNote}` : ""}`}>
                  data {new Date(series.exchangeTs).toLocaleTimeString()}
                </span>
              ) : null}
              <span>vol 24h {formatCompact(quote?.volume24h ?? null)}</span>
              {stream?.status === "open" ? <span style={{ color: "var(--up)" }}>stream connected</span> : null}
            </div>
          ) : null}
        </div>
      </div>

      {menu ? (
        <ChartContextMenu
          x={menu.info.clientX}
          y={menu.info.clientY}
          entries={menu.entries}
          onClose={() => {
            setMenu(null);
            canvasRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      <SymbolSearch
        open={showSearch}
        onClose={() => setShowSearch(false)}
        onSelect={(inst) => {
          if (settings.syncInterval) slots.forEach((_s, i) => setSlot(i, { instrumentId: inst.id }));
          else setSlot(slotIndex, { instrumentId: inst.id });
        }}
      />

      <IndicatorManager
        open={showIndicators}
        onClose={() => setShowIndicators(false)}
        configs={configs}
        onAdd={handleAddIndicator}
        onUpdate={(id, patch) => updateIndicator(key, id, patch)}
        onRemove={(id) => removeIndicator(key, id)}
        onToggle={(id) => toggleIndicator(key, id)}
        chartKey={key}
      />

      {showSettings ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Chart settings" onClick={(e) => e.target === e.currentTarget && setShowSettings(false)} onKeyDown={(e) => e.key === "Escape" && setShowSettings(false)}>
          <div className="sheet-inner">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--border)] bg-[var(--panel)] px-4 py-3">
              <h2 className="text-[13px] font-semibold">Chart settings</h2>
              <button className="tool-grid-btn" onClick={() => setShowSettings(false)} aria-label="Close" autoFocus>
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="flex flex-col gap-5 p-4">
              <ChartPreferences compact />
              <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-[var(--border)] pt-3">
                <label className="flex items-center gap-2 text-[12px] text-[var(--text-dim)]">
                  <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} /> Lock all drawings
                </label>
                <label className="flex items-center gap-2 text-[12px] text-[var(--text-dim)]">
                  <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Hide all drawings
                </label>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {showMobileTools ? (
        <div className="sheet md:hidden" onClick={(e) => e.target === e.currentTarget && setShowMobileTools(false)}>
          <div className="sheet-inner">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
              <h3 className="text-[13px] font-semibold">Drawing tools</h3>
              <button className="tool-grid-btn" onClick={() => setShowMobileTools(false)} aria-label="Close">
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="flex flex-col gap-2 p-3">
              <button
                className={`btn justify-center py-2 ${tool === "cursor" ? "btn-active" : ""}`}
                onClick={() => {
                  setTool("cursor");
                  setShowMobileTools(false);
                }}
              >
                Cursor (select / move)
              </button>
              {TOOL_GROUPS.map((group) => (
                <div key={group}>
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{group}</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {DRAWING_TOOLS.filter((t) => t.group === group).map((t) => (
                      <button
                        key={t.type}
                        className={`btn justify-center py-2 text-[11px] ${tool === t.type ? "btn-active" : ""}`}
                        title={t.hint}
                        onClick={() => {
                          setTool(t.type);
                          setShowMobileTools(false);
                        }}
                      >
                        {t.short ?? t.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] px-4 py-3">
              <Btn onClick={() => engineRef.current?.deleteSelected()} variant="danger">
                Delete selected
              </Btn>
              <Btn onClick={() => setLocked((v) => !v)} active={locked}>
                {locked ? "Unlock" : "Lock"} drawings
              </Btn>
              <Btn onClick={() => updateSettings({ magnet: !settings.magnet })} active={Boolean(settings.magnet)}>
                Magnet
              </Btn>
              <Btn onClick={undo} disabled={!canUndo}>
                Undo
              </Btn>
              <Btn onClick={redo} disabled={!canRedo}>
                Redo
              </Btn>
              <span className="text-[10px] text-[var(--text-muted)]">
                {serverStatus?.dataMode === "demo" ? "demo data" : "live data"}
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DrawingInspector({
  drawing,
  autoFocusText,
  onTextFocused,
  onUpdate,
  onDelete,
  onDuplicate,
  onClose,
}: {
  drawing: Drawing;
  autoFocusText: boolean;
  onTextFocused: () => void;
  onUpdate: (patch: Partial<Drawing>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onClose: () => void;
}) {
  const style = drawing.style;
  const textRef = useRef<HTMLInputElement | null>(null);
  const hasText = ["text", "priceLabel", "note", "callout", "horizontal", "trendline", "longPosition", "shortPosition", "rectangle", "measure"].includes(drawing.type);
  useEffect(() => {
    if (!autoFocusText || !textRef.current) return;
    textRef.current.focus();
    textRef.current.select();
    onTextFocused();
  }, [autoFocusText, onTextFocused]);
  return (
    <div className="absolute bottom-9 left-2 z-20 w-[236px] rounded-md border border-[var(--border-strong)] bg-[var(--panel)]/95 p-2 shadow-xl backdrop-blur" data-testid="drawing-inspector">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {DRAWING_TOOLS.find((t) => t.type === drawing.type)?.label ?? drawing.type}
        </span>
        <button className="tool-grid-btn" onClick={onClose} aria-label="Deselect">
          <Icon name="x" size={13} />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex items-center justify-between gap-1 text-[10px] text-[var(--text-muted)]">
          Colour
          <input
            type="color"
            className="h-6 w-8 rounded border border-[var(--border)] bg-transparent"
            value={style.color}
            onChange={(e) => onUpdate({ style: { ...style, color: e.target.value } })}
            aria-label="Drawing colour"
          />
        </label>
        <label className="flex items-center justify-between gap-1 text-[10px] text-[var(--text-muted)]">
          Width
          <input
            type="number"
            min={1}
            max={drawing.type === "highlighter" ? 30 : 8}
            step={0.5}
            className="input w-14 px-1 py-0.5"
            value={style.lineWidth}
            onChange={(e) => onUpdate({ style: { ...style, lineWidth: Number(e.target.value) || 1 } })}
            aria-label="Line width"
          />
        </label>
        <label className="flex items-center justify-between gap-1 text-[10px] text-[var(--text-muted)]">
          Style
          <select
            className="input w-[78px] px-1 py-0.5"
            value={style.lineStyle}
            onChange={(e) => onUpdate({ style: { ...style, lineStyle: e.target.value as Drawing["style"]["lineStyle"] } })}
            aria-label="Line style"
          >
            <option value="solid">Solid</option>
            <option value="dashed">Dashed</option>
            <option value="dotted">Dotted</option>
          </select>
        </label>
        <label className="flex items-center justify-between gap-1 text-[10px] text-[var(--text-muted)]">
          Fill
          <input
            type="range"
            min={0}
            max={0.6}
            step={0.05}
            value={style.fillOpacity}
            onChange={(e) => onUpdate({ style: { ...style, fillOpacity: Number(e.target.value) } })}
            aria-label="Fill opacity"
            className="w-20"
          />
        </label>
      </div>
      {hasText ? (
        <div className="mt-1.5 flex gap-1">
          <input
            key={drawing.id}
            ref={textRef}
            className="input px-1.5 py-1 text-[11px]"
            placeholder="Label text"
            aria-label="Label text"
            defaultValue={drawing.text ?? ""}
            onBlur={(e) => e.target.value !== (drawing.text ?? "") && onUpdate({ text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                onUpdate({ text: e.currentTarget.value });
                e.currentTarget.blur();
              }
            }}
          />
        </div>
      ) : null}
      {drawing.fibRatios ? (
        <label className="mt-1.5 flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
          Levels (comma separated)
          <input
            key={`fib-${drawing.id}`}
            className="input num px-1.5 py-1 text-[11px]"
            defaultValue={drawing.fibRatios.join(", ")}
            onBlur={(e) => {
              const ratios = e.target.value
                .split(",")
                .map((v) => Number(v.trim()))
                .filter((v) => Number.isFinite(v));
              if (ratios.length && ratios.join() !== drawing.fibRatios?.join()) onUpdate({ fibRatios: ratios });
            }}
          />
        </label>
      ) : null}
      <div className="mt-2 flex items-center gap-1">
        <Btn onClick={() => onUpdate({ locked: !drawing.locked })} active={drawing.locked} title={drawing.locked ? "Unlock object" : "Lock object"} aria-label={drawing.locked ? "Unlock object" : "Lock object"}>
          <Icon name="lock" size={12} />
        </Btn>
        <Btn onClick={() => onUpdate({ hidden: !drawing.hidden })} active={drawing.hidden} title="Hide object" aria-label="Hide object">
          <Icon name="eye" size={12} />
        </Btn>
        <Btn onClick={onDuplicate} title="Duplicate" aria-label="Duplicate object">
          <Icon name="copy" size={12} />
        </Btn>
        <Btn onClick={onDelete} variant="danger" title="Delete" aria-label="Delete object" className="ml-auto">
          <Icon name="trash" size={12} />
        </Btn>
      </div>
    </div>
  );
}

export { DRAWING_TYPES };
export type { ChartPoint };
