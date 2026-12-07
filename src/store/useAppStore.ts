"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { DEFAULT_THEME_PRESET, isThemePresetId, type ThemePresetId } from "@/lib/theme/presets";
import { markStoreHydrated, serverStorage, STORE_KEY } from "@/lib/client/serverStorage";
import type { AssetClass } from "@/lib/market/types";
import type { ChartViewState, Drawing, DrawingMode, IndicatorConfig } from "@/lib/chart/types";
import type { IndicatorInstance } from "@/lib/chart/types";
import { getIndicator, defaultParams } from "@/lib/indicators";
import {
  DEFAULT_EMA_PRESETS,
  EMA_MAX_LENGTH,
  EMA_MIN_LENGTH,
  EMA_SOURCES,
  clampLength,
  colorFor,
  combineConfigs,
  configToEma,
  dedupeEmas,
  defaultEmaProfile,
  emaToConfig,
  findDuplicate,
  isEmaConfig,
  migrateToGlobalEma,
  newEmaId,
  normalizeEma,
  normalizeProfile,
  type EmaDisplay,
  type EmaLineStyle,
  type EmaProfile,
  type GlobalEma,
} from "@/lib/chart/emaProfile";
import type { Alert, AlertEvent, AlertChannel } from "@/lib/alerts";
import { createPaperState, type CostModel, type PaperState } from "@/lib/paper";
import type { ScreenTemplate } from "@/lib/screener";
import { exampleStrategy } from "@/lib/backtest";
import type { StrategyConfig } from "@/lib/backtest/types";
import { DEFAULT_SYMBOL } from "@/lib/market/instruments";

export type { IndicatorConfig, EmaProfile, GlobalEma, EmaDisplay, EmaLineStyle };

export interface Watchlist {
  id: string;
  name: string;
  instruments: string[];
}

export interface JournalEntry {
  id: string;
  instrumentId: string;
  symbol: string;
  direction: "long" | "short";
  entry: number;
  exit: number | null;
  size: number;
  openedAt: number;
  closedAt: number | null;
  fees: number;
  notes: string;
  tags: string[];
  pnl: number | null;
}

export type LayoutMode = "single" | "two" | "four";

/**
 * Named set of indicator configs. `kind: "ema"` templates hold only EMAs and replace the global EMA profile when
 * applied; other templates also carry chart indicators (their EMAs, if any, replace the global EMA set).
 */
export interface IndicatorTemplate {
  id: string;
  name: string;
  configs: IndicatorConfig[];
  createdAt: number;
  kind?: "ema" | "indicators";
}

/** Outcome of a global EMA change (duplicates and invalid lengths are refused with a reason). */
export type EmaResult = { ok: true; id: string } | { ok: false; reason: string; existingId?: string };

export interface EmaInput {
  length: number;
  source?: string;
  color?: string;
  lineWidth?: number;
  lineStyle?: EmaLineStyle;
}

/** Named chart template: chart type, scale, visual toggles and indicators. */
export interface ChartTemplate {
  id: string;
  name: string;
  chartType: AppSettings["chartType"];
  scaleMode: AppSettings["scaleMode"];
  showVolume: boolean;
  showSessions: boolean;
  showVolumeProfile: boolean;
  indicators: IndicatorConfig[];
  createdAt: number;
}

export interface SavedBacktestReport {
  id: string;
  name: string;
  instrumentId: string;
  timeframe: string;
  createdAt: number;
  summary: Record<string, number | string | null>;
}

/**
 * One undo step: the drawings and indicator configuration of a chart before a change. `emas` is set only for steps that
 * changed the global EMA profile; undoing such a step restores the EMA set on every chart.
 */
interface HistorySnapshot {
  drawings: Drawing[];
  indicators: IndicatorConfig[] | undefined;
  emas?: GlobalEma[];
}

interface DrawingHistory {
  past: HistorySnapshot[];
  future: HistorySnapshot[];
}

export type BottomTab = "alerts" | "paper" | "backtest" | "journal" | "data";

/** Panel sizes of the workspace. Persisted (SQLite + local cache) so they survive reloads and restarts. */
export interface WorkspaceLayout {
  rightOpen: boolean;
  rightWidth: number;
  /** Height of the order book block inside the right panel. */
  orderBookHeight: number;
  bottomOpen: boolean;
  bottomTab: BottomTab;
  /** Height of the bottom panel per tab (strategy tester usually wants more room than alerts). */
  bottomHeights: Partial<Record<BottomTab, number>>;
  /** Fraction of the width given to the left column in 2/4-chart layouts. */
  chartSplitX: number;
  /** Fraction of the height given to the top row in the 4-chart layout (and stacked 2-chart layout). */
  chartSplitY: number;
}

export const DEFAULT_WORKSPACE: WorkspaceLayout = {
  rightOpen: true,
  rightWidth: 272,
  orderBookHeight: 300,
  bottomOpen: true,
  bottomTab: "alerts",
  bottomHeights: {},
  chartSplitX: 0.5,
  chartSplitY: 0.5,
};

