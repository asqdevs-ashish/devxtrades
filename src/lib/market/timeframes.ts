export interface Timeframe {
  id: string;
  label: string;
  seconds: number;
  group: "seconds" | "minutes" | "hours" | "days";
  /** Provider-native support notes. */
  note?: string;
}

/** Every timeframe exposed in the UI. A source must either support it natively or aggregate it exactly. */
export const TIMEFRAMES: Timeframe[] = [
  { id: "1s", label: "1s", seconds: 1, group: "seconds", note: "Native on Binance spot (1s klines) only." },
  { id: "5s", label: "5s", seconds: 5, group: "seconds", note: "Binance spot: aggregated from 1s klines. OANDA: native S5." },
  { id: "15s", label: "15s", seconds: 15, group: "seconds", note: "Binance spot: aggregated from 1s klines. OANDA: native S15." },
  { id: "30s", label: "30s", seconds: 30, group: "seconds", note: "Binance spot: aggregated from 1s klines. OANDA: native S30." },
  { id: "1m", label: "1m", seconds: 60, group: "minutes" },
  { id: "3m", label: "3m", seconds: 180, group: "minutes" },
  { id: "5m", label: "5m", seconds: 300, group: "minutes" },
  { id: "15m", label: "15m", seconds: 900, group: "minutes" },
  { id: "30m", label: "30m", seconds: 1800, group: "minutes" },
  { id: "45m", label: "45m", seconds: 2700, group: "minutes" },
  { id: "1h", label: "1H", seconds: 3600, group: "hours" },
  { id: "2h", label: "2H", seconds: 7200, group: "hours" },
  { id: "3h", label: "3H", seconds: 10800, group: "hours" },
  { id: "4h", label: "4H", seconds: 14400, group: "hours" },
  { id: "6h", label: "6H", seconds: 21600, group: "hours" },
  { id: "12h", label: "12H", seconds: 43200, group: "hours" },
  { id: "1D", label: "D", seconds: 86400, group: "days" },
  { id: "1W", label: "W", seconds: 604800, group: "days" },
  { id: "1M", label: "M", seconds: 2592000, group: "days" },
];

export const DEFAULT_TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1D", "1W"];

export function getTimeframe(id: string): Timeframe | undefined {
  return TIMEFRAMES.find((t) => t.id === id);
}

export function timeframeSeconds(id: string): number {
  return getTimeframe(id)?.seconds ?? 60;
}

/**
 * Native interval lists per provider (verified against official docs / live requests 2026-12-01).
 * Binance spot has NO 45m or 3h interval (API answers -1120 "Invalid interval"); futures have no 1s.
 */
export const NATIVE_TIMEFRAMES: Record<string, string[]> = {
  binance: ["1s", "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1D", "1W", "1M"],
  "binance-futures": ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1D", "1W", "1M"],
  "binance-coinm": ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1D", "1W", "1M"],
  coinbase: ["1m", "5m", "15m", "1h", "6h", "1D"],
  kraken: ["1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"],
  oanda: ["5s", "15s", "30s", "1m", "5m", "15m", "30m", "1h", "2h", "3h", "4h", "6h", "12h", "1D", "1W", "1M"],
  twelvedata: ["1m", "5m", "15m", "30m", "45m", "1h", "2h", "4h", "1D", "1W", "1M"],
  alphavantage: ["1D", "1W", "1M"],
  frankfurter: ["1D"],
  // BiQuote /api/{symbol}/ohlc and SubscribeCandles: 1m 5m 15m 30m 1h 4h 1d (400 "Invalid interval" otherwise, checked
  // 2026-12-07). Other chart timeframes are aggregated exactly from these.
  biquote: ["1m", "5m", "15m", "30m", "1h", "4h", "1D"],
  demo: TIMEFRAMES.map((t) => t.id),
};

/**
 * Plan how to serve `timeframe` from a provider: natively, or by aggregating the largest native interval that
 * divides it exactly. 1W/1M are only aggregated from 1D (calendar buckets). Returns null when impossible.
 */
export function planTimeframe(provider: string, timeframe: string): { base: string; native: boolean } | null {
  const natives = NATIVE_TIMEFRAMES[provider];
  if (!natives) return { base: timeframe, native: true };
  if (natives.includes(timeframe)) return { base: timeframe, native: true };
  const target = timeframeSeconds(timeframe);
  if (timeframe === "1W" || timeframe === "1M") {
    return natives.includes("1D") ? { base: "1D", native: false } : null;
  }
  const candidates = natives
    .filter((id) => id !== "1W" && id !== "1M")
    .map((id) => ({ id, s: timeframeSeconds(id) }))
    .filter(({ s }) => s < target && target % s === 0)
    .sort((a, b) => b.s - a.s);
  return candidates.length ? { base: candidates[0].id, native: false } : null;
}

/** Every UI timeframe a provider can honestly serve (native or exact aggregation). */
export function supportedTimeframes(provider: string): string[] {
  return TIMEFRAMES.map((t) => t.id).filter((id) => planTimeframe(provider, id) !== null);
}

/** Binance REST/WS interval string for a native timeframe id. */
export function binanceInterval(id: string): string {
  const map: Record<string, string> = { "1D": "1d", "1W": "1w", "1M": "1M" };
  return map[id] ?? id;
}

/** Twelve Data interval strings. */
export function twelveDataInterval(id: string): string {
  const map: Record<string, string> = {
    "1m": "1min",
    "5m": "5min",
    "15m": "15min",
    "30m": "30min",
    "45m": "45min",
    "1h": "1h",
    "2h": "2h",
    "4h": "4h",
    "1D": "1day",
    "1W": "1week",
    "1M": "1month",
  };
  return map[id] ?? "1h";
}

/** BiQuote interval strings (REST `interval` and SignalR SubscribeCandles). */
export function biquoteInterval(id: string): string {
  return id === "1D" ? "1d" : id;
}

/**
 * BiQuote keeps a rolling window per interval, not an archive (docs, verified 2026-12-07): the newest 300 bars on 1m,
 * 288 on 5m, 192 on 15m/30m, 168 on 1h, 180 on 4h and 500 on 1d, plus the bar that is still open.
 */
export const BIQUOTE_WINDOW: Record<string, number> = { "1m": 300, "5m": 288, "15m": 192, "30m": 192, "1h": 168, "4h": 180, "1D": 500 };

/** OANDA granularity strings. */
export function oandaGranularity(id: string): string {
  const map: Record<string, string> = {
    "5s": "S5",
    "15s": "S15",
    "30s": "S30",
    "1m": "M1",
    "5m": "M5",
    "15m": "M15",
    "30m": "M30",
    "1h": "H1",
    "2h": "H2",
    "3h": "H3",
    "4h": "H4",
    "6h": "H6",
    "12h": "H12",
    "1D": "D",
    "1W": "W",
    "1M": "M",
  };
  return map[id] ?? "H1";
}

/** UTC bucket start. Weekly buckets start Monday 00:00 UTC, monthly buckets on the 1st (calendar months). */
export function bucketStart(t: number, targetSeconds: number): number {
  if (targetSeconds === 604800) {
    const d = new Date(t);
    const sinceMonday = (d.getUTCDay() + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday);
  }
  if (targetSeconds === 2592000) {
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  const bucketMs = targetSeconds * 1000;
  return Math.floor(t / bucketMs) * bucketMs;
}

/**
 * Aggregates a candle series into a coarser timeframe. Returns the input unchanged when the target is not
 * coarser — callers must use planTimeframe() first so bars are never mislabelled.
 */
export function aggregateCandles(candles: Candle[], targetSeconds: number, sourceSeconds: number): Candle[] {
  if (targetSeconds <= sourceSeconds) return candles;
  const out: Candle[] = [];
  for (const c of candles) {
    const bucket = bucketStart(c.t, targetSeconds);
    const last = out[out.length - 1];
    if (last && last.t === bucket) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      last.c = c.c;
      last.v += c.v;
    } else {
      out.push({ t: bucket, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v });
    }
  }
  return out;
}

import type { Candle } from "./types";