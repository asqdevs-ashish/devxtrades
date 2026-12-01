"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AssetClass } from "@/lib/market/types";
import type { Drawing } from "@/lib/chart/types";
import type { IndicatorInstance } from "@/lib/chart/types";
import { getIndicator, defaultParams } from "@/lib/indicators";
import type { Alert, AlertEvent, AlertChannel } from "@/lib/alerts";
import { createPaperState, type CostModel, type PaperState } from "@/lib/paper";
import type { ScreenTemplate } from "@/lib/screener";
import { exampleStrategy } from "@/lib/backtest";
import type { StrategyConfig } from "@/lib/backtest/types";
import { DEFAULT_SYMBOL } from "@/lib/market/instruments";

export interface IndicatorConfig {
  id: string;
  indicatorId: string;
  params: Record<string, number | string>;
  visible: boolean;
  colors?: Record<string, string>;
}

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

export interface CustomEma {
  id: string;
  length: number;
  color: string;
  visible: boolean;
  lineWidth: number;
  dashed: boolean;
  source: string;
}

export type LayoutMode = "single" | "two" | "four";

export interface AppSettings {
  theme: "dark" | "light";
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
  indicators: Record<string, IndicatorConfig[]>;
  customEmas: Record<string, CustomEma[]>;
  alerts: Alert[];
  alertEvents: AlertEvent[];
  paper: PaperState;
  strategies: StrategyConfig[];
  screens: ScreenTemplate[];
  journal: JournalEntry[];
  favouriteInstruments: string[];
  setHydrated: (v: boolean) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  setSlot: (index: number, patch: Partial<ChartSlot>) => void;
  setActiveSlot: (index: number) => void;
  setDrawings: (key: string, drawings: Drawing[]) => void;
  addIndicator: (key: string, indicatorId: string) => void;
  removeIndicator: (key: string, id: string) => void;
  updateIndicator: (key: string, id: string, patch: Partial<IndicatorConfig>) => void;
  toggleIndicator: (key: string, id: string) => void;
  setCustomEmas: (key: string, emas: CustomEma[]) => void;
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

export const DEFAULT_EMAS: Array<{ length: number; color: string }> = [
  { length: 9, color: "#38bdf8" },
  { length: 20, color: "#f59e0b" },
  { length: 50, color: "#a78bfa" },
  { length: 100, color: "#22c55e" },
  { length: 200, color: "#ef4444" },
];

export function defaultIndicatorConfigs(): IndicatorConfig[] {
  return DEFAULT_EMAS.map((e, i) => ({
    id: `ema_${e.length}_${i}`,
    indicatorId: "ema",
    params: { length: e.length, source: "close" },
    visible: true,
    colors: { ma: e.color },
  }));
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
      const plots = def.plots.map((plot) => ({
        key: plot.key,
        label: `${def.short}${params.length ? `(${params.length})` : ""}`,
        type: plot.type === "histogram" ? ("histogram" as const) : ("line" as const),
        color: cfg.colors?.[plot.key] ?? plot.color,
        dashed: plot.dashed,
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

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      hydrated: false,
      settings: {
        theme: "dark",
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
      customEmas: {},
      alerts: [],
      alertEvents: [],
      paper: createPaperState(10_000, "USD"),
      strategies: [exampleStrategy()],
      screens: [],
      journal: [],
      favouriteInstruments: [DEFAULT_SYMBOL],
      setHydrated: (v) => set({ hydrated: v }),
      updateSettings: (patch) => set({ settings: { ...get().settings, ...patch } }),
      setSlot: (index, patch) =>
        set({ slots: get().slots.map((s, i) => (i === index ? { ...s, ...patch } : s)) }),
      setActiveSlot: (index) => set({ activeSlot: index }),
      setDrawings: (key, drawings) => set({ drawings: { ...get().drawings, [key]: drawings } }),
      addIndicator: (key, indicatorId) => {
        const def = getIndicator(indicatorId);
        if (!def) return;
        const list = get().indicators[key] ?? defaultIndicatorConfigs();
        const cfg: IndicatorConfig = {
          id: `${indicatorId}_${Math.random().toString(36).slice(2, 7)}`,
          indicatorId,
          params: defaultParams(def),
          visible: true,
        };
        set({ indicators: { ...get().indicators, [key]: [...list, cfg] } });
      },
      removeIndicator: (key, id) => {
        const list = (get().indicators[key] ?? defaultIndicatorConfigs()).filter((i) => i.id !== id);
        set({ indicators: { ...get().indicators, [key]: list } });
      },
      updateIndicator: (key, id, patch) => {
        const list = (get().indicators[key] ?? defaultIndicatorConfigs()).map((i) =>
          i.id === id ? { ...i, ...patch, params: { ...i.params, ...(patch.params ?? {}) } } : i,
        );
        set({ indicators: { ...get().indicators, [key]: list } });
      },
      toggleIndicator: (key, id) => {
        const list = (get().indicators[key] ?? defaultIndicatorConfigs()).map((i) =>
          i.id === id ? { ...i, visible: !i.visible } : i,
        );
        set({ indicators: { ...get().indicators, [key]: list } });
      },
      setCustomEmas: (key, emas) => set({ customEmas: { ...get().customEmas, [key]: emas } }),
      createWatchlist: (name, instruments = []) =>
        set({
          watchlists: [...get().watchlists, { id: `wl_${Date.now()}`, name, instruments }],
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
      name: "marketpulse-v1",
      version: 1,
      partialize: (state) => ({
        settings: state.settings,
        slots: state.slots,
        activeSlot: state.activeSlot,
        watchlists: state.watchlists,
        drawings: state.drawings,
        indicators: state.indicators,
        customEmas: state.customEmas,
        alerts: state.alerts,
        alertEvents: state.alertEvents,
        paper: state.paper,
        strategies: state.strategies,
        screens: state.screens,
        journal: state.journal,
        favouriteInstruments: state.favouriteInstruments,
      }),
    },
  ),
);

export type { AssetClass, Alert, AlertEvent, AlertChannel, CostModel, ScreenTemplate };