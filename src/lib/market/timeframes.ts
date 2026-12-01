export interface Timeframe {
  id: string;
  label: string;
  seconds: number;
  group: "seconds" | "minutes" | "hours" | "days";
  /** Provider-native support notes. */
  note?: string;
}

/** Every timeframe exposed in the UI. A source must either support it natively or aggregate it. */
export const TIMEFRAMES: Timeframe[] = [
  { id: "1s", label: "1s", seconds: 1, group: "seconds", note: "Binance klines only start at 1m." },
  { id: "5s", label: "5s", seconds: 5, group: "seconds", note: "Derived from 1s trade ticks; not stored historically." },
  { id: "15s", label: "15s", seconds: 15, group: "seconds", note: "Derived from live ticks; not stored historically." },
  { id: "30s", label: "30s", seconds: 30, group: "seconds", note: "Derived from live ticks; not stored historically." },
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

/** Binance interval strings, including the ones we compute client-side. */
export function binanceInterval(id: string): string {
  switch (id) {
    case "1s":
      return "1s";
    case "1m":
    case "3m":
    case "5m":
    case "15m":
    case "30m":
    case "1h":
    case "2h":
    case "4h":
    case "6h":
    case "12h":
    case "1D":
    case "1W":
    case "1M":
      return id;
    case "45m":
      return "45m";
    case "3h":
      return "3h";
    default:
      return "1m";
  }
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

/** Aggregates a candle series into a coarser timeframe (used when a provider lacks native support). */
export function aggregateCandles(candles: Candle[], targetSeconds: number, sourceSeconds: number): Candle[] {
  if (targetSeconds <= sourceSeconds) return candles;
  const bucketMs = targetSeconds * 1000;
  const out: Candle[] = [];
  for (const c of candles) {
    const bucket = Math.floor(c.t / bucketMs) * bucketMs;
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