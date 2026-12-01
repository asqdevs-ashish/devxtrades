import { getInstrument } from "@/lib/market/instruments";
import { binanceInterval, planTimeframe, timeframeSeconds } from "@/lib/market/timeframes";

/** Binance WebSocket stream descriptors for the browser client (public, keyless streams). */

export interface LiveStream {
  url: string;
  provider: "binance" | "binance-futures" | "binance-coinm";
  /** Stream names we subscribed to, kept for duplicate/gap diagnostics. */
  streams: string[];
  /** Kline interval actually subscribed (the native base for aggregated timeframes). */
  baseInterval: string;
  /** Set when the chart timeframe is aggregated client-side from `baseInterval` klines. */
  bucketSeconds: number | null;
  /** COIN-M klines report contracts in `v`; base-asset volume is in `q`. */
  volumeField: "v" | "q";
  /** Separate socket for the book ticker when the venue splits stream routes (USD-M futures). */
  bookUrl?: string;
}

/**
 * Observed 2026-12-01: Binance USD-M futures no longer push klines on the legacy fstream `/stream` route; klines
 * arrive on `/market/stream` and book tickers on `/public/stream`. Spot and COIN-M still use `/stream`.
 */
const WS_BASE: Record<LiveStream["provider"], string> = {
  binance: "wss://stream.binance.com:9443/stream",
  "binance-futures": "wss://fstream.binance.com/market/stream",
  "binance-coinm": "wss://dstream.binance.com/stream",
};
const USDM_BOOK_BASE = "wss://fstream.binance.com/public/stream";

export function liveStreamFor(instrumentId: string, timeframe: string): LiveStream | null {
  const instrument = getInstrument(instrumentId);
  const source = instrument?.sources[0];
  if (!source) return null;
  const provider = source.provider;
  if (provider !== "binance" && provider !== "binance-futures" && provider !== "binance-coinm") return null;
  const plan = planTimeframe(provider, timeframe);
  if (!plan) return null;
  const symbol = source.symbol.toLowerCase();
  const interval = binanceInterval(plan.base);
  const kline = `${symbol}@kline_${interval}`;
  const book = `${symbol}@bookTicker`;
  const split = provider === "binance-futures";
  const streams = [kline, book];
  return {
    url: `${WS_BASE[provider]}?streams=${split ? kline : streams.join("/")}`,
    bookUrl: split ? `${USDM_BOOK_BASE}?streams=${book}` : undefined,
    provider,
    streams,
    baseInterval: plan.base,
    bucketSeconds: plan.native ? null : timeframeSeconds(timeframe),
    volumeField: provider === "binance-coinm" ? "q" : "v",
  };
}

/** Binance combined-stream message shape we actually consume. */
export interface BinanceCombinedMessage {
  stream?: string;
  data?: {
    e?: string;
    E?: number;
    s?: string;
    k?: {
      t: number;
      T: number;
      s: string;
      i: string;
      o: string;
      c: string;
      h: string;
      l: string;
      v: string;
      x: boolean;
      q?: string;
    };
    b?: string;
    a?: string;
    B?: string;
    A?: string;
  };
}