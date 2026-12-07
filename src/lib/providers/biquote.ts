import { aggregateCandles, biquoteInterval, planTimeframe, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderFreshness, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { BIQUOTE_SYMBOLS, parseUtcIso } from "@/lib/market/biquote";
import { isProviderReady, missingCredentials } from "@/server/credentials";
import { cached } from "./cache";

/**
 * BiQuote (https://biquote.io/docs/, read 2026-12-07): public market data, no key, no signup.
 *
 * - REST, server side (this adapter): `GET /api/{symbol}/ohlc?interval=&limit=` (envelope `{symbol, interval, bars}`,
 *   bars NEWEST-FIRST, `openTime` UTC, the in-progress bar has `isOpen: true`, may return limit+1 bars) and
 *   `GET /api/latest?symbols=A&symbols=B` (one request for many symbols; the param repeats, commas do not work).
 * - Live updates come from the SignalR hub in the browser (src/lib/client/biquoteHub.ts), not from polling here.
 * - Every tick says whether the market is open (`marketState`, `stale`, `quoteAgeSeconds`): a closed market answers
 *   HTTP 200 with its LAST price. That price is labelled MARKET CLOSED / STALE here, never LIVE.
 * - `last` and `volume` are always 0 (broker CFD pricing): prices use `mid`, candle volume is `tickVolume`.
 * - 15,000 requests/min per IP; 429 carries Retry-After. 404 = unknown symbol or not quoted for 7 days; 503 = their
 *   market data store is down.
 */
export const BIQUOTE_BASE = "https://biquote.io";

/** A quote older than this is "stale" even while BiQuote calls the market open (BiQuote's own strict threshold). */
const STALE_AFTER_S = 300;
/** Short shared cache: a burst of identical requests (StrictMode, four charts, watchlist) costs one upstream call. */
const OHLC_TTL_MS = 2_000;
const TICK_TTL_MS = 2_000;
/** Ticks requested within this window go out as ONE /api/latest call. */
const BATCH_WINDOW_MS = 15;
const BATCH_MAX = 40;

export interface BiquoteTick {
  symbol: string;
  bid?: number;
  ask?: number;
  mid?: number;
  spread?: number;
  high?: number;
  low?: number;
  dayDiffPercent?: number;
  /** ISO 8601 UTC. (`time` is MetaTrader's own format and is never parsed.) */
  timestamp?: string;
  marketState?: "open" | "closed" | string;
  stale?: boolean;
  quoteAgeSeconds?: number;
  lastQuoteAt?: string;
}

export interface BiquoteBar {
  openTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  tickVolume?: number;
  isOpen?: boolean;
}

interface BiquoteOhlc {
  symbol?: string;
  interval?: string;
  bars?: BiquoteBar[];
}

export interface BiquoteHealth {
  lastOkAt: number | null;
  lastErrorAt: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  cooldownUntil: number | null;
}

// Shared by every route bundle and dev hot reload: one cooldown / health record per server process.
const g = globalThis as unknown as { __devxBiquote?: BiquoteHealth };
g.__devxBiquote ??= { lastOkAt: null, lastErrorAt: null, lastError: null, consecutiveFailures: 0, cooldownUntil: null };
const health = g.__devxBiquote;

/** REST health as seen by this server (last success / last failure), for Settings and the status page. */
export function biquoteHealth(): BiquoteHealth {
  return { ...health };
}

/** Test hook: forget cooldown and health. */
export function resetBiquoteState(): void {
  Object.assign(health, { lastOkAt: null, lastErrorAt: null, lastError: null, consecutiveFailures: 0, cooldownUntil: null });
  tickCache.clear();
}

function finite(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function clock(ts: number): string {
  return new Date(ts).toISOString().slice(11, 19) + " UTC";
}

function ago(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86_400)} days`;
}

function fail(message: string, code: ProviderError["code"]): never {
  if (code === "NETWORK" || code === "UPSTREAM" || code === "RATE_LIMITED") {
    health.lastErrorAt = Date.now();
    health.lastError = message;
    health.consecutiveFailures += 1;
  }
  throw new ProviderError("biquote", message, code);
}

/** GET a BiQuote REST path. Maps every answer to a ProviderError the app already understands; never retries. */
export async function biquoteGet<T>(pathAndQuery: string, timeoutMs = 9_000): Promise<T> {
  const now = Date.now();
  if (health.cooldownUntil && health.cooldownUntil > now) {
    throw new ProviderError("biquote", `BiQuote rate limit reached; no request is sent until ${clock(health.cooldownUntil)}.`, "RATE_LIMITED");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${BIQUOTE_BASE}${pathAndQuery}`, {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json", "User-Agent": "DEVXTRADES/1.0 (personal use)" },
    });
  } catch (err) {
    const why = controller.signal.aborted ? `no answer within ${timeoutMs / 1000} s` : err instanceof Error ? err.message : String(err);
    fail(`BiQuote is unreachable (${why}).`, "NETWORK");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 429) {
    const retry = finite(res.headers.get("retry-after")) ?? 60;
    health.cooldownUntil = Date.now() + Math.min(300, Math.max(1, retry)) * 1000;
    fail(`BiQuote rate limit (15,000 requests/min per IP) reached; retrying after ${clock(health.cooldownUntil)}.`, "RATE_LIMITED");
  }
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const said = body && typeof body === "object" && typeof (body as { message?: unknown }).message === "string" ? (body as { message: string }).message : text.slice(0, 200);
  if (res.status === 404) fail(`BiQuote: ${said || "not found"} (unknown symbol, or not quoted for over 7 days).`, "BAD_REQUEST");
  if (res.status === 400) fail(`BiQuote rejected the request: ${said || "bad request"}.`, "BAD_REQUEST");
  if (res.status === 503) fail("BiQuote's market data store is unreachable (provider outage, HTTP 503). Try again shortly.", "UPSTREAM");
  if (!res.ok) fail(`BiQuote answered HTTP ${res.status}${said ? `: ${said}` : ""}.`, "UPSTREAM");
  if (body === null || typeof body !== "object") fail("BiQuote answered with something that is not JSON.", "UPSTREAM");
  health.lastOkAt = Date.now();
  health.consecutiveFailures = 0;
  return body as T;
}

/**
 * BiQuote bars (newest-first) → ascending candles. Bars with a missing time or a non-finite / inconsistent price are
 * dropped (never repaired or invented). Volume = tickVolume (price updates; `volume` is always 0 on this feed).
 */
export function parseBiquoteBars(bars: unknown): Candle[] {
  if (!Array.isArray(bars)) return [];
  const byTime = new Map<number, Candle>();
  for (const raw of bars as BiquoteBar[]) {
    if (!raw || typeof raw !== "object") continue;
    const t = parseUtcIso(raw.openTime);
    const o = finite(raw.open);
    const h = finite(raw.high);
    const l = finite(raw.low);
    const c = finite(raw.close);
    if (t === null || o === null || h === null || l === null || c === null) continue;
    if (h < l || o > h || o < l || c > h || c < l) continue;
    // Newest-first input: the first bar seen for a time is the newest copy of it.
    if (byTime.has(t)) continue;
    byTime.set(t, { t, o, h, l, c, v: Math.max(0, finite(raw.tickVolume) ?? 0) });
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

/** Time of the latest price in a tick (lastQuoteAt, else timestamp), ms. */
export function tickTime(tick: BiquoteTick): number | null {
  return parseUtcIso(tick.lastQuoteAt) ?? parseUtcIso(tick.timestamp);
}

/**
 * Not-a-current-price verdict from BiQuote's own fields: closed market → "closed", stale flag or an old quote →
 * "stale". null = BiQuote reports an open market with a fresh quote.
 */
export function tickFreshness(tick: BiquoteTick, now = Date.now()): ProviderFreshness | null {
  const at = tickTime(tick);
  const age = finite(tick.quoteAgeSeconds) ?? (at !== null ? Math.max(0, (now - at) / 1000) : null);
  const when = at !== null ? `${new Date(at).toISOString().replace(".000", "")}${age !== null ? `, ${ago(age)} ago` : ""}` : "an unknown time";
  if (tick.marketState === "closed") {
    return { status: "closed", message: `Market closed: last BiQuote ${tick.symbol} price at ${when}. Not a live price.` };
  }
  if (tick.stale === true || (age !== null && age > STALE_AFTER_S) || at === null) {
    return { status: "stale", message: `BiQuote's last ${tick.symbol} price is from ${when}: stale, not a live price.` };
  }
  return null;
}

// ── /api/latest batching ─────────────────────────────────────────────────────────────────────────────────────────
type Waiter = { resolve: (t: BiquoteTick) => void; reject: (e: unknown) => void };
const tickCache = new Map<string, { tick: BiquoteTick; at: number }>();
let pending = new Map<string, Waiter[]>();
let batchTimer: ReturnType<typeof setTimeout> | null = null;

async function flushBatch(): Promise<void> {
  batchTimer = null;
  const batch = pending;
  pending = new Map();
  const symbols = [...batch.keys()];
  for (let i = 0; i < symbols.length; i += BATCH_MAX) {
    const chunk = symbols.slice(i, i + BATCH_MAX);
    const qs = chunk.map((s) => `symbols=${encodeURIComponent(s)}`).join("&");
    try {
      const data = await biquoteGet<Record<string, BiquoteTick>>(`/api/latest?${qs}`);
      const at = Date.now();
      for (const s of chunk) {
        const tick = data[s];
        const waiters = batch.get(s) ?? [];
        if (tick && typeof tick === "object") {
          tickCache.set(s, { tick, at });
          for (const w of waiters) w.resolve(tick);
        } else {
          // "A symbol that has never quoted is simply absent."
          const err = new ProviderError("biquote", `BiQuote has no quote for ${s} (not carried, or not quoted for over 7 days).`, "BAD_REQUEST");
          for (const w of waiters) w.reject(err);
        }
      }
    } catch (err) {
      for (const s of chunk) for (const w of batch.get(s) ?? []) w.reject(err);
    }
  }
}

/** Latest tick for a symbol: answered from a 2 s cache, otherwise batched with every other symbol asked for now. */
export function latestTick(symbol: string): Promise<BiquoteTick> {
  const hit = tickCache.get(symbol);
  if (hit && Date.now() - hit.at < TICK_TTL_MS) return Promise.resolve(hit.tick);
  return new Promise<BiquoteTick>((resolve, reject) => {
    const list = pending.get(symbol) ?? [];
    list.push({ resolve, reject });
    pending.set(symbol, list);
    if (!batchTimer) batchTimer = setTimeout(() => void flushBatch(), BATCH_WINDOW_MS);
  });
}

export class BiquoteAdapter implements MarketDataAdapter {
  provider: ProviderId = "biquote";
  label = "BiQuote";
  capabilities = {
    instruments: ["forex" as const, "commodity" as const],
    realtime: "websocket" as const,
    historical: ["1m", "5m", "15m", "30m", "1h", "4h", "1D"],
    depth: false,
    requiresCredentials: false,
  };

  isConfigured(): boolean {
    return isProviderReady("biquote");
  }

  missingConfig(): string[] {
    return missingCredentials("biquote");
  }

  async fetchCandles({
    providerSymbol,
    timeframe,
    limit,
    endTime,
  }: {
    providerSymbol: string;
    timeframe: string;
    limit: number;
    endTime?: number;
  }): Promise<{ candles: Candle[]; exchangeTs: number | null; freshness?: ProviderFreshness }> {
    const plan = planTimeframe("biquote", timeframe);
    if (!plan) throw new ProviderError("biquote", `Timeframe ${timeframe} is not available from BiQuote (1m 5m 15m 30m 1h 4h 1d).`, "BAD_REQUEST");
    const perBase = plan.native ? 1 : Math.ceil(timeframeSeconds(timeframe) / timeframeSeconds(plan.base));
    const count = Math.min(1000, Math.max(2, limit * perBase));
    const interval = biquoteInterval(plan.base);
    const params = new URLSearchParams({ interval, limit: String(count) });
    if (endTime) params.set("to", new Date(endTime).toISOString());
    const path = `/api/${encodeURIComponent(providerSymbol)}/ohlc?${params}`;
    const ohlcP = cached(`biquote:ohlc:${path}`, OHLC_TTL_MS, () => biquoteGet<BiquoteOhlc>(path));
    // History pages (endTime) only need the bars. The latest window also needs the market state: a closed market's
    // last bars look exactly like live ones.
    const [ohlcR, tickR] = await Promise.allSettled([ohlcP, endTime ? Promise.resolve(null) : latestTick(providerSymbol)]);
    if (ohlcR.status === "rejected") throw ohlcR.reason;
    let base = parseBiquoteBars(ohlcR.value.bars);
    if (endTime) base = base.filter((c) => c.t <= endTime);
    const candles = (plan.native ? base : aggregateCandles(base, timeframeSeconds(timeframe), timeframeSeconds(plan.base))).slice(-limit);
    const newestBar = base.length ? base[base.length - 1].t : null;
    if (endTime) return { candles, exchangeTs: newestBar };
    if (tickR.status === "rejected" || !tickR.value) {
      const why = tickR.status === "rejected" && tickR.reason instanceof Error ? tickR.reason.message : "no answer";
      return {
        candles,
        exchangeTs: newestBar,
        freshness: { status: "stale", message: `BiQuote did not report whether the ${providerSymbol} market is open (${why}); the newest bar may not be current.` },
      };
    }
    const tick = tickR.value;
    const freshness = tickFreshness(tick) ?? undefined;
    return { candles, exchangeTs: tickTime(tick) ?? newestBar, ...(freshness ? { freshness } : {}) };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const tick = await latestTick(providerSymbol);
    const bid = finite(tick.bid);
    const ask = finite(tick.ask);
    const mid = finite(tick.mid) ?? (bid !== null && ask !== null ? (bid + ask) / 2 : null);
    if (mid === null) throw new ProviderError("biquote", `BiQuote returned no price for ${providerSymbol}.`, "UPSTREAM");
    const freshness = tickFreshness(tick);
    return {
      price: mid,
      bid,
      ask,
      // dayDiffPercent belongs to a session that has ended while the quote is stale: not shown then.
      changePct24h: freshness ? null : finite(tick.dayDiffPercent),
      high24h: finite(tick.high),
      low24h: finite(tick.low),
      volume24h: null,
      exchangeTs: tickTime(tick),
      ...(freshness ? { freshness } : {}),
    };
  }

  /**
   * Connection test (no key): latest gold / silver / EUR/USD quotes in one request, and whether every BiQuote symbol
   * in the DEVXTRADES catalogue is really carried (`/api/symbols?quotedWithinDays=7`) and quoting now (`/api/active`).
   */
  async testConnection(): Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }> {
    const probe = ["XAUUSD", "XAGUSD", "EURUSD"];
    const latest = await biquoteGet<Record<string, BiquoteTick>>(`/api/latest?${probe.map((s) => `symbols=${s}`).join("&")}`);
    const [carriedR, activeR] = await Promise.allSettled([
      biquoteGet<Array<{ name: string; hasData?: boolean }>>("/api/symbols?quotedWithinDays=7"),
      biquoteGet<Array<{ name: string }>>("/api/active"),
    ]);
    const parts = probe.map((s) => {
      const t = latest[s];
      if (!t) return `${s} no quote`;
      const f = tickFreshness(t);
      return `${s} ${t.mid ?? "?"} (${f ? (f.status === "closed" ? "market closed" : "stale") : "open"})`;
    });
    const details: Record<string, unknown> = {
      quotes: Object.fromEntries(probe.map((s) => [s, latest[s] ? { mid: latest[s].mid, marketState: latest[s].marketState ?? null, quoteAgeSeconds: latest[s].quoteAgeSeconds ?? null } : null])),
    };
    let coverage = "";
    if (carriedR.status === "fulfilled" && Array.isArray(carriedR.value)) {
      const carried = new Set(carriedR.value.filter((x) => x && x.hasData !== false).map((x) => x.name));
      const missing = BIQUOTE_SYMBOLS.filter((s) => !carried.has(s));
      const active = activeR.status === "fulfilled" && Array.isArray(activeR.value) ? new Set(activeR.value.map((x) => x.name)) : null;
      const quiet = active ? BIQUOTE_SYMBOLS.filter((s) => carried.has(s) && !active.has(s)) : [];
      details.catalogue = { symbols: BIQUOTE_SYMBOLS.length, missing, notQuotingNow: quiet, activeNow: active?.size ?? null };
      coverage = missing.length
        ? ` ${missing.length} of ${BIQUOTE_SYMBOLS.length} DEVXTRADES symbols are NOT carried: ${missing.join(", ")}.`
        : ` All ${BIQUOTE_SYMBOLS.length} DEVXTRADES symbols are carried${quiet.length ? ` (${quiet.length} not quoting right now: ${quiet.join(", ")})` : ""}.`;
    }
    const ok = probe.some((s) => latest[s] && finite(latest[s].mid) !== null);
    return { ok, message: `${ok ? "Reachable, no key needed." : "Reachable, but no prices came back."} ${parts.join(" · ")}.${coverage}`, details };
  }
}

export const biquote = new BiquoteAdapter();