export type ThemeSetting = "dark" | "light" | "system";

export interface AppSettings {
  /** Appearance: Dark / Light / follow the operating system. */
  theme: ThemeSetting;
  /** Appearance: colour theme preset (src/lib/theme/presets.ts). */
  themePreset: ThemePresetId;
  /** Version of the appearance settings shape (1 = preset + mode). */
  themeVersion: number;
  dataMode: "live" | "demo";
  chartType:
    | "candles"
    | "hollow"
    | "bars"
    | "line"
    | "area"
    | "baseline"
    | "heikin-ashi"
    | "renko"
    | "range"
    | "linebreak";
  scaleMode: "linear" | "log" | "percent";
  showGrid: boolean;
  showVolume: boolean;
  showSessions: boolean;
  showVolumeProfile: boolean;
  showEmaPreset: boolean;
  accountBalance: number;
  riskPercent: number;
  feePercent: number;
  slippagePercent: number;
  layout: LayoutMode;
  syncCrosshair: boolean;
  syncInterval: boolean;
  notificationsEnabled: boolean;
  timezone: string;
  preferredProviders: Record<string, string>;
  magnet: boolean;
  /** Settings → Chart → Drawing behaviour. */
  drawingMode: DrawingMode;
  /** Indicator/volume pane heights by pane kind (relative weights). */
  paneWeights: Record<string, number>;
}

interface ChartSlot {
  instrumentId: string;
  timeframe: string;
}

interface AppState {
  hydrated: boolean;
  settings: AppSettings;
  slots: ChartSlot[];
  activeSlot: number;
  watchlists: Watchlist[];
  drawings: Record<string, Drawing[]>;
  /** Indicators that belong to one chart (instrument|timeframe). EMAs are never stored here: see `emaProfile`. */
  indicators: Record<string, IndicatorConfig[]>;
  /** Global EMA settings shared by every chart (persisted as its own SQLite slice). */
  emaProfile: EmaProfile;
  alerts: Alert[];
  alertEvents: AlertEvent[];
  paper: PaperState;
  strategies: StrategyConfig[];
  screens: ScreenTemplate[];
  journal: JournalEntry[];
  favouriteInstruments: string[];
  indicatorTemplates: IndicatorTemplate[];
  chartTemplates: ChartTemplate[];
  backtestReports: SavedBacktestReport[];
  workspace: WorkspaceLayout;
  /** Zoom / scroll / price scale per chart key (instrument|timeframe). */
  chartViews: Record<string, ChartViewState>;
  /** Per chart-key undo/redo stacks (session only, not persisted). */
  drawingHistory: Record<string, DrawingHistory>;
  setHydrated: (v: boolean) => void;
  updateWorkspace: (patch: Partial<WorkspaceLayout>) => void;
  setChartView: (key: string, view: ChartViewState) => void;
  clearIndicators: (key: string) => void;
  undoDrawings: (key: string) => void;
  redoDrawings: (key: string) => void;
  saveIndicatorTemplate: (name: string, key: string) => void;
  applyIndicatorTemplate: (id: string, key: string) => void;
  deleteIndicatorTemplate: (id: string) => void;
  saveChartTemplate: (name: string, key: string) => void;
  applyChartTemplate: (id: string, key: string) => void;
  deleteChartTemplate: (id: string) => void;
  saveBacktestReport: (report: SavedBacktestReport) => void;
  deleteBacktestReport: (id: string) => void;
  setPreferredProvider: (instrumentId: string, provider: string | null) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  setSlot: (index: number, patch: Partial<ChartSlot>) => void;
  setActiveSlot: (index: number) => void;
  /** `coalesce`: repeated changes with the same tag within ~1.5 s form a single undo step (e.g. dragging a colour picker). */
  setDrawings: (key: string, drawings: Drawing[], opts?: { coalesce?: string }) => void;
  addIndicator: (key: string, indicatorId: string) => void;
  removeIndicator: (key: string, id: string) => void;
  updateIndicator: (key: string, id: string, patch: Partial<IndicatorConfig>) => void;
  toggleIndicator: (key: string, id: string) => void;
  /**
   * Global EMA actions. `key` is the chart the change was made on (its undo history records the step); it defaults to
   * the active chart. Every chart re-renders its EMA lines from the profile.
   */
  addEma: (input: EmaInput, key?: string) => EmaResult;
  updateEma: (id: string, patch: Partial<Omit<GlobalEma, "id">>, key?: string) => EmaResult;
  removeEma: (id: string, key?: string) => void;
  setEmaList: (emas: GlobalEma[], key?: string) => void;
  updateEmaDisplay: (patch: Partial<EmaDisplay>) => void;
  saveEmaTemplate: (name: string) => void;
  createWatchlist: (name: string, instruments?: string[]) => void;
  renameWatchlist: (id: string, name: string) => void;
  deleteWatchlist: (id: string) => void;
  addToWatchlist: (id: string, instrumentId: string) => void;
  removeFromWatchlist: (id: string, instrumentId: string) => void;
  moveWatchlistItem: (id: string, instrumentId: string, direction: -1 | 1) => void;
  toggleFavourite: (instrumentId: string) => void;
  upsertAlert: (alert: Alert) => void;
  deleteAlert: (id: string) => void;
  setAlertEnabled: (id: string, enabled: boolean) => void;
  recordAlertEvent: (event: AlertEvent) => void;
  updatePaper: (next: PaperState) => void;
  resetPaper: (balance: number) => void;
  saveStrategy: (strategy: StrategyConfig) => void;
  deleteStrategy: (name: string) => void;
  saveScreen: (screen: ScreenTemplate) => void;
  deleteScreen: (id: string) => void;
  addJournalEntry: (entry: JournalEntry) => void;
  updateJournalEntry: (id: string, patch: Partial<JournalEntry>) => void;
  deleteJournalEntry: (id: string) => void;
}

