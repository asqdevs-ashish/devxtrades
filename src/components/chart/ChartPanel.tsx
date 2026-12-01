"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChartEngine } from "@/lib/chart/engine";
import type { ChartPoint, Drawing } from "@/lib/chart/types";
import { CHART_TYPE_LABELS, type ChartType, type ScaleMode } from "@/lib/chart/types";
import { TIMEFRAMES } from "@/lib/market/timeframes";
import { getInstrument } from "@/lib/market/instruments";
import { DEFAULT_EMAS, buildIndicatorInstances, chartKey, defaultIndicatorConfigs, useAppStore } from "@/store/useAppStore";
import { useMarketSeries } from "@/hooks/useMarketSeries";
import { useStatus } from "@/hooks/useStatus";
import { useOnlineStatus } from "@/hooks/useQuotes";
import { formatCompact } from "@/lib/market/sessions";
import { Btn, IconBtn, Select, StatusBadge, Toggle } from "../ui";
import { PROVIDER_LABELS } from "@/lib/providers/catalog";
import { DRAWABLE_TYPES, DRAWING_TOOLS, TOOL_GROUPS } from "@/lib/chart/drawings";
import { downloadCsv } from "@/lib/client/csv";
import { Icon } from "../icons";
import { SymbolSearch } from "../SymbolSearch";
import { DrawingToolbar } from "./DrawingToolbar";
import { IndicatorManager } from "./IndicatorManager";

const QUICK_TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1D", "1W"];

const DRAWING_TYPES = DRAWABLE_TYPES;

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
  const drawings = useAppStore((s) => s.drawings);
  const setDrawings = useAppStore((s) => s.setDrawings);
  const indicators = useAppStore((s) => s.indicators);
  const addIndicator = useAppStore((s) => s.addIndicator);
  const updateIndicator = useAppStore((s) => s.updateIndicator);
  const removeIndicator = useAppStore((s) => s.removeIndicator);
  const toggleIndicator = useAppStore((s) => s.toggleIndicator);
  const toggleFavourite = useAppStore((s) => s.toggleFavourite);
  const undoDrawings = useAppStore((s) => s.undoDrawings);
  const redoDrawings = useAppStore((s) => s.redoDrawings);
  const setPreferredProvider = useAppStore((s) => s.setPreferredProvider);
  const history = useAppStore((s) => s.drawingHistory);
  const favourites = useAppStore((s) => s.favouriteInstruments);

  const activeSlotIndex = useAppStore((s) => s.activeSlot);
  const isActive = activeSlotIndex === slotIndex;
  const slot = slots[slotIndex] ?? slots[0];
  const instrument = getInstrument(slot.instrumentId);
  const key = chartKey(slot.instrumentId, slot.timeframe);
  const preferredProvider = settings.preferredProviders?.[slot.instrumentId] ?? null;
  const { candles, series, quote, loading, error, stream, status, reload } = useMarketSeries(
    slot.instrumentId,
    slot.timeframe,
    settings.dataMode,
    preferredProvider,
  );
  const { status: serverStatus } = useStatus(120_000);
  const online = useOnlineStatus();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ChartEngine | null>(null);
  const pendingDrawings = useRef<Drawing[] | null>(null);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tool, setTool] = useState("cursor");
  const [locked, setLocked] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [showIndicators, setShowIndicators] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMobileTools, setShowMobileTools] = useState(false);
  /** Bar replay: when set, only bars [0, replayIndex) are shown and indicators are computed on them (no look-ahead). */
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(500);

  const configs = useMemo(() => indicators[key] ?? defaultIndicatorConfigs(), [indicators, key]);
  const drawingList = useMemo(() => drawings[key] ?? [], [drawings, key]);
  const viewCandles = useMemo(
    () => (replayIndex !== null ? candles.slice(0, Math.max(2, Math.min(replayIndex, candles.length))) : candles),
    [candles, replayIndex],
  );
  const instances = useMemo(() => buildIndicatorInstances(viewCandles, configs), [viewCandles, configs]);
  const selected = useMemo(() => drawingList.find((d) => d.id === selectedId) ?? null, [drawingList, selectedId]);

  const persistSoon = useCallback(
    (next: Drawing[]) => {
      // Creating or deleting an object is one undo step: commit immediately (after any pending drag).
      // Continuous changes (dragging / resizing) are debounced so a whole drag becomes a single step.
      const base = pendingDrawings.current ?? useAppStore.getState().drawings[key] ?? [];
      if (next.length !== base.length) {
        if (persistTimer.current) {
          clearTimeout(persistTimer.current);
          persistTimer.current = null;
        }
        if (pendingDrawings.current) setDrawings(key, pendingDrawings.current);
        pendingDrawings.current = null;
        setDrawings(key, next);
        return;
      }
      pendingDrawings.current = next;
      if (persistTimer.current) return;
      persistTimer.current = setTimeout(() => {
        persistTimer.current = null;
        if (pendingDrawings.current) setDrawings(key, pendingDrawings.current);
        pendingDrawings.current = null;
      }, 350);
    },
    [key, setDrawings],
  );

  const handlers = useRef<{
    onDrawingsChange: (next: Drawing[]) => void;
    onSelectionChange: (id: string | null) => void;
    onHover: (info: { candle: { t: number } } | null) => void;
  }>({
    onDrawingsChange: () => undefined,
    onSelectionChange: () => undefined,
    onHover: () => undefined,
  });

  useEffect(() => {
    handlers.current.onDrawingsChange = persistSoon;
    handlers.current.onSelectionChange = setSelectedId;
    handlers.current.onHover = (info) => onHoverTime?.(info ? info.candle.t : null);
  }, [persistSoon, onHoverTime]);

  // Create the engine once per canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new ChartEngine(
      canvas,
      {
        chartType: settings.chartType,
        scaleMode: settings.scaleMode,
        showGrid: settings.showGrid,
        showVolume: settings.showVolume,
        showSessions: settings.showSessions,
        showVolumeProfile: settings.showVolumeProfile,
        themeMode: settings.theme,
        precision: instrument?.pricePrecision ?? 2,
        risk: {
          accountBalance: settings.accountBalance,
          riskPercent: settings.riskPercent,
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
        onDrawingsChange: (next) => handlers.current.onDrawingsChange(next),
        onSelectionChange: (id) => handlers.current.onSelectionChange(id),
      },
    );
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
      if (persistTimer.current) clearTimeout(persistTimer.current);
      if (pendingDrawings.current) setDrawings(key, pendingDrawings.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      themeMode: settings.theme,
      precision: instrument?.pricePrecision ?? 2,
      magnet: settings.magnet,
      risk: {
        accountBalance: settings.accountBalance,
        riskPercent: settings.riskPercent,
        accountCurrency: "USD",
        contractSize: instrument?.contractSize,
        pipSize: instrument?.pipSize,
        quoteCurrency: instrument?.quote,
      },
    });
  }, [settings, hidden, locked, instrument]);

  useEffect(() => {
    if (!viewCandles.length) return;
    engineRef.current?.setData(viewCandles, {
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
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewCandles, slot.timeframe, slot.instrumentId, instrument?.symbol]);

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

  const flushPending = useCallback(() => {
    if (persistTimer.current) {
      clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    if (pendingDrawings.current) {
      setDrawings(key, pendingDrawings.current);
      pendingDrawings.current = null;
    }
  }, [key, setDrawings]);

  const undo = useCallback(() => {
    flushPending();
    undoDrawings(key);
  }, [flushPending, undoDrawings, key]);

  const redo = useCallback(() => {
    flushPending();
    redoDrawings(key);
  }, [flushPending, redoDrawings, key]);

  const canUndo = Boolean(history[key]?.past.length);
  const canRedo = Boolean(history[key]?.future.length);

  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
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

  const handleAddIndicator = (indicatorId: string) => {
    if (indicatorId === "__ema") {
      const len = 34;
      addIndicator(key, "ema");
      const created = useAppStore.getState().indicators[key] ?? [];
      const last = created[created.length - 1];
      if (last) updateIndicator(key, last.id, { params: { ...last.params, length: len } });
      return;
    }
    const match = /^__ema_(\d+)$/.exec(indicatorId);
    if (match) {
      const length = Number(match[1]);
      addIndicator(key, "ema");
      const created = useAppStore.getState().indicators[key] ?? [];
      const last = created[created.length - 1];
      const color = DEFAULT_EMAS.find((e) => e.length === length)?.color ?? "#38bdf8";
      if (last) updateIndicator(key, last.id, { params: { ...last.params, length }, colors: { ma: color } });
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

  const timeframeOptions = TIMEFRAMES.map((t) => ({ value: t.id, label: t.label }));
  const effectiveStatus = !online ? "disconnected" : status;
  const notConfigured = status === "not_configured" && online;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" ref={wrapRef}>
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border)] bg-[var(--panel)] px-2 py-1.5">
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
          <span className="num hidden text-[10px] text-[var(--text-muted)] sm:inline">
            B {quote.bid?.toFixed(precision)} · A {quote.ask?.toFixed(precision)} ·{" "}
            {quote.bid && quote.ask
              ? instrument?.pipSize
                ? `${((quote.ask - quote.bid) / instrument.pipSize).toFixed(1)} pips`
                : `spread ${(quote.ask - quote.bid).toFixed(precision)}`
              : "—"}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <StatusBadge status={effectiveStatus} detail={series?.note} />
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
              <option value="">Source: auto ({series?.provider ?? "…"})</option>
              {alternatives.map((a) => (
                <option key={a.provider} value={a.provider} disabled={!a.ready}>
                  {PROVIDER_LABELS[a.provider] ?? a.provider} · {a.kind}
                  {a.ready ? "" : " (not configured)"}
                </option>
              ))}
            </select>
          ) : (
            <span className="hidden text-[10px] text-[var(--text-muted)] md:inline">{series?.provider?.toUpperCase()}</span>
          )}
          {stream?.status === "reconnecting" ? (
            <span className="text-[10px]" style={{ color: "var(--warn)" }}>
              reconnecting…
            </span>
          ) : null}
          <IconBtn name="refresh" label="Reload candles" size={13} onClick={reload} />
          <IconBtn name="camera" label="Save chart image" size={13} onClick={screenshot} />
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
          <IconBtn name="settings" label="Chart settings" size={13} onClick={() => setShowSettings((v) => !v)} />
          <IconBtn name="maximize" label="Fullscreen" size={13} onClick={fullscreen} />
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-elev)] px-2 py-1">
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
            {TIMEFRAMES.map((t) => (
              <option key={t.id} value={t.id} disabled={tfDisabled(t.id)}>
                {t.label}
                {tfDisabled(t.id) ? " (n/a)" : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="mx-1 h-4 w-px bg-[var(--border)]" />
        <IconBtn name="undo" label="Undo drawing (Ctrl+Z)" size={14} onClick={undo} disabled={!canUndo} />
        <IconBtn name="redo" label="Redo drawing (Ctrl+Y)" size={14} onClick={redo} disabled={!canRedo} />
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
          className="input py-1 text-[11px]"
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
          className="input py-1 text-[11px]"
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
          <button className="btn md:hidden" onClick={() => setShowMobileTools(true)}>
            <Icon name="pencil" size={13} /> Draw
          </button>
        </div>
      </div>

      {showSettings ? (
        <div className="flex flex-wrap items-center gap-4 border-b border-[var(--border)] bg-[var(--panel-2)] px-3 py-2">
          <Toggle checked={settings.showGrid} onChange={(v) => updateSettings({ showGrid: v })} label="Grid" />
          <Toggle checked={settings.showVolume} onChange={(v) => updateSettings({ showVolume: v })} label="Volume pane" />
          <Toggle
            checked={settings.showSessions}
            onChange={(v) => updateSettings({ showSessions: v })}
            label="Session overlay"
          />
          <Toggle
            checked={settings.showVolumeProfile}
            onChange={(v) => updateSettings({ showVolumeProfile: v })}
            label="Volume profile"
          />
          <Toggle checked={locked} onChange={setLocked} label="Lock drawings" />
          <Toggle checked={hidden} onChange={setHidden} label="Hide drawings" />
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            Timeframe
            <Select
              value={slot.timeframe}
              onChange={(v) => setSlot(slotIndex, { timeframe: v })}
              options={timeframeOptions}
              className="w-[90px]"
            />
          </label>
        </div>
      ) : null}

      {notConfigured ? (
        <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-1.5 text-[11px] text-[var(--warn)]">
          {error ?? "No provider configured for this instrument."}{" "}
          <a className="underline" href="/settings">
            Settings → Data providers
          </a>
        </div>
      ) : null}
      {replayIndex !== null ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[color-mix(in_srgb,#a78bfa_10%,transparent)] px-3 py-1 text-[11px]" style={{ color: "#a78bfa" }}>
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
        <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,#a78bfa_10%,transparent)] px-3 py-1.5 text-[11px]" style={{ color: "#a78bfa" }}>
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
              flushPending();
              setDrawings(key, drawingList.map((d) => (d.id === id ? { ...d, ...patch } : d)));
            }}
            onDeleteDrawing={(id) => {
              flushPending();
              setDrawings(key, drawingList.filter((d) => d.id !== id));
              if (selectedId === id) setSelectedId(null);
            }}
            onSelectDrawing={(id) => {
              setTool("cursor");
              engineRef.current?.select(id);
            }}
            onClearAll={() => {
              flushPending();
              setDrawings(key, []);
              setSelectedId(null);
            }}
          />
        </div>
        <div className="relative min-h-0 min-w-0 flex-1">
          <canvas ref={canvasRef} className="block h-full w-full touch-none" aria-label="Price chart" />
          {loading ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[var(--bg)]/40 text-[11px] text-[var(--text-muted)]">
              Loading candles…
            </div>
          ) : null}
          {!loading && !candles.length ? (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
              <p className="text-[12px] text-[var(--text-dim)]">No candles available</p>
              <p className="max-w-sm text-[11px] text-[var(--text-muted)]">
                {error ?? "Switch provider mode or choose another instrument."}
              </p>
            </div>
          ) : null}
          {selected ? (
            <DrawingInspector
              drawing={selected}
              onUpdate={(patch) => engineRef.current?.updateSelected(patch)}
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
              <span>
                {series?.provider} · {series?.providerSymbol}
              </span>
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
  onUpdate,
  onDelete,
  onDuplicate,
  onClose,
}: {
  drawing: Drawing;
  onUpdate: (patch: Partial<Drawing>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onClose: () => void;
}) {
  const style = drawing.style;
  return (
    <div className="absolute bottom-2 left-2 z-20 w-[236px] rounded-md border border-[var(--border-strong)] bg-[var(--panel)]/95 p-2 shadow-xl backdrop-blur">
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
      {["text", "priceLabel", "note", "callout", "horizontal", "trendline", "longPosition", "shortPosition", "rectangle", "measure"].includes(drawing.type) ? (
        <div className="mt-1.5 flex gap-1">
          <input
            key={drawing.id}
            className="input px-1.5 py-1 text-[11px]"
            placeholder="Label text"
            defaultValue={drawing.text ?? ""}
            onBlur={(e) => onUpdate({ text: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && onUpdate({ text: e.currentTarget.value })}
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
              if (ratios.length) onUpdate({ fibRatios: ratios });
            }}
          />
        </label>
      ) : null}
      <div className="mt-2 flex items-center gap-1">
        <Btn onClick={() => onUpdate({ locked: !drawing.locked })} active={drawing.locked} title="Lock object">
          <Icon name="lock" size={12} />
        </Btn>
        <Btn onClick={() => onUpdate({ hidden: !drawing.hidden })} active={drawing.hidden} title="Hide object">
          <Icon name="eye" size={12} />
        </Btn>
        <Btn onClick={onDuplicate} title="Duplicate">
          <Icon name="copy" size={12} />
        </Btn>
        <Btn onClick={onDelete} variant="danger" title="Delete" className="ml-auto">
          <Icon name="trash" size={12} />
        </Btn>
      </div>
    </div>
  );
}

export { DRAWING_TYPES };
export type { ChartPoint };