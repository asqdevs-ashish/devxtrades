import { getInstrument } from "@/lib/market/instruments";

/** Binance WebSocket stream descriptors for the browser client (public, keyless streams). */

export interface LiveStream {
  url: string;
  provider: "binance" | "binance-futures";
  /** Stream names we subscribed to, kept for duplicate/gap diagnostics. */
  streams: string[];
}

const SPOT_WS = "wss://stream.binance.com:9443/stream";
const FUTURES_WS = "wss://fstream.binance.com/stream";

export function liveStreamFor(instrumentId: string, timeframe: string): LiveStream | null {
  const instrument = getInstrument(instrumentId);
  if (!instrument) return null;
  const source = instrument.sources[0];
  if (!source) return null;
  const symbol = source.symbol.toLowerCase();
  if (source.provider === "binance") {
    const streams = [`${symbol}@kline_${binanceWsInterval(timeframe)}`, `${symbol}@bookTicker`];
    return { url: `${SPOT_WS}?streams=${streams.join("/")}`, provider: "binance", streams };
  }
  if (source.provider === "binance-futures") {
    const streams = [`${symbol}@kline_${binanceWsInterval(timeframe)}`, `${symbol}@bookTicker`];
    return { url: `${FUTURES_WS}?streams=${streams.join("/")}`, provider: "binance-futures", streams };
  }
  return null;
}

function binanceWsInterval(tf: string): string {
  const map: Record<string, string> = {
    "1s": "1s",
    "1m": "1m",
    "3m": "3m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "45m": "45m",
    "1h": "1h",
    "2h": "2h",
    "3h": "3h",
    "4h": "4h",
    "6h": "6h",
    "12h": "12h",
    "1D": "1d",
    "1W": "1w",
    "1M": "1M",
  };
  return map[tf] ?? "1m";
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