export const DEFAULT_WATCHLISTS: Watchlist[] = [
  {
    id: "wl_crypto",
    name: "Crypto majors",
    instruments: [
      "crypto:binance:BTCUSDT",
      "crypto:binance:ETHUSDT",
      "crypto:binance:SOLUSDT",
      "crypto:binance:XRPUSDT",
      "crypto:binance:DOGEUSDT",
    ],
  },
  {
    id: "wl_forex",
    name: "Forex majors",
    instruments: ["forex:EUR_USD", "forex:GBP_USD", "forex:USD_JPY", "forex:AUD_USD", "forex:USD_CAD"],
  },
  {
    id: "wl_commodities",
    name: "Commodities",
    instruments: ["commodity:XAU_USD", "commodity:XAG_USD", "commodity:WTI_USD", "commodity:NG_USD"],
  },
];

export const chartKey = (instrumentId: string, timeframe: string) => `${instrumentId}|${timeframe}`;

/** Default EMA set (9/20/50/100/200) of the global EMA profile. */
export const DEFAULT_EMAS: ReadonlyArray<{ length: number; color: string }> = DEFAULT_EMA_PRESETS;

/** Indicators that belong to this chart only (never EMAs: those are global). */
export function chartIndicatorList(state: Pick<AppState, "indicators">, key: string): IndicatorConfig[] {
  return (state.indicators[key] ?? []).filter((c) => !isEmaConfig(c));
}

/** Everything drawn on a chart: the global EMAs followed by the chart's own indicators. */
export function chartConfigs(state: Pick<AppState, "indicators" | "emaProfile">, key: string): IndicatorConfig[] {
  return combineConfigs(state.emaProfile, chartIndicatorList(state, key));
}

/** Computes indicator instances (with series) for the chart engine. */
export function buildIndicatorInstances(
  candles: import("@/lib/market/types").Candle[],
  configs: IndicatorConfig[],
): IndicatorInstance[] {
  return configs.flatMap((cfg) => {
    const def = getIndicator(cfg.indicatorId);
    if (!def) return [];
    const params = { ...defaultParams(def), ...cfg.params };
    try {
      const result = def.compute(candles, params);
      const source = params.source && params.source !== "close" ? `, ${params.source}` : "";
      const plots = def.plots.map((plot) => ({
        key: plot.key,
        label: `${def.short}${params.length ? `(${params.length}${cfg.indicatorId === "ema" ? source : ""})` : ""}`,
        type: plot.type === "histogram" ? ("histogram" as const) : ("line" as const),
        color: cfg.colors?.[plot.key] ?? plot.color,
        dashed: plot.dashed,
        lineWidth: cfg.style?.lineWidth,
        lineStyle: cfg.style?.lineStyle,
        legend: cfg.style?.legend,
        axisLabel: cfg.style?.axisLabel,
        values: result.plots[plot.key] ?? candles.map(() => null),
      }));
      return [
        {
          id: cfg.id,
          indicatorId: cfg.indicatorId,
          label: `${def.name}${params.length ? ` ${params.length}` : ""}`,
          placement: def.placement,
          visible: cfg.visible,
          plots,
          levels: def.plots.flatMap((p) => p.levels ?? []),
          priceLevels: result.levels,
        },
      ];
    } catch {
      return [];
    }
  });
}

/** Last coalescing tag per chart key: consecutive edits with the same tag inside the window are one undo step. */
const lastCoalesce = new Map<string, { tag: string; at: number }>();
const COALESCE_MS = 1500;

function snapshotOf(state: Pick<AppState, "drawings" | "indicators" | "emaProfile">, key: string, withEmas = false): HistorySnapshot {
  const snap: HistorySnapshot = { drawings: state.drawings[key] ?? [], indicators: state.indicators[key] };
  if (withEmas) snap.emas = state.emaProfile.emas;
  return snap;
}

function activeChartKey(state: Pick<AppState, "slots" | "activeSlot">): string {
  const slot = state.slots[state.activeSlot] ?? state.slots[0];
  return chartKey(slot.instrumentId, slot.timeframe);
}

/** Unique id: two items saved in the same millisecond (e.g. an EMA set and an indicator template) must not share one. */
function uniqueId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function emaLabel(e: { length: number; source: string }): string {
  return `EMA ${e.length}${e.source !== "close" ? ` (${e.source})` : ""}`;
}

/** Splits template / legacy configs into global EMAs (fresh ids, no duplicates) and chart indicators. */
function splitConfigs(configs: IndicatorConfig[]): { emas: GlobalEma[]; others: IndicatorConfig[] } {
  const emas: GlobalEma[] = [];
  const others: IndicatorConfig[] = [];
  for (const c of configs) {
    if (isEmaConfig(c)) {
      const e = configToEma({ ...c, id: newEmaId() }, emas.map((x) => x.color));
      if (e) emas.push(e);
    } else {
      others.push({ ...c, id: `${c.indicatorId}_${Math.random().toString(36).slice(2, 7)}` });
    }
  }
  return { emas: dedupeEmas(emas), others };
}

/** Template configs (without the `global` render flag). */
function templateConfigs(state: Pick<AppState, "indicators" | "emaProfile">, key: string): IndicatorConfig[] {
  return chartConfigs(state, key).map((c) => {
    const copy = { ...c };
    delete copy.global;
    return copy;
  });
}

function withIndicators(all: Record<string, IndicatorConfig[]>, key: string, list: IndicatorConfig[] | undefined) {
  const next = { ...all };
  if (list === undefined) delete next[key];
  else next[key] = list;
  return next;
}

/** History after recording the chart's current state as one undo step (unless it coalesces with the previous one). */
function pushHistory(state: AppState, key: string, coalesce?: string, withEmas = false): Record<string, DrawingHistory> {
  const h = state.drawingHistory[key] ?? { past: [], future: [] };
  const now = Date.now();
  const prev = lastCoalesce.get(key);
  if (coalesce && prev && prev.tag === coalesce && now - prev.at < COALESCE_MS && h.past.length) {
    lastCoalesce.set(key, { tag: coalesce, at: now });
    return { ...state.drawingHistory, [key]: { past: h.past, future: [] } };
  }
  if (coalesce) lastCoalesce.set(key, { tag: coalesce, at: now });
  else lastCoalesce.delete(key);
  return { ...state.drawingHistory, [key]: { past: [...h.past, snapshotOf(state, key, withEmas)].slice(-100), future: [] } };
}

/** Bottom-panel height/open state used to live in localStorage; carry it over once. */
function legacyWorkspace(): Partial<WorkspaceLayout> {
  try {
    if (typeof window === "undefined") return {};
    const h = Number(window.localStorage.getItem("devxtrades:bottom-h"));
    const open = window.localStorage.getItem("devxtrades:bottom-open");
    const out: Partial<WorkspaceLayout> = {};
    if (h > 80) out.bottomHeights = { alerts: h, paper: h, backtest: h, journal: h, data: h };
    if (open !== null) out.bottomOpen = open !== "0";
    return out;
  } catch {
    return {};
  }
}

/** Unknown / removed theme presets fall back to the default instead of breaking the palette. */
function sanitizeSettings(settings: AppSettings): AppSettings {
  return isThemePresetId(settings.themePreset) ? settings : { ...settings, themePreset: DEFAULT_THEME_PRESET };
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      hydrated: false,
      settings: {
        theme: "dark",
        themePreset: DEFAULT_THEME_PRESET,
        themeVersion: 1,
        dataMode: "live",
        chartType: "candles",
        scaleMode: "linear",
        showGrid: true,
        showVolume: true,
        showSessions: false,
        showVolumeProfile: false,
        showEmaPreset: true,
        accountBalance: 10_000,
        riskPercent: 1,
        feePercent: 0.04,
        slippagePercent: 0.01,
        layout: "single",
        syncCrosshair: true,
        syncInterval: false,
        notificationsEnabled: false,
        timezone: "local",
        preferredProviders: {},
        magnet: false,
        drawingMode: "return",
        paneWeights: {},
      },
      slots: [
        { instrumentId: DEFAULT_SYMBOL, timeframe: "15m" },
        { instrumentId: "crypto:binance:ETHUSDT", timeframe: "15m" },
        { instrumentId: "crypto:binance:SOLUSDT", timeframe: "1h" },
        { instrumentId: "forex:EUR_USD", timeframe: "1h" },
      ],
      activeSlot: 0,
      watchlists: DEFAULT_WATCHLISTS,
      drawings: {},
      indicators: {},
      emaProfile: defaultEmaProfile(),
      alerts: [],
      alertEvents: [],
      paper: createPaperState(10_000, "USD"),
      strategies: [exampleStrategy()],
      screens: [],
      journal: [],
      favouriteInstruments: [DEFAULT_SYMBOL],
      indicatorTemplates: [],
      chartTemplates: [],
      backtestReports: [],
      workspace: DEFAULT_WORKSPACE,
      chartViews: {},
      drawingHistory: {},
      setHydrated: (v) => set({ hydrated: v }),
      updateWorkspace: (patch) => set({ workspace: { ...get().workspace, ...patch } }),
      setChartView: (key, view) => {
        const views = { ...get().chartViews, [key]: view };
        // Keep the 60 most recently touched charts.
        const keys = Object.keys(views);
        if (keys.length > 60) delete views[keys[0]];
        set({ chartViews: views });
      },
      undoDrawings: (key) => {
        const h = get().drawingHistory[key];
        if (!h?.past.length) return;
        const previous = h.past[h.past.length - 1];
        const current = snapshotOf(get(), key, previous.emas !== undefined);
        lastCoalesce.delete(key);
        set({
          drawings: { ...get().drawings, [key]: previous.drawings },
          indicators: withIndicators(get().indicators, key, previous.indicators),
          ...(previous.emas ? { emaProfile: { ...get().emaProfile, emas: previous.emas } } : {}),
          drawingHistory: {
            ...get().drawingHistory,
            [key]: { past: h.past.slice(0, -1), future: [current, ...h.future].slice(0, 100) },
          },
        });
      },
      redoDrawings: (key) => {
        const h = get().drawingHistory[key];
        if (!h?.future.length) return;
        const [next, ...rest] = h.future;
        const current = snapshotOf(get(), key, next.emas !== undefined);
        lastCoalesce.delete(key);
        set({
          drawings: { ...get().drawings, [key]: next.drawings },
          indicators: withIndicators(get().indicators, key, next.indicators),
          ...(next.emas ? { emaProfile: { ...get().emaProfile, emas: next.emas } } : {}),
          drawingHistory: { ...get().drawingHistory, [key]: { past: [...h.past, current].slice(-100), future: rest } },
        });
      },
      clearIndicators: (key) => {
        // Removes this chart's indicators and the global EMAs (EMAs are shared, so they disappear from every chart).
        set({
          indicators: { ...get().indicators, [key]: [] },
          emaProfile: { ...get().emaProfile, emas: [] },
          drawingHistory: pushHistory(get(), key, undefined, true),
        });
      },
      saveIndicatorTemplate: (name, key) => {
        const tpl: IndicatorTemplate = {
          id: uniqueId("it"),
          name: name.trim() || "Template",
          configs: templateConfigs(get(), key),
          createdAt: Date.now(),
          kind: "indicators",
        };
        set({ indicatorTemplates: [tpl, ...get().indicatorTemplates.filter((t) => t.name !== tpl.name)] });
      },
      applyIndicatorTemplate: (id, key) => {
        const st = get();
        const tpl = st.indicatorTemplates.find((t) => t.id === id);
        if (!tpl) return;
        const { emas, others } = splitConfigs(tpl.configs);
        // EMA templates always replace the EMA set (even with an empty one); other templates only when they carry EMAs.
        const replaceEmas = tpl.kind === "ema" || emas.length > 0;
        set({
          ...(tpl.kind === "ema" ? {} : { indicators: { ...st.indicators, [key]: others } }),
          ...(replaceEmas ? { emaProfile: { ...st.emaProfile, emas } } : {}),
          drawingHistory: pushHistory(st, key, undefined, replaceEmas),
        });
      },
      deleteIndicatorTemplate: (id) => set({ indicatorTemplates: get().indicatorTemplates.filter((t) => t.id !== id) }),
      saveChartTemplate: (name, key) => {
        const st = get().settings;
        const tpl: ChartTemplate = {
          id: uniqueId("ct"),
          name: name.trim() || "Chart template",
          chartType: st.chartType,
          scaleMode: st.scaleMode,
          showVolume: st.showVolume,
          showSessions: st.showSessions,
          showVolumeProfile: st.showVolumeProfile,
          indicators: templateConfigs(get(), key),
          createdAt: Date.now(),
        };
        set({ chartTemplates: [tpl, ...get().chartTemplates.filter((t) => t.name !== tpl.name)] });
      },
      applyChartTemplate: (id, key) => {
        const st = get();
        const tpl = st.chartTemplates.find((t) => t.id === id);
        if (!tpl) return;
        const { emas, others } = splitConfigs(tpl.indicators);
        set({
          settings: {
            ...st.settings,
            chartType: tpl.chartType,
            scaleMode: tpl.scaleMode,
            showVolume: tpl.showVolume,
            showSessions: tpl.showSessions,
            showVolumeProfile: tpl.showVolumeProfile,
          },
          indicators: { ...st.indicators, [key]: others },
          ...(emas.length ? { emaProfile: { ...st.emaProfile, emas } } : {}),
          drawingHistory: pushHistory(st, key, undefined, emas.length > 0),
        });
      },
      deleteChartTemplate: (id) => set({ chartTemplates: get().chartTemplates.filter((t) => t.id !== id) }),
      saveBacktestReport: (report) => set({ backtestReports: [report, ...get().backtestReports].slice(0, 30) }),
      deleteBacktestReport: (id) => set({ backtestReports: get().backtestReports.filter((r) => r.id !== id) }),
      setPreferredProvider: (instrumentId, provider) => {
        const next = { ...(get().settings.preferredProviders ?? {}) };
        if (provider) next[instrumentId] = provider;
        else delete next[instrumentId];
        set({ settings: { ...get().settings, preferredProviders: next } });
      },
      updateSettings: (patch) => set({ settings: { ...get().settings, ...patch } }),
      setSlot: (index, patch) =>
        set({ slots: get().slots.map((s, i) => (i === index ? { ...s, ...patch } : s)) }),
      setActiveSlot: (index) => set({ activeSlot: index }),
      setDrawings: (key, drawings, opts) => {
        const current = get().drawings[key] ?? [];
        if (JSON.stringify(current) === JSON.stringify(drawings)) return;
        set({
          drawings: { ...get().drawings, [key]: drawings },
          drawingHistory: pushHistory(get(), key, opts?.coalesce),
        });
      },
      addIndicator: (key, indicatorId) => {
        const def = getIndicator(indicatorId);
        if (!def) return;
        if (indicatorId === "ema") {
          get().addEma({ length: Number(defaultParams(def).length) || 20 }, key);
          return;
        }
        const list = chartIndicatorList(get(), key);
        const cfg: IndicatorConfig = {
          id: `${indicatorId}_${Math.random().toString(36).slice(2, 7)}`,
          indicatorId,
          params: defaultParams(def),
          visible: true,
        };
        set({ indicators: { ...get().indicators, [key]: [...list, cfg] }, drawingHistory: pushHistory(get(), key) });
      },
      removeIndicator: (key, id) => {
        if (get().emaProfile.emas.some((e) => e.id === id)) {
          get().removeEma(id, key);
          return;
        }
        const list = chartIndicatorList(get(), key).filter((i) => i.id !== id);
        set({ indicators: { ...get().indicators, [key]: list }, drawingHistory: pushHistory(get(), key) });
      },
      updateIndicator: (key, id, patch) => {
        if (get().emaProfile.emas.some((e) => e.id === id)) {
          const emaPatch: Partial<Omit<GlobalEma, "id">> = {};
          if (patch.params?.length !== undefined) emaPatch.length = Number(patch.params.length);
          if (patch.params?.source !== undefined) emaPatch.source = String(patch.params.source);
          if (patch.colors?.ma) emaPatch.color = patch.colors.ma;
          if (patch.visible !== undefined) emaPatch.visible = patch.visible;
          if (patch.style?.lineWidth !== undefined) emaPatch.lineWidth = patch.style.lineWidth;
          if (patch.style?.lineStyle !== undefined) emaPatch.lineStyle = patch.style.lineStyle;
          get().updateEma(id, emaPatch, key);
          return;
        }
        const list = chartIndicatorList(get(), key).map((i) =>
          i.id === id ? { ...i, ...patch, params: { ...i.params, ...(patch.params ?? {}) } } : i,
        );
        set({ indicators: { ...get().indicators, [key]: list }, drawingHistory: pushHistory(get(), key, `ind:${id}`) });
      },
      toggleIndicator: (key, id) => {
        const ema = get().emaProfile.emas.find((e) => e.id === id);
        if (ema) {
          get().updateEma(id, { visible: !ema.visible }, key);
          return;
        }
        const list = chartIndicatorList(get(), key).map((i) => (i.id === id ? { ...i, visible: !i.visible } : i));
        set({ indicators: { ...get().indicators, [key]: list }, drawingHistory: pushHistory(get(), key) });
      },
      addEma: (input, key) => {
        const st = get();
        const length = clampLength(input.length);
        if (length === null) return { ok: false, reason: `EMA length must be a whole number from ${EMA_MIN_LENGTH} to ${EMA_MAX_LENGTH}` };
        const source = (EMA_SOURCES as readonly string[]).includes(input.source ?? "close") ? input.source ?? "close" : "close";
        const dup = findDuplicate(st.emaProfile.emas, { length, source });
        if (dup) {
          // Adding an EMA that exists but is hidden shows it again instead of creating a second copy.
          if (!dup.visible) return st.updateEma(dup.id, { visible: true }, key);
          return { ok: false, reason: `${emaLabel(dup)} is already on every chart (no duplicate added)`, existingId: dup.id };
        }
        const ema = normalizeEma(
          {
            id: newEmaId(),
            length,
            source,
            color: input.color ?? colorFor(length, st.emaProfile.emas.map((e) => e.color)),
            lineWidth: input.lineWidth ?? 1.5,
            lineStyle: input.lineStyle ?? "solid",
            visible: true,
          },
          st.emaProfile.emas.map((e) => e.color),
        );
        if (!ema) return { ok: false, reason: "Invalid EMA" };
        set({
          emaProfile: { ...st.emaProfile, emas: [...st.emaProfile.emas, ema] },
          drawingHistory: pushHistory(st, key ?? activeChartKey(st), undefined, true),
        });
        return { ok: true, id: ema.id };
      },
      updateEma: (id, patch, key) => {
        const st = get();
        const current = st.emaProfile.emas.find((e) => e.id === id);
        if (!current) return { ok: false, reason: "That EMA no longer exists" };
        if (patch.length !== undefined && clampLength(patch.length) === null) {
          return { ok: false, reason: `EMA length must be a whole number from ${EMA_MIN_LENGTH} to ${EMA_MAX_LENGTH}` };
        }
        const next = normalizeEma({ ...current, ...patch, id }, []);
        if (!next) return { ok: false, reason: "Invalid EMA settings" };
        const dup = findDuplicate(st.emaProfile.emas, next, id);
        if (dup) return { ok: false, reason: `${emaLabel(dup)} already exists (no duplicate created)`, existingId: dup.id };
        if (JSON.stringify(next) === JSON.stringify(current)) return { ok: true, id };
        // Colour-picker drags and width changes of one EMA form a single undo step.
        const fields = Object.keys(patch).sort();
        const coalesce = fields.every((f) => f === "color" || f === "lineWidth") ? `ema:${id}:${fields.join(",")}` : undefined;
        set({
          emaProfile: { ...st.emaProfile, emas: st.emaProfile.emas.map((e) => (e.id === id ? next : e)) },
          drawingHistory: pushHistory(st, key ?? activeChartKey(st), coalesce, true),
        });
        return { ok: true, id };
      },
      removeEma: (id, key) => {
        const st = get();
        if (!st.emaProfile.emas.some((e) => e.id === id)) return;
        set({
          emaProfile: { ...st.emaProfile, emas: st.emaProfile.emas.filter((e) => e.id !== id) },
          drawingHistory: pushHistory(st, key ?? activeChartKey(st), undefined, true),
        });
      },
      setEmaList: (emas, key) => {
        const st = get();
        const used: string[] = [];
        const clean = emas.flatMap((e) => {
          const n = normalizeEma(e, used);
          if (n) used.push(n.color);
          return n ? [n] : [];
        });
        set({
          emaProfile: { ...st.emaProfile, emas: dedupeEmas(clean) },
          drawingHistory: pushHistory(st, key ?? activeChartKey(st), undefined, true),
        });
      },
      updateEmaDisplay: (patch) => set({ emaProfile: { ...get().emaProfile, display: { ...get().emaProfile.display, ...patch } } }),
      saveEmaTemplate: (name) => {
        const st = get();
        const tpl: IndicatorTemplate = {
          id: uniqueId("it"),
          name: name.trim() || "EMA set",
          configs: st.emaProfile.emas.map((e) => {
            const c = emaToConfig(e, st.emaProfile.display);
            delete c.global;
            return c;
          }),
          createdAt: Date.now(),
          kind: "ema",
        };
        set({ indicatorTemplates: [tpl, ...st.indicatorTemplates.filter((t) => t.name !== tpl.name)] });
      },
      createWatchlist: (name, instruments = []) =>
        set({
          watchlists: [...get().watchlists, { id: uniqueId("wl"), name, instruments }],
        }),
      renameWatchlist: (id, name) =>
        set({ watchlists: get().watchlists.map((w) => (w.id === id ? { ...w, name } : w)) }),
      deleteWatchlist: (id) => set({ watchlists: get().watchlists.filter((w) => w.id !== id) }),
      addToWatchlist: (id, instrumentId) =>
        set({
          watchlists: get().watchlists.map((w) =>
            w.id === id && !w.instruments.includes(instrumentId)
              ? { ...w, instruments: [...w.instruments, instrumentId] }
              : w,
          ),
        }),
      removeFromWatchlist: (id, instrumentId) =>
        set({
          watchlists: get().watchlists.map((w) =>
            w.id === id ? { ...w, instruments: w.instruments.filter((i) => i !== instrumentId) } : w,
          ),
        }),
      moveWatchlistItem: (id, instrumentId, direction) =>
        set({
          watchlists: get().watchlists.map((w) => {
            if (w.id !== id) return w;
            const idx = w.instruments.indexOf(instrumentId);
            if (idx < 0) return w;
            const next = [...w.instruments];
            const target = idx + direction;
            if (target < 0 || target >= next.length) return w;
            [next[idx], next[target]] = [next[target], next[idx]];
            return { ...w, instruments: next };
          }),
        }),
      toggleFavourite: (instrumentId) =>
        set({
          favouriteInstruments: get().favouriteInstruments.includes(instrumentId)
            ? get().favouriteInstruments.filter((i) => i !== instrumentId)
            : [...get().favouriteInstruments, instrumentId],
        }),
      upsertAlert: (alert) =>
        set({
          alerts: get().alerts.some((a) => a.id === alert.id)
            ? get().alerts.map((a) => (a.id === alert.id ? alert : a))
            : [alert, ...get().alerts],
        }),
      deleteAlert: (id) => set({ alerts: get().alerts.filter((a) => a.id !== id) }),
      setAlertEnabled: (id, enabled) =>
        set({ alerts: get().alerts.map((a) => (a.id === id ? { ...a, enabled } : a)) }),
      recordAlertEvent: (event) =>
        set({ alertEvents: [event, ...get().alertEvents].slice(0, 200) }),
      updatePaper: (next) => set({ paper: next }),
      resetPaper: (balance) => set({ paper: createPaperState(balance) }),
      saveStrategy: (strategy) =>
        set({
          strategies: get().strategies.some((s) => s.name === strategy.name)
            ? get().strategies.map((s) => (s.name === strategy.name ? strategy : s))
            : [strategy, ...get().strategies],
        }),
      deleteStrategy: (name) => set({ strategies: get().strategies.filter((s) => s.name !== name) }),
      saveScreen: (screen) =>
        set({
          screens: get().screens.some((s) => s.id === screen.id)
            ? get().screens.map((s) => (s.id === screen.id ? screen : s))
            : [screen, ...get().screens],
        }),
      deleteScreen: (id) => set({ screens: get().screens.filter((s) => s.id !== id) }),
      addJournalEntry: (entry) => set({ journal: [entry, ...get().journal] }),
      updateJournalEntry: (id, patch) =>
        set({ journal: get().journal.map((e) => (e.id === id ? { ...e, ...patch } : e)) }),
      deleteJournalEntry: (id) => set({ journal: get().journal.filter((e) => e.id !== id) }),
    }),
    {
      name: STORE_KEY,
      // v3: EMAs moved from per-chart indicator lists into the global `emaProfile` (same rule as SQLite migration 2).
      // v4: appearance = colour theme preset + Dark/Light/System (settings.themePreset, settings.themeVersion).
      version: 4,
      storage: createJSONStorage(() => serverStorage),
      migrate: (persisted, version) => {
        // v1 (MarketPulse) to v2 (DEVXTRADES): new slices get defaults, settings gain timezone/provider choice.
        let p = (persisted ?? {}) as Record<string, unknown> & Partial<AppState>;
        p = {
          ...p,
          settings: { timezone: "local", preferredProviders: {}, ...(p.settings ?? {}) } as AppSettings,
          indicatorTemplates: p.indicatorTemplates ?? [],
          chartTemplates: p.chartTemplates ?? [],
          backtestReports: p.backtestReports ?? [],
        };
        // v2 to v3: one global EMA profile (an offline browser copy written by an older build lands here).
        if (version < 3) {
          const out = migrateToGlobalEma(p);
          p = { ...p, emaProfile: out.emaProfile, indicators: out.indicators };
          delete p.customEmas;
        }
        // v3 to v4: colour themes. Existing workspaces keep their Dark/Light choice and get the original palette.
        if (version < 4) {
          const settings = (p.settings ?? {}) as Partial<AppSettings>;
          p = {
            ...p,
            settings: {
              ...settings,
              themePreset: isThemePresetId(settings.themePreset) ? settings.themePreset : DEFAULT_THEME_PRESET,
              themeVersion: 1,
            } as AppSettings,
          };
        }
        return p as unknown as AppState;
      },
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState> & { customEmas?: unknown };
        const rest = { ...p };
        delete rest.customEmas;
        return {
          ...current,
          ...rest,
          settings: sanitizeSettings({ ...current.settings, ...(p.settings ?? {}) }),
          workspace: { ...current.workspace, ...legacyWorkspace(), ...(p.workspace ?? {}) },
          chartViews: p.chartViews ?? {},
          emaProfile: p.emaProfile ? normalizeProfile(p.emaProfile) : current.emaProfile,
        };
      },
      onRehydrateStorage: () => () => {
        markStoreHydrated();
        useAppStore.setState({ hydrated: true });
      },
      partialize: (state) => ({
        settings: state.settings,
        slots: state.slots,
        activeSlot: state.activeSlot,
        watchlists: state.watchlists,
        drawings: state.drawings,
        indicators: state.indicators,
        emaProfile: state.emaProfile,
        alerts: state.alerts,
        alertEvents: state.alertEvents,
        paper: state.paper,
        strategies: state.strategies,
        screens: state.screens,
        journal: state.journal,
        favouriteInstruments: state.favouriteInstruments,
        indicatorTemplates: state.indicatorTemplates,
        chartTemplates: state.chartTemplates,
        backtestReports: state.backtestReports,
        workspace: state.workspace,
        chartViews: state.chartViews,
      }),
    },
  ),
);

export type { AssetClass, Alert, AlertEvent, AlertChannel, CostModel, ScreenTemplate };

// Diagnostics hook used by the automated interaction tests and for support (read-mostly; no secrets live in this store).
if (typeof window !== "undefined") {
  const w = window as unknown as { __devx?: Record<string, unknown> };
  w.__devx = { ...(w.__devx ?? {}), store: useAppStore, chartKey, updateSettings: (p: Partial<AppSettings>) => useAppStore.getState().updateSettings(p) };
}
