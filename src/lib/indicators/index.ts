import type { Candle } from "@/lib/market/types";
import {
  adLine,
  adx as adxMath,
  anchoredVwap,
  aroon as aroonMath,
  atr,
  averageRange,
  bollinger,
  cci as cciMath,
  classicPivots,
  cmf,
  dema,
  donchian,
  ema,
  emaOfSeries,
  fibonacciExtension,
  fibRetracement,
  hma,
  historicalVolatility,
  ichimoku,
  keltner,
  lastValue,
  macd as macdMath,
  mfi,
  momentum as momentumMath,
  obv,
  psar,
  rma,
  roc as rocMath,
  rsi as rsiMath,
  sma,
  sourceValues,
  stdev,
  stochRsi as stochRsiMath,
  stochastic as stochMath,
  supertrend,
  tema,
  volumeProfile,
  vwap as vwapMath,
  vwma,
  williamsR,
  wma,
  type Series,
  type SourceKind,
} from "./math";

export type IndicatorCategory =
  | "Moving Averages"
  | "Trend"
  | "Momentum"
  | "Volatility"
  | "Volume"
  | "Price & Levels";

export interface ParamDef {
  key: string;
  label: string;
  type: "number" | "source" | "select";
  default: number | string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string; label: string }>;
}

export interface PlotDef {
  key: string;
  label: string;
  type: "line" | "histogram" | "band";
  color: string;
  dashed?: boolean;
  /** Optional reference levels for pane indicators (e.g. RSI 30/70). */
  levels?: Array<{ value: number; color: string; label?: string }>;
  /** Scale hints for pane autoscaling. */
  scale?: "price" | "auto";
}

export interface IndicatorResult {
  plots: Record<string, Series>;
  /** Horizontal price levels (pivots, fibs, previous H/L). */
  levels?: Array<{ price: number; label: string; color: string }>;
}

export interface IndicatorDef {
  id: string;
  name: string;
  short: string;
  category: IndicatorCategory;
  placement: "overlay" | "pane";
  description: string;
  params: ParamDef[];
  plots: PlotDef[];
  compute(candles: Candle[], params: Record<string, number | string>): IndicatorResult;
}

const COLORS = {
  blue: "#3b82f6",
  cyan: "#22d3ee",
  amber: "#f59e0b",
  violet: "#a78bfa",
  green: "#22c55e",
  red: "#ef4444",
  orange: "#fb923c",
  slate: "#94a3b8",
  teal: "#14b8a6",
  pink: "#ec4899",
};

const SOURCE_OPTIONS: ParamDef["options"] = [
  { value: "close", label: "Close" },
  { value: "open", label: "Open" },
  { value: "high", label: "High" },
  { value: "low", label: "Low" },
  { value: "hl2", label: "HL2" },
  { value: "hlc3", label: "HLC3" },
  { value: "ohlc4", label: "OHLC4" },
];

function lengthParam(def = 20, label = "Length", min = 1, max = 1000): ParamDef {
  return { key: "length", label, type: "number", default: def, min, max, step: 1 };
}

function sourceParam(def: SourceKind = "close"): ParamDef {
  return { key: "source", label: "Source", type: "source", default: def, options: SOURCE_OPTIONS };
}

function src(candles: Candle[], p: Record<string, number | string>): number[] {
  return sourceValues(candles, (String(p.source ?? "close") as SourceKind) || "close");
}

const num = (p: Record<string, number | string>, key: string, fallback: number): number => {
  const v = p[key];
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function maLine(id: string, name: string, fn: (v: number[], len: number) => Series, defaultLen: number, color = COLORS.blue): IndicatorDef {
  return {
    id,
    name,
    short: name,
    category: "Moving Averages",
    placement: "overlay",
    description: `${name} of the selected source. Seeded with an SMA when required.`,
    params: [lengthParam(defaultLen), sourceParam()],
    plots: [{ key: "ma", label: name, type: "line", color }],
    compute(candles, params) {
      return { plots: { ma: fn(src(candles, params), num(params, "length", defaultLen)) } };
    },
  };
}

export const INDICATORS: IndicatorDef[] = [
  // ── Moving averages ────────────────────────────────────────────────────────
  maLine("ema", "EMA", ema, 20, COLORS.blue),
  maLine("sma", "SMA", sma, 20, COLORS.amber),
  maLine("wma", "WMA", wma, 20, COLORS.violet),
  maLine("hma", "HMA", hma, 20, COLORS.teal),
  maLine("rma", "RMA", rma, 14, COLORS.slate),
  maLine("dema", "DEMA", dema, 20, COLORS.pink),
  maLine("tema", "TEMA", tema, 20, COLORS.orange),
  {
    id: "vwma",
    name: "VWMA",
    short: "VWMA",
    category: "Moving Averages",
    placement: "overlay",
    description: "Volume-weighted moving average.",
    params: [lengthParam(20)],
    plots: [{ key: "ma", label: "VWMA", type: "line", color: COLORS.cyan }],
    compute: (candles, p) => ({ plots: { ma: vwma(candles, num(p, "length", 20)) } }),
  },
  {
    id: "maribbon",
    name: "MA Ribbon",
    short: "Ribbon",
    category: "Trend",
    placement: "overlay",
    description: "Six EMAs from fast to slow for trend alignment.",
    params: [lengthParam(8, "Start length"), { key: "step", label: "Step", type: "number", default: 8, min: 1, max: 100 }],
    plots: [0, 1, 2, 3, 4, 5].map((i) => ({
      key: `r${i}`,
      label: `EMA ${i + 1}`,
      type: "line" as const,
      color: [COLORS.blue, COLORS.cyan, COLORS.teal, COLORS.green, COLORS.amber, COLORS.violet][i],
    })),
    compute(candles, p) {
      const close = candles.map((c) => c.c);
      const start = num(p, "length", 8);
      const step = num(p, "step", 8);
      const plots: Record<string, Series> = {};
      for (let i = 0; i < 6; i++) plots[`r${i}`] = ema(close, start + step * i);
      return { plots };
    },
  },

  // ── Trend ─────────────────────────────────────────────────────────────────
  {
    id: "supertrend",
    name: "Supertrend",
    short: "ST",
    category: "Trend",
    placement: "overlay",
    description: "ATR-based trailing trend line that flips with price.",
    params: [lengthParam(10, "ATR length", 1, 200), { key: "mult", label: "Multiplier", type: "number", default: 3, min: 0.1, max: 20, step: 0.1 }],
    plots: [{ key: "supertrend", label: "Supertrend", type: "line", color: COLORS.green }],
    compute(candles, p) {
      const r = supertrend(candles, num(p, "length", 10), num(p, "mult", 3));
      return { plots: { supertrend: r.supertrend } };
    },
  },
  {
    id: "ichimoku",
    name: "Ichimoku Cloud",
    short: "Ichimoku",
    category: "Trend",
    placement: "overlay",
    description: "Tenkan, Kijun, Senkou A/B and Chikou span.",
    params: [
      { key: "conv", label: "Conversion", type: "number", default: 9, min: 1, max: 200 },
      { key: "base", label: "Base", type: "number", default: 26, min: 1, max: 200 },
      { key: "spanB", label: "Span B", type: "number", default: 52, min: 1, max: 400 },
    ],
    plots: [
      { key: "tenkan", label: "Tenkan", type: "line", color: COLORS.cyan },
      { key: "kijun", label: "Kijun", type: "line", color: COLORS.red },
      { key: "senkouA", label: "Senkou A", type: "line", color: COLORS.green },
      { key: "senkouB", label: "Senkou B", type: "line", color: COLORS.orange },
      { key: "chikou", label: "Chikou", type: "line", color: COLORS.violet, dashed: true },
    ],
    compute(candles, p) {
      const r = ichimoku(candles, num(p, "conv", 9), num(p, "base", 26), num(p, "spanB", 52));
      return { plots: { tenkan: r.tenkan, kijun: r.kijun, senkouA: r.senkouA, senkouB: r.senkouB, chikou: r.chikou } };
    },
  },
  {
    id: "adx",
    name: "ADX / DMI",
    short: "ADX",
    category: "Trend",
    placement: "pane",
    description: "Trend strength with directional movement.",
    params: [lengthParam(14, "Length", 1, 200)],
    plots: [
      { key: "adx", label: "ADX", type: "line", color: COLORS.amber, levels: [{ value: 25, color: "#475569", label: "25" }] },
      { key: "plusDI", label: "+DI", type: "line", color: COLORS.green },
      { key: "minusDI", label: "-DI", type: "line", color: COLORS.red },
    ],
    compute(candles, p) {
      const r = adxMath(candles, num(p, "length", 14));
      return { plots: { adx: r.adx, plusDI: r.plusDI, minusDI: r.minusDI } };
    },
  },
  {
    id: "aroon",
    name: "Aroon",
    short: "Aroon",
    category: "Trend",
    placement: "pane",
    description: "Bars since the highest high / lowest low.",
    params: [lengthParam(14)],
    plots: [
      { key: "up", label: "Aroon Up", type: "line", color: COLORS.green },
      { key: "down", label: "Aroon Down", type: "line", color: COLORS.red },
    ],
    compute(candles, p) {
      const r = aroonMath(candles, num(p, "length", 14));
      return { plots: { up: r.up, down: r.down } };
    },
  },
  {
    id: "psar",
    name: "Parabolic SAR",
    short: "PSAR",
    category: "Trend",
    placement: "overlay",
    description: "Wilder's stop-and-reverse dots.",
    params: [
      { key: "step", label: "Start", type: "number", default: 0.02, min: 0.001, max: 1, step: 0.001 },
      { key: "max", label: "Max", type: "number", default: 0.2, min: 0.01, max: 1, step: 0.01 },
    ],
    plots: [{ key: "psar", label: "PSAR", type: "line", color: COLORS.amber }],
    compute(candles, p) {
      return { plots: { psar: psar(candles, num(p, "step", 0.02), num(p, "max", 0.2)) } };
    },
  },
  {
    id: "donchian",
    name: "Donchian Channels",
    short: "Donchian",
    category: "Trend",
    placement: "overlay",
    description: "Rolling highest high / lowest low channel.",
    params: [lengthParam(20)],
    plots: [
      { key: "upper", label: "Upper", type: "line", color: COLORS.teal },
      { key: "mid", label: "Middle", type: "line", color: COLORS.slate, dashed: true },
      { key: "lower", label: "Lower", type: "line", color: COLORS.teal },
    ],
    compute(candles, p) {
      return { plots: donchian(candles, num(p, "length", 20)) };
    },
  },

  // ── Momentum ──────────────────────────────────────────────────────────────
  {
    id: "rsi",
    name: "RSI",
    short: "RSI",
    category: "Momentum",
    placement: "pane",
    description: "Wilder relative strength index (0–100).",
    params: [lengthParam(14)],
    plots: [
      {
        key: "rsi",
        label: "RSI",
        type: "line",
        color: COLORS.violet,
        levels: [
          { value: 70, color: "#475569", label: "70" },
          { value: 30, color: "#475569", label: "30" },
          { value: 50, color: "#334155" },
        ],
      },
    ],
    compute(candles, p) {
      return { plots: { rsi: rsiMath(candles.map((c) => c.c), num(p, "length", 14)) } };
    },
  },
  {
    id: "macd",
    name: "MACD",
    short: "MACD",
    category: "Momentum",
    placement: "pane",
    description: "EMA(12) − EMA(26) with a 9-period signal line.",
    params: [
      { key: "fast", label: "Fast", type: "number", default: 12, min: 1, max: 200 },
      { key: "slow", label: "Slow", type: "number", default: 26, min: 1, max: 400 },
      { key: "signal", label: "Signal", type: "number", default: 9, min: 1, max: 100 },
    ],
    plots: [
      { key: "macd", label: "MACD", type: "line", color: COLORS.blue },
      { key: "signal", label: "Signal", type: "line", color: COLORS.orange },
      { key: "hist", label: "Histogram", type: "histogram", color: COLORS.teal },
    ],
    compute(candles, p) {
      const r = macdMath(candles.map((c) => c.c), num(p, "fast", 12), num(p, "slow", 26), num(p, "signal", 9));
      return { plots: { macd: r.line, signal: r.signal, hist: r.hist } };
    },
  },
  {
    id: "stoch",
    name: "Stochastic",
    short: "Stoch",
    category: "Momentum",
    placement: "pane",
    description: "Stochastic oscillator with smoothed %K and %D.",
    params: [
      { key: "k", label: "%K length", type: "number", default: 14, min: 1, max: 200 },
      { key: "d", label: "%D length", type: "number", default: 3, min: 1, max: 100 },
      { key: "smooth", label: "Smooth", type: "number", default: 3, min: 1, max: 100 },
    ],
    plots: [
      { key: "k", label: "%K", type: "line", color: COLORS.cyan, levels: [{ value: 80, color: "#475569", label: "80" }, { value: 20, color: "#475569", label: "20" }] },
      { key: "d", label: "%D", type: "line", color: COLORS.orange },
    ],
    compute(candles, p) {
      const r = stochMath(candles, num(p, "k", 14), num(p, "d", 3), num(p, "smooth", 3));
      return { plots: { k: r.k, d: r.d } };
    },
  },
  {
    id: "stochrsi",
    name: "Stochastic RSI",
    short: "StochRSI",
    category: "Momentum",
    placement: "pane",
    description: "Stochastic applied to RSI.",
    params: [
      { key: "length", label: "RSI length", type: "number", default: 14, min: 1, max: 200 },
      { key: "stoch", label: "Stoch length", type: "number", default: 14, min: 1, max: 200 },
      { key: "k", label: "%K", type: "number", default: 3, min: 1, max: 50 },
      { key: "d", label: "%D", type: "number", default: 3, min: 1, max: 50 },
    ],
    plots: [
      { key: "k", label: "%K", type: "line", color: COLORS.violet, levels: [{ value: 80, color: "#475569" }, { value: 20, color: "#475569" }] },
      { key: "d", label: "%D", type: "line", color: COLORS.amber },
    ],
    compute(candles, p) {
      const r = stochRsiMath(candles.map((c) => c.c), num(p, "length", 14), num(p, "stoch", 14), num(p, "k", 3), num(p, "d", 3));
      return { plots: { k: r.k, d: r.d } };
    },
  },
  {
    id: "cci",
    name: "CCI",
    short: "CCI",
    category: "Momentum",
    placement: "pane",
    description: "Commodity channel index.",
    params: [lengthParam(20)],
    plots: [{ key: "cci", label: "CCI", type: "line", color: COLORS.pink, levels: [{ value: 100, color: "#475569" }, { value: -100, color: "#475569" }] }],
    compute: (candles, p) => ({ plots: { cci: cciMath(candles, num(p, "length", 20)) } }),
  },
  {
    id: "roc",
    name: "ROC",
    short: "ROC",
    category: "Momentum",
    placement: "pane",
    description: "Rate of change over N bars (%).",
    params: [lengthParam(9)],
    plots: [{ key: "roc", label: "ROC", type: "line", color: COLORS.teal }],
    compute: (candles, p) => ({ plots: { roc: rocMath(candles.map((c) => c.c), num(p, "length", 9)) } }),
  },
  {
    id: "momentum",
    name: "Momentum",
    short: "Mom",
    category: "Momentum",
    placement: "pane",
    description: "Close − close N bars ago.",
    params: [lengthParam(10)],
    plots: [{ key: "mom", label: "Momentum", type: "line", color: COLORS.orange }],
    compute: (candles, p) => ({ plots: { mom: momentumMath(candles.map((c) => c.c), num(p, "length", 10)) } }),
  },
  {
    id: "williamsr",
    name: "Williams %R",
    short: "%R",
    category: "Momentum",
    placement: "pane",
    description: "Williams percent range (−100…0).",
    params: [lengthParam(14)],
    plots: [{ key: "wr", label: "%R", type: "line", color: COLORS.cyan, levels: [{ value: -20, color: "#475569" }, { value: -80, color: "#475569" }] }],
    compute: (candles, p) => ({ plots: { wr: williamsR(candles, num(p, "length", 14)) } }),
  },

  // ── Volatility ────────────────────────────────────────────────────────────
  {
    id: "atr",
    name: "ATR",
    short: "ATR",
    category: "Volatility",
    placement: "pane",
    description: "Average true range (Wilder).",
    params: [lengthParam(14)],
    plots: [{ key: "atr", label: "ATR", type: "line", color: COLORS.amber }],
    compute: (candles, p) => ({ plots: { atr: atr(candles, num(p, "length", 14)) } }),
  },
  {
    id: "bollinger",
    name: "Bollinger Bands",
    short: "BB",
    category: "Volatility",
    placement: "overlay",
    description: "SMA with ±N standard deviation bands.",
    params: [lengthParam(20), { key: "mult", label: "Std dev", type: "number", default: 2, min: 0.1, max: 10, step: 0.1 }],
    plots: [
      { key: "upper", label: "Upper", type: "line", color: COLORS.blue },
      { key: "mid", label: "Basis", type: "line", color: COLORS.amber, dashed: true },
      { key: "lower", label: "Lower", type: "line", color: COLORS.blue },
    ],
    compute(candles, p) {
      const r = bollinger(candles.map((c) => c.c), num(p, "length", 20), num(p, "mult", 2));
      return { plots: r };
    },
  },
  {
    id: "keltner",
    name: "Keltner Channels",
    short: "Keltner",
    category: "Volatility",
    placement: "overlay",
    description: "EMA basis with ATR bands.",
    params: [
      lengthParam(20, "EMA length"),
      { key: "mult", label: "ATR mult", type: "number", default: 2, min: 0.1, max: 10, step: 0.1 },
      { key: "atrLength", label: "ATR length", type: "number", default: 10, min: 1, max: 200 },
    ],
    plots: [
      { key: "upper", label: "Upper", type: "line", color: COLORS.violet },
      { key: "mid", label: "Basis", type: "line", color: COLORS.slate, dashed: true },
      { key: "lower", label: "Lower", type: "line", color: COLORS.violet },
    ],
    compute(candles, p) {
      return { plots: keltner(candles, num(p, "length", 20), num(p, "mult", 2), num(p, "atrLength", 10)) };
    },
  },
  {
    id: "stddev",
    name: "Standard Deviation",
    short: "StDev",
    category: "Volatility",
    placement: "pane",
    description: "Rolling standard deviation of close.",
    params: [lengthParam(20)],
    plots: [{ key: "sd", label: "StDev", type: "line", color: COLORS.slate }],
    compute: (candles, p) => ({ plots: { sd: stdev(candles.map((c) => c.c), num(p, "length", 20)) } }),
  },
  {
    id: "histvol",
    name: "Historical Volatility",
    short: "HV",
    category: "Volatility",
    placement: "pane",
    description: "Annualised volatility of log returns (%).",
    params: [lengthParam(20), { key: "annual", label: "Periods/yr", type: "number", default: 365, min: 1, max: 1000 }],
    plots: [{ key: "hv", label: "HV %", type: "line", color: COLORS.orange }],
    compute: (candles, p) => ({
      plots: { hv: historicalVolatility(candles.map((c) => c.c), num(p, "length", 20), num(p, "annual", 365)) },
    }),
  },
  {
    id: "avgrange",
    name: "Average Range",
    short: "AvgRange",
    category: "Volatility",
    placement: "pane",
    description: "Average high-low range.",
    params: [lengthParam(14)],
    plots: [{ key: "ar", label: "Avg range", type: "line", color: COLORS.teal }],
    compute: (candles, p) => ({ plots: { ar: averageRange(candles, num(p, "length", 14)) } }),
  },

  // ── Volume ────────────────────────────────────────────────────────────────
  {
    id: "volume",
    name: "Volume",
    short: "Vol",
    category: "Volume",
    placement: "pane",
    description: "Exchange volume per bar (quote/base units as delivered by the provider).",
    params: [],
    plots: [{ key: "volume", label: "Volume", type: "histogram", color: COLORS.slate }],
    compute: (candles) => ({ plots: { volume: candles.map((c) => c.v) } }),
  },
  {
    id: "vwap",
    name: "VWAP",
    short: "VWAP",
    category: "Volume",
    placement: "overlay",
    description: "Session volume weighted average price (UTC day reset).",
    params: [],
    plots: [{ key: "vwap", label: "VWAP", type: "line", color: COLORS.cyan }],
    compute: (candles) => ({ plots: { vwap: vwapMath(candles, true) } }),
  },
  {
    id: "anchoredvwap",
    name: "Anchored VWAP",
    short: "AVWAP",
    category: "Volume",
    placement: "overlay",
    description: "VWAP anchored N bars back.",
    params: [{ key: "anchor", label: "Bars back", type: "number", default: 100, min: 0, max: 5000 }],
    plots: [{ key: "vwap", label: "Anchored VWAP", type: "line", color: COLORS.teal }],
    compute(candles, p) {
      const back = num(p, "anchor", 100);
      return { plots: { vwap: anchoredVwap(candles, Math.max(0, candles.length - 1 - back)) } };
    },
  },
  {
    id: "obv",
    name: "On Balance Volume",
    short: "OBV",
    category: "Volume",
    placement: "pane",
    description: "Cumulative signed volume.",
    params: [],
    plots: [{ key: "obv", label: "OBV", type: "line", color: COLORS.blue }],
    compute: (candles) => ({ plots: { obv: obv(candles) } }),
  },
  {
    id: "mfi",
    name: "Money Flow Index",
    short: "MFI",
    category: "Volume",
    placement: "pane",
    description: "Volume-weighted RSI.",
    params: [lengthParam(14)],
    plots: [{ key: "mfi", label: "MFI", type: "line", color: COLORS.pink, levels: [{ value: 80, color: "#475569" }, { value: 20, color: "#475569" }] }],
    compute: (candles, p) => ({ plots: { mfi: mfi(candles, num(p, "length", 14)) } }),
  },
  {
    id: "cmf",
    name: "Chaikin Money Flow",
    short: "CMF",
    category: "Volume",
    placement: "pane",
    description: "Accumulation/distribution pressure over N bars.",
    params: [lengthParam(20)],
    plots: [{ key: "cmf", label: "CMF", type: "line", color: COLORS.amber }],
    compute: (candles, p) => ({ plots: { cmf: cmf(candles, num(p, "length", 20)) } }),
  },
  {
    id: "ad",
    name: "Accumulation / Distribution",
    short: "A/D",
    category: "Volume",
    placement: "pane",
    description: "Cumulative money flow volume.",
    params: [],
    plots: [{ key: "ad", label: "A/D", type: "line", color: COLORS.violet }],
    compute: (candles) => ({ plots: { ad: adLine(candles) } }),
  },
  {
    id: "volosc",
    name: "Volume Oscillator",
    short: "VolOsc",
    category: "Volume",
    placement: "pane",
    description: "Fast/slow volume EMA spread (%).",
    params: [
      { key: "fast", label: "Fast", type: "number", default: 5, min: 1, max: 200 },
      { key: "slow", label: "Slow", type: "number", default: 20, min: 2, max: 400 },
    ],
    plots: [{ key: "osc", label: "Volume OSC", type: "histogram", color: COLORS.teal }],
    compute(candles, p) {
      const vols = candles.map((c) => c.v);
      const f = ema(vols, num(p, "fast", 5));
      const s = ema(vols, num(p, "slow", 20));
      return { plots: { osc: f.map((fv, i) => (fv !== null && s[i] !== null && s[i] !== 0 ? ((fv - s[i]!) / s[i]!) * 100 : null)) } };
    },
  },

  // ── Price & levels ────────────────────────────────────────────────────────
  {
    id: "pivots",
    name: "Pivot Points",
    short: "Pivots",
    category: "Price & Levels",
    placement: "overlay",
    description: "Classic floor pivots from the previous UTC day.",
    params: [],
    plots: [],
    compute(candles) {
      const last = candles[candles.length - 1];
      if (!last) return { plots: {} };
      const day = Math.floor(last.t / 86_400_000) - 1;
      const prev = candles.filter((c) => Math.floor(c.t / 86_400_000) === day);
      if (!prev.length) return { plots: {} };
      const high = Math.max(...prev.map((c) => c.h));
      const low = Math.min(...prev.map((c) => c.l));
      const close = prev[prev.length - 1].c;
      const p = classicPivots(high, low, close);
      return {
        plots: {},
        levels: [
          { price: p.r3, label: "R3", color: "#7f1d1d" },
          { price: p.r2, label: "R2", color: "#991b1b" },
          { price: p.r1, label: "R1", color: "#b91c1c" },
          { price: p.pp, label: "PP", color: "#f59e0b" },
          { price: p.s1, label: "S1", color: "#15803d" },
          { price: p.s2, label: "S2", color: "#166534" },
          { price: p.s3, label: "S3", color: "#14532d" },
        ],
      };
    },
  },
  {
    id: "fib",
    name: "Fibonacci Levels",
    short: "Fib",
    category: "Price & Levels",
    placement: "overlay",
    description: "Retracement of the last N bars' swing.",
    params: [{ key: "lookback", label: "Lookback", type: "number", default: 100, min: 5, max: 2000 }],
    plots: [],
    compute(candles, p) {
      const n = Math.min(candles.length, num(p, "lookback", 100));
      const slice = candles.slice(-n);
      if (!slice.length) return { plots: {} };
      const high = Math.max(...slice.map((c) => c.h));
      const low = Math.min(...slice.map((c) => c.l));
      const fromHigh = slice[slice.length - 1].c < (high + low) / 2;
      return {
        plots: {},
        levels: fibRetracement(high, low, fromHigh).map((f) => ({
          price: f.price,
          label: `Fib ${f.label}`,
          color: "#c084fc",
        })),
      };
    },
  },
  {
    id: "prevday",
    name: "Previous Day High/Low",
    short: "PDH/PDL",
    category: "Price & Levels",
    placement: "overlay",
    description: "High, low and close of the previous UTC day.",
    params: [],
    plots: [],
    compute(candles) {
      const last = candles[candles.length - 1];
      if (!last) return { plots: {} };
      const day = Math.floor(last.t / 86_400_000) - 1;
      const prev = candles.filter((c) => Math.floor(c.t / 86_400_000) === day);
      if (!prev.length) return { plots: {} };
      return {
        plots: {},
        levels: [
          { price: Math.max(...prev.map((c) => c.h)), label: "PDH", color: "#22d3ee" },
          { price: prev[prev.length - 1].c, label: "PDC", color: "#94a3b8" },
          { price: Math.min(...prev.map((c) => c.l)), label: "PDL", color: "#22d3ee" },
        ],
      };
    },
  },
  {
    id: "prevweek",
    name: "Previous Week High/Low",
    short: "PWH/PWL",
    category: "Price & Levels",
    placement: "overlay",
    description: "High and low of the previous ISO week.",
    params: [],
    plots: [],
    compute(candles) {
      const weekOf = (t: number) => Math.floor((t + 3 * 86_400_000) / (7 * 86_400_000));
      const last = candles[candles.length - 1];
      if (!last) return { plots: {} };
      const target = weekOf(last.t) - 1;
      const prev = candles.filter((c) => weekOf(c.t) === target);
      if (!prev.length) return { plots: {} };
      return {
        plots: {},
        levels: [
          { price: Math.max(...prev.map((c) => c.h)), label: "PWH", color: "#a78bfa" },
          { price: Math.min(...prev.map((c) => c.l)), label: "PWL", color: "#a78bfa" },
        ],
      };
    },
  },
];

export const INDICATOR_MAP = new Map(INDICATORS.map((i) => [i.id, i]));

export function getIndicator(id: string): IndicatorDef | undefined {
  return INDICATOR_MAP.get(id);
}

export function defaultParams(def: IndicatorDef): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const p of def.params) out[p.key] = p.default;
  return out;
}

/** Volume profile helper exposed to the chart layer. */
export function computeVolumeProfile(candles: Candle[], buckets = 40) {
  const levels = volumeProfile(candles, buckets);
  if (!levels.length) return null;
  const total = levels.reduce((s, l) => s + l.volume, 0);
  const sorted = [...levels].sort((a, b) => b.volume - a.volume);
  const poc = sorted[0];
  let acc = 0;
  const inside = new Set<number>();
  for (const l of sorted) {
    if (acc >= total * 0.7) break;
    acc += l.volume;
    inside.add(l.price);
  }
  const prices = [...inside];
  return {
    levels,
    maxVolume: sorted[0].volume,
    total,
    poc: poc.price,
    vah: prices.length ? Math.max(...prices) : poc.price,
    val: prices.length ? Math.min(...prices) : poc.price,
  };
}

/** Fibonacci extension helper for the drawing engine. */
export { fibonacciExtension, fibRetracement, lastValue, emaOfSeries };
export type { Series };