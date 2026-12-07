import { ALL_INSTRUMENTS } from "./instruments";
import { biquoteInterval, bucketStart, planTimeframe, timeframeSeconds } from "./timeframes";
import type { Candle, FeedStatus } from "./types";

/**
 * BiQuote live data shared by the browser stream (src/lib/client/biquoteHub.ts + useMarketSeries) and tests.
 * Pure functions only: no network, no React.
 *
 * Hub (docs 2026-12-07, checked against the live hub): `Subscribe(symbols)` → `ReceiveTick` on every update (plus
 * one SEED tick per symbol right after Subscribe: the last known quote, also on a closed market) and one
 * `ReceiveSubscriptionState` [{symbol, state: open|closed|unknown, quoteAgeSeconds, seeded}].
 * `SubscribeCandles(symbols, interval)` → `ReceiveCandle` once per CLOSED candle (sent when the first tick of the next
 * window arrives; a window without ticks has no candle). Subscriptions do not survive a reconnect.
 */
export const BIQUOTE_HUB_URL = "https://biquote.io/hubs/tick";

/** Without a new tick for this long while BiQuote calls the market open, the chart says STALE, not LIVE. */
export const BIQUOTE_TICK_STALE_MS = 120_000;

/** Every BiQuote symbol used by the DEVXTRADES catalogue (checked by the connection test against /api/symbols). */
export const BIQUOTE_SYMBOLS: readonly string[] = [
  ...new Set(ALL_INSTRUMENTS.flatMap((i) => i.sources.filter((s) => s.provider === "biquote").map((s) => s.symbol))),
];

export interface BiquoteStreamTick {
  symbol: string;
  bid?: number;
  ask?: number;
  mid?: number;
  high?: number;
  low?: number;
  dayDiffPercent?: number;
  /** ISO 8601 UTC, 1-second resolution. */
  timestamp?: string;
}

export interface BiquoteStreamCandle {
  symbol: string;
  interval: string;
  openTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  tickVolume?: number;
}

export interface BiquoteSubscriptionState {
  symbol: string;
  state: "open" | "closed" | "unknown" | string;
  quoteAgeSeconds: number | null;
  seeded: boolean;
}

export interface BiquoteLiveDescriptor {
  symbol: string;
  timeframe: string;
  /** BiQuote interval subscribed with SubscribeCandles (the native base of the chart timeframe), e.g. "1m", "1d". */
  baseInterval: string;
  /** Chart bar length (bucket for ticks). */
  bucketSeconds: number;
  /** false: the chart timeframe is aggregated from `baseInterval` bars (closed base candles only widen high/low). */
  native: boolean;
}

/** What to stream for a chart served by BiQuote, or null when BiQuote cannot serve the timeframe. */
export function biquoteLiveFor(providerSymbol: string, timeframe: string): BiquoteLiveDescriptor | null {
  const plan = planTimeframe("biquote", timeframe);
  if (!plan || !providerSymbol) return null;
  return {
    symbol: providerSymbol,
    timeframe,
    baseInterval: biquoteInterval(plan.base),
    bucketSeconds: timeframeSeconds(timeframe),
    native: plan.native,
  };
}

/**
 * ISO 8601 with an explicit UTC designator (Z or ±hh:mm) → ms, else null. BiQuote's `time` field uses MetaTrader's
 * "2026.12.07 06:44:26", which V8's Date.parse accepts as LOCAL time (hours off in India): never accepted here.
 */
export function parseUtcIso(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Price (mid, else bid/ask average) and BiQuote's own timestamp of a tick; null when either is missing. */
export function tickPoint(tick: BiquoteStreamTick): { price: number; ts: number } | null {
  const bid = num(tick.bid);
  const ask = num(tick.ask);
  const price = num(tick.mid) ?? (bid !== null && ask !== null ? (bid + ask) / 2 : null);
  const ts = parseUtcIso(tick.timestamp);
  if (price === null || price <= 0 || ts === null) return null;
  return { price, ts };
}

/**
 * Applies one tick to the chart's bars (ascending). The bar is the chart-timeframe bucket of the tick's OWN timestamp
 * (UTC), never the local clock:
 * - same bucket as the newest bar → high/low widen, close = this price (unless the tick is older than one already
 *   applied: out-of-order ticks only widen high/low), tick volume + 1;
 * - a later bucket → a new bar opens at this price;
 * - an older bucket → ignored (REST already has those bars; one tick must never overwrite a whole bar).
 * Returns the same array when nothing changed. No bars yet (history not loaded) → unchanged.
 */
export function applyTick(candles: Candle[], point: { price: number; ts: number }, bucketSeconds: number, newestTickTs: number): Candle[] {
  const last = candles[candles.length - 1];
  if (!last) return candles;
  const t = bucketStart(point.ts, bucketSeconds);
  const p = point.price;
  if (t < last.t) return candles;
  if (t === last.t) {
    const next = candles.slice();
    next[next.length - 1] = {
      t,
      o: last.o,
      h: Math.max(last.h, p),
      l: Math.min(last.l, p),
      c: point.ts >= newestTickTs ? p : last.c,
      v: last.v + 1,
    };
    return next;
  }
  return [...candles, { t, o: p, h: p, l: p, c: p, v: 1 }];
}

/** A ReceiveCandle payload as a candle, or null when its time or prices are invalid (never repaired). */
export function closedCandle(c: BiquoteStreamCandle): Candle | null {
  const t = parseUtcIso(c.openTime);
  const o = num(c.open);
  const h = num(c.high);
  const l = num(c.low);
  const cl = num(c.close);
  if (t === null || o === null || h === null || l === null || cl === null) return null;
  if (h < l || o > h || o < l || cl > h || cl < l) return null;
  return { t, o, h, l, c: cl, v: Math.max(0, num(c.tickVolume) ?? 0) };
}

/**
 * Applies a CLOSED candle from ReceiveCandle. It is the same bar the OHLC endpoint returns, so on a native timeframe
 * it replaces the tick-built bar (or fills a bar that was missed, in time order). On an aggregated timeframe it can
 * only widen the high/low of its bucket (open/close/volume of the bucket come from REST + ticks).
 */
export function applyClosedCandle(candles: Candle[], bar: Candle, desc: Pick<BiquoteLiveDescriptor, "native" | "bucketSeconds">): Candle[] {
  const last = candles[candles.length - 1];
  if (!last) return candles;
  if (desc.native) {
    const idx = candles.findIndex((c) => c.t === bar.t);
    if (idx >= 0) {
      const next = candles.slice();
      next[idx] = bar;
      return next;
    }
    if (bar.t > last.t) return [...candles, bar];
    if (bar.t < candles[0].t) return candles;
    const at = candles.findIndex((c) => c.t > bar.t);
    return [...candles.slice(0, at), bar, ...candles.slice(at)];
  }
  const t = bucketStart(bar.t, desc.bucketSeconds);
  const idx = candles.findIndex((c) => c.t === t);
  if (idx >= 0) {
    const cur = candles[idx];
    if (bar.h <= cur.h && bar.l >= cur.l) return candles;
    const next = candles.slice();
    next[idx] = { ...cur, h: Math.max(cur.h, bar.h), l: Math.min(cur.l, bar.l) };
    return next;
  }
  if (t > last.t) return [...candles, { t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v }];
  return candles;
}

export type BiquoteConnection = "connecting" | "open" | "reconnecting" | "closed" | "error";

/**
 * Feed status of a BiQuote chart while its stream is connected; null = not decided by the stream (not connected,
 * or no tick yet): the REST status, which carries BiQuote's own market state, applies.
 *   subscription "closed"            → closed   (last price, never LIVE)
 *   subscription "unknown"           → unavailable (the hub does not carry the symbol)
 *   REST answered "closed" after the last real tick → closed (the hub reports the state only once, at Subscribe:
 *                                      a market that closes later, e.g. gold's daily break, is learnt over REST)
 *   no real tick for 2 min           → stale
 *   real ticks arriving              → live
 * Seed ticks (the replay of the last quote right after Subscribe) are not counted as ticks: a closed market sends one.
 */
export function biquoteFeedStatus(input: {
  connection: BiquoteConnection | null;
  subscription: string | null;
  /** Local receive time of the newest NON-seed tick. */
  lastTickAt: number | null;
  /** When the stream (re)connected and subscribed. */
  subscribedAt: number | null;
  now: number;
  /** The latest REST answer for this chart (status carries BiQuote's own market state) and when it arrived. */
  rest?: { status: FeedStatus; at: number } | null;
}): { status: FeedStatus; note: string } | null {
  if (input.connection !== "open") return null;
  const closed = { status: "closed" as const, note: "Market closed (BiQuote): showing the last price, not a live one." };
  if (input.subscription === "closed") return closed;
  if (input.subscription === "unknown") return { status: "unavailable", note: "BiQuote's live stream does not carry this symbol." };
  if (input.rest?.status === "closed" && (input.lastTickAt === null || input.lastTickAt < input.rest.at)) return closed;
  const since = input.lastTickAt ?? input.subscribedAt;
  if (since !== null && input.now - since > BIQUOTE_TICK_STALE_MS) {
    return {
      status: "stale",
      note: `No BiQuote tick for ${Math.round((input.now - since) / 1000)} s although the market is reported open: the last price may not be current.`,
    };
  }
  if (input.lastTickAt === null) return null;
  return { status: "live", note: "BiQuote live stream" };
}
