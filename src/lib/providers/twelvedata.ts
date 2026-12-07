import { aggregateCandles, planTimeframe, twelveDataInterval, timeframeSeconds } from "@/lib/market/timeframes";
import type { AdapterCandles, AdapterQuote, Candle, Degraded, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { credential, getProviderConfig, isProviderReady, markProviderSuccess, missingCredentials, setProviderOption } from "@/server/credentials";
import { readCandleCache, writeCandleCache } from "@/server/candleCache";
import {
  isDeferred,
  nextMinuteBoundary,
  nextUtcMidnight,
  noteUpstreamCredits,
  noteUpstreamDailyUsage,
  noteUpstreamRateLimit,
  reserveRequest,
  startCooldown,
  type RequestPriority,
} from "@/server/usage";
import { num } from "./http";

const BASE = "https://api.twelvedata.com";
const TIMEOUT_MS = 9_000;

/**
 * Twelve Data Basic: 8 API credits per minute, 800 per day; /quote, /price, /time_series and /api_usage cost
 * 1 credit per symbol (https://twelvedata.com/pricing, https://twelvedata.com/docs). Everything below exists to
 * spend as few of those as possible without ever presenting old or failed data as current:
 *
 *  - ONE gateway (`request`) for every call: identical requests in flight share one upstream request; the budget
 *    is reserved before the network is touched; there are NO automatic retries; `api-credits-used` /
 *    `api-credits-left` are recorded; a 429 starts a cooldown until the provider's reset (next minute, or 00:00 UTC
 *    for the daily limit) during which nothing is sent.
 *  - Candles are cached per symbol + native interval (memory + SQLite candle_cache), for less than one bar of that
 *    interval. Every chart, timeframe aggregate, alert check and provenance probe of the same symbol/interval shares
 *    that cache. Paging back in history uses `end_date`, so each page is fetched once.
 *  - Quotes are cached per symbol for 50 s, and are low priority: they never use the last 2 credits of a minute.
 *  - When a refresh is not possible, the last REAL response may be returned with its original timestamps and an
 *    explicit DELAYED / RATE LIMITED status — never as LIVE; with nothing cached the error is returned unchanged.
 */

type ErrorBody = { status?: string; code?: number; message?: string };

type TimeSeriesResponse = ErrorBody & {
  meta?: { exchange_timezone?: string };
  values?: Array<{ datetime: string; open: string; high: string; low: string; close: string; volume?: string }>;
};

type QuoteResponse = ErrorBody & {
  symbol?: string;
  close?: string;
  change?: string;
  percent_change?: string;
  high?: string;
  low?: string;
  volume?: string;
  /** Open time of the bar of the requested interval (default 1day → today's 00:00). */
  timestamp?: number;
  /** Time of the last minute candle: the age of the price itself. */
  last_quote_at?: number;
};

type UsageResponse = ErrorBody & {
  current_usage?: number;
  plan_limit?: number;
  daily_usage?: number;
  plan_daily_limit?: number;
  plan_category?: string;
};

/** Cache lifetime per native interval: a little under one bar, and never more than ~1 hour. */
const CANDLE_TTL_MS: Record<string, number> = {
  "1min": 50_000,
  "5min": 110_000,
  "15min": 170_000,
  "30min": 290_000,
  "45min": 290_000,
  "1h": 290_000,
  "2h": 590_000,
  "4h": 590_000,
  "1day": 1_790_000,
  "1week": 3_590_000,
  "1month": 3_590_000,
};
/** Bars requested per refresh (credit cost does not depend on size, so fetch enough for every consumer at once). */
const MIN_WINDOW = 1000;
const QUOTE_TTL_MS = 50_000;
/** A cached real quote may be shown (labelled DELAYED / RATE LIMITED) for at most this long. */
const QUOTE_STALE_MAX_MS = 10 * 60_000;
const PAGE_TTL_MS = 30 * 60_000;

interface CandleEntry {
  candles: Candle[];
  exchangeTs: number | null;
  fetchedAt: number;
  /** outputsize that was requested; fewer bars than this means the provider has no more. */
  requested: number;
}

interface TdState {
  inflight: Map<string, Promise<unknown>>;
  candleInflight: Map<string, { size: number; promise: Promise<CandleEntry> }>;
  candles: Map<string, CandleEntry>;
  pages: Map<string, CandleEntry>;
  quotes: Map<string, { quote: QuotePayload; fetchedAt: number }>;
}

// On globalThis: one cache and one set of in-flight requests per server process (shared by all routes, survives
// dev hot reloads).
const g = globalThis as unknown as { __devxTwelveData?: TdState };
g.__devxTwelveData ??= { inflight: new Map(), candleInflight: new Map(), candles: new Map(), pages: new Map(), quotes: new Map() };
const state = g.__devxTwelveData;

/** Test helper: drop in-memory caches (the SQLite candle cache is untouched). */
export function resetTwelveDataCache(): void {
  state.inflight.clear();
  state.candleInflight.clear();
  state.candles.clear();
  state.pages.clear();
  state.quotes.clear();
}

export interface TwelveDataPlan {
  /** Lower-case plan_category from /api_usage (basic, grow, pro, …), or "basic" when never checked. */
  plan: string;
  /** test: reported by Settings → Test connection; default: never checked (Basic assumed); invalid: the stored value is unusable. */
  source: "test" | "default" | "invalid";
  checkedAt: number | null;
  /** Whether this plan includes commodities (XAU/USD, XAG/USD). Only a recognised paid plan says yes. */
  commodities: boolean;
  /** Why the stored plan was not trusted (invalid / unrecognised value). */
  note?: string;
}

/** Twelve Data plan categories. Commodities start with Grow; Basic (the free plan) has none. */
const PLANS_WITH_COMMODITIES = new Set(["grow", "pro", "ultra", "enterprise"]);
const PLANS_WITHOUT_COMMODITIES = new Set(["basic", "free"]);

/**
 * The plan recorded by the last successful connection test; assumed Basic until a test says otherwise.
 * Missing, malformed or unrecognised plan information is treated as "no commodities" (never as a paid plan), so an
 * unsupported source is not selected because of bad data.
 */
export function twelveDataPlan(): TwelveDataPlan {
  const options: unknown = getProviderConfig("twelvedata").options;
  const o = options && typeof options === "object" && !Array.isArray(options) ? (options as Record<string, unknown>) : {};
  const raw = o.plan;
  const checkedAt = typeof o.planCheckedAt === "number" && Number.isFinite(o.planCheckedAt) ? o.planCheckedAt : null;
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) {
    return { plan: "basic", source: "default", checkedAt: null, commodities: false };
  }
  if (typeof raw !== "string") {
    return {
      plan: "basic",
      source: "invalid",
      checkedAt,
      commodities: false,
      note: "The stored Twelve Data plan is not readable; Basic is assumed until Settings → Test connection reports the plan again.",
    };
  }
  const plan = raw.trim().toLowerCase();
  if (PLANS_WITH_COMMODITIES.has(plan)) return { plan, source: "test", checkedAt, commodities: true };
  if (PLANS_WITHOUT_COMMODITIES.has(plan)) return { plan, source: "test", checkedAt, commodities: false };
  return {
    plan,
    source: "invalid",
    checkedAt,
    commodities: false,
    note: `Unrecognised Twelve Data plan "${plan.slice(0, 40)}": commodities are not requested until a connection test reports Grow or higher.`,
  };
}

/** Commodities (XAU/USD, XAG/USD) start with the paid Grow plan; Basic keys get "available starting with Grow". */
export function twelveDataServesCommodities(): boolean {
  return twelveDataPlan().commodities;
}

function headerNumber(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function utcDateTime(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

function degradedFor(err: ProviderError): Degraded {
  if (isDeferred(err)) return { status: "delayed", message: err.message };
  if (err.code === "NETWORK") return { status: "disconnected", message: err.message };
  return { status: "rate_limited", message: err.message };
}

function canServeStale(err: unknown): err is ProviderError {
  return err instanceof ProviderError && (err.code === "RATE_LIMITED" || err.code === "NETWORK");
}

export class TwelveDataAdapter implements MarketDataAdapter {
  provider: ProviderId = "twelvedata";
  label = "Twelve Data";
  capabilities = {
    instruments: ["forex" as const, "commodity" as const],
    realtime: "polled" as const,
    historical: ["1m", "5m", "15m", "30m", "45m", "1h", "2h", "4h", "1D", "1W", "1M"],
    depth: false,
    requiresCredentials: true,
  };

  private key(): string | undefined {
    return credential("twelvedata", "apiKey");
  }

  isConfigured(): boolean {
    return isProviderReady("twelvedata");
  }

  missingConfig(): string[] {
    return missingCredentials("twelvedata");
  }

  private requireKey(): string {
    const key = this.key();
    if (!key) throw new ProviderError("twelvedata", "Twelve Data API key is not configured", "NOT_CONFIGURED");
    return key;
  }

  /**
   * The only place that talks to api.twelvedata.com. Costs 1 credit per call (one symbol per call here).
   * Identical concurrent calls share one request and one credit.
   */
  private request<T extends ErrorBody>(path: string, params: Record<string, string>, priority: RequestPriority, what: string): Promise<T> {
    const key = this.requireKey();
    const query = new URLSearchParams({ ...params, apikey: key });
    const url = `${BASE}/${path}?${query}`;
    const shared = state.inflight.get(url);
    if (shared) return shared as Promise<T>;
    const promise = (async () => {
      reserveRequest("twelvedata", 1, { priority });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetch(url, {
          signal: controller.signal,
          cache: "no-store",
          headers: { Accept: "application/json", "User-Agent": "DEVXTRADES/1.0 (personal use)" },
        });
      } catch (err) {
        throw new ProviderError("twelvedata", `Network error: ${err instanceof Error ? err.message : "request failed"}`, "NETWORK");
      } finally {
        clearTimeout(timer);
      }
      noteUpstreamCredits("twelvedata", headerNumber(res.headers, "api-credits-used"), headerNumber(res.headers, "api-credits-left"));
      const body = (await res.json().catch(() => null)) as T | null;
      const code = res.status === 429 ? 429 : body?.status === "error" ? body.code : undefined;
      if (code === 429) {
        const message = body?.message || "Rate limit reached (HTTP 429)";
        const daily = /\bday\b|daily/i.test(message);
        const until = daily ? nextUtcMidnight() : nextMinuteBoundary();
        noteUpstreamRateLimit("twelvedata");
        if (headerNumber(res.headers, "api-credits-left") === null) noteUpstreamCredits("twelvedata", null, 0);
        startCooldown("twelvedata", until, `Twelve Data: ${message}`);
        throw new ProviderError("twelvedata", `Twelve Data rate limit: ${message}`, "RATE_LIMITED");
      }
      if (!body) {
        if (res.status === 401 || res.status === 403) {
          throw new ProviderError("twelvedata", `Authentication failed: the provider rejected the credentials (HTTP ${res.status})`, "AUTH_FAILED");
        }
        throw new ProviderError("twelvedata", `Upstream ${res.status}: response was not JSON`, "UPSTREAM");
      }
      if (!res.ok && body.status !== "error") {
        throw new ProviderError(
          "twelvedata",
          res.status === 401 ? `Authentication failed: the provider rejected the credentials (HTTP 401)` : `Upstream ${res.status}`,
          res.status === 401 ? "AUTH_FAILED" : "UPSTREAM",
        );
      }
      return this.check(body, what);
    })();
    state.inflight.set(url, promise);
    promise.then(
      () => state.inflight.delete(url),
      () => state.inflight.delete(url),
    );
    return promise;
  }

  private check<T extends ErrorBody>(data: T, what: string): T {
    if (data.status === "error") {
      const planLimited = data.code === 403 || /upgrade|available starting/i.test(data.message ?? "");
      const code = data.code === 429 ? "RATE_LIMITED" : data.code === 401 ? "AUTH_FAILED" : planLimited ? "NOT_SUPPORTED" : "UPSTREAM";
      const msg = planLimited
        ? `Not included in this Twelve Data plan: ${data.message ?? what}`
        : data.message ?? `Twelve Data ${what} failed`;
      throw new ProviderError("twelvedata", msg, code);
    }
    return data;
  }

  /** Connection test: /api_usage (plan + usage) and one EUR/USD price. 2 credits. */
  async testConnection(): Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }> {
    this.requireKey();
    const usage = await this.request<UsageResponse>("api_usage", {}, "high", "API key check");
    if (usage.plan_category) {
      setProviderOption("twelvedata", "plan", usage.plan_category.toLowerCase());
      setProviderOption("twelvedata", "planCheckedAt", Date.now());
    }
    if (typeof usage.daily_usage === "number") noteUpstreamDailyUsage("twelvedata", usage.daily_usage, usage.plan_daily_limit ?? null);
    const price = await this.request<{ price?: string } & ErrorBody>("price", { symbol: "EUR/USD" }, "high", "EUR/USD price");
    if (!price.price) return { ok: false, message: "Key accepted, but no EUR/USD price was returned (data unavailable)." };
    markProviderSuccess("twelvedata");
    const daily = typeof usage.daily_usage === "number" ? ` Today: ${usage.daily_usage}/${usage.plan_daily_limit ?? "?"} credits.` : "";
    return {
      ok: true,
      message: `Key valid (${usage.plan_category ?? "plan"}). EUR/USD = ${price.price}. Credits used this minute: ${usage.current_usage ?? "?"}/${usage.plan_limit ?? "?"}.${daily}`,
      details: { plan: usage.plan_category, planLimit: usage.plan_limit, dailyUsage: usage.daily_usage, dailyLimit: usage.plan_daily_limit },
    };
  }

  private parseValues(values: NonNullable<TimeSeriesResponse["values"]>): Candle[] {
    return values
      .map((v) => ({
        t: Date.parse(v.datetime.includes(" ") || v.datetime.includes("T") ? `${v.datetime.replace(" ", "T")}Z` : `${v.datetime}T00:00:00Z`),
        o: num(v.open),
        h: num(v.high),
        l: num(v.low),
        c: num(v.close),
        v: num(v.volume ?? 0, 0),
      }))
      .filter((c) => Number.isFinite(c.c) && Number.isFinite(c.t))
      .sort((a, b) => a.t - b.t);
  }

  private async timeSeries(symbol: string, interval: string, size: number, priority: RequestPriority, endTime?: number): Promise<CandleEntry> {
    const params: Record<string, string> = { symbol, interval, outputsize: String(size), timezone: "UTC", order: "ASC" };
    if (endTime !== undefined) params.end_date = utcDateTime(endTime);
    const data = await this.request<TimeSeriesResponse>("time_series", params, priority, "time_series");
    if (!data.values) throw new ProviderError("twelvedata", data.message ?? "Twelve Data time_series returned no values", "UPSTREAM");
    markProviderSuccess("twelvedata");
    const candles = this.parseValues(data.values);
    return { candles, exchangeTs: candles.length ? candles[candles.length - 1].t : null, fetchedAt: Date.now(), requested: size };
  }

  /** Latest bars of one symbol + native interval, through the memory / SQLite cache and a shared in-flight fetch. */
  private async latestBars(symbol: string, interval: string, need: number, priority: RequestPriority): Promise<CandleEntry & { fromCache: boolean; degraded?: Degraded }> {
    const ck = `${symbol}|${interval}`;
    let entry = state.candles.get(ck);
    if (!entry) {
      const stored = readCandleCache("twelvedata", symbol, interval);
      if (stored) {
        entry = { ...stored, requested: stored.candles.length };
        state.candles.set(ck, entry);
      }
    }
    const ttl = CANDLE_TTL_MS[interval] ?? 290_000;
    const enough = (e: CandleEntry) => e.candles.length >= need || e.requested >= need;
    if (entry && Date.now() - entry.fetchedAt < ttl && enough(entry)) return { ...entry, fromCache: true };

    const running = state.candleInflight.get(ck);
    try {
      let fresh: CandleEntry;
      if (running && running.size >= need) fresh = await running.promise;
      else {
        const size = Math.min(5000, Math.max(need, entry?.requested ?? 0, MIN_WINDOW));
        const promise = this.timeSeries(symbol, interval, size, priority);
        state.candleInflight.set(ck, { size, promise });
        try {
          fresh = await promise;
        } finally {
          if (state.candleInflight.get(ck)?.promise === promise) state.candleInflight.delete(ck);
        }
        state.candles.set(ck, fresh);
        if (fresh.candles.length) writeCandleCache("twelvedata", symbol, interval, fresh.candles, fresh.exchangeTs);
      }
      return { ...fresh, fromCache: false };
    } catch (err) {
      // Show the last real bars with their fetch time and an explicit non-live status — never pretend they are new.
      if (entry && entry.candles.length && canServeStale(err)) return { ...entry, fromCache: true, degraded: degradedFor(err) };
      throw err;
    }
  }

  async fetchCandles({
    providerSymbol,
    timeframe,
    limit,
    endTime,
    priority = "high",
  }: {
    providerSymbol: string;
    timeframe: string;
    limit: number;
    endTime?: number;
    priority?: RequestPriority;
  }): Promise<AdapterCandles> {
    this.requireKey();
    const plan = planTimeframe("twelvedata", timeframe);
    if (!plan) throw new ProviderError("twelvedata", `Timeframe ${timeframe} is not available from Twelve Data`, "BAD_REQUEST");
    const perBase = plan.native ? 1 : Math.ceil(timeframeSeconds(timeframe) / timeframeSeconds(plan.base));
    const interval = twelveDataInterval(plan.base);
    const need = Math.min(5000, Math.max(10, limit * perBase));
    const shape = (base: Candle[]) => {
      const out = plan.native ? base : aggregateCandles(base, timeframeSeconds(timeframe), timeframeSeconds(plan.base));
      return out.slice(-limit);
    };

    if (endTime !== undefined && Number.isFinite(endTime)) {
      // Older history (chart scrolled back): fixed data, fetched once per page.
      const pk = `${providerSymbol}|${interval}|${need}|${Math.floor(endTime)}`;
      const hit = state.pages.get(pk);
      if (hit && Date.now() - hit.fetchedAt < PAGE_TTL_MS) {
        return { candles: shape(hit.candles), exchangeTs: hit.exchangeTs, fromCache: true, fetchedAt: hit.fetchedAt };
      }
      const page = await this.timeSeries(providerSymbol, interval, need, priority, Math.floor(endTime));
      if (state.pages.size > 60) for (const [k, v] of state.pages) if (Date.now() - v.fetchedAt >= PAGE_TTL_MS) state.pages.delete(k);
      if (state.pages.size > 60) state.pages.clear();
      state.pages.set(pk, page);
      return { candles: shape(page.candles), exchangeTs: page.exchangeTs, fromCache: false, fetchedAt: page.fetchedAt };
    }

    const bars = await this.latestBars(providerSymbol, interval, need, priority);
    return { candles: shape(bars.candles), exchangeTs: bars.exchangeTs, fromCache: bars.fromCache, fetchedAt: bars.fetchedAt, degraded: bars.degraded };
  }

  async fetchQuoteCached(providerSymbol: string, _instrument: Instrument, { priority = "low" }: { priority?: RequestPriority } = {}): Promise<AdapterQuote> {
    this.requireKey();
    const hit = state.quotes.get(providerSymbol);
    if (hit && Date.now() - hit.fetchedAt < QUOTE_TTL_MS) return { quote: hit.quote, fetchedAt: hit.fetchedAt, fromCache: true };
    try {
      const data = await this.request<QuoteResponse>("quote", { symbol: providerSymbol }, priority, "quote");
      if (data.close === undefined) throw new ProviderError("twelvedata", "Twelve Data quote returned no price", "UPSTREAM");
      markProviderSuccess("twelvedata");
      const priceTs = data.last_quote_at ?? data.timestamp;
      const quote: QuotePayload = {
        price: num(data.close),
        bid: null,
        ask: null,
        changePct24h: data.percent_change !== undefined ? num(data.percent_change) : null,
        high24h: data.high !== undefined ? num(data.high) : null,
        low24h: data.low !== undefined ? num(data.low) : null,
        volume24h: data.volume !== undefined ? num(data.volume) : null,
        exchangeTs: priceTs ? priceTs * 1000 : null,
      };
      const fetchedAt = Date.now();
      state.quotes.set(providerSymbol, { quote, fetchedAt });
      if (state.quotes.size > 200) {
        for (const [k, v] of state.quotes) if (Date.now() - v.fetchedAt > QUOTE_STALE_MAX_MS) state.quotes.delete(k);
      }
      return { quote, fetchedAt, fromCache: false };
    } catch (err) {
      if (hit && Date.now() - hit.fetchedAt < QUOTE_STALE_MAX_MS && canServeStale(err)) {
        return { quote: hit.quote, fetchedAt: hit.fetchedAt, fromCache: true, degraded: degradedFor(err) };
      }
      throw err;
    }
  }

  async fetchQuote(providerSymbol: string, instrument: Instrument): Promise<QuotePayload> {
    const r = await this.fetchQuoteCached(providerSymbol, instrument, { priority: "high" });
    if (r.degraded) throw new ProviderError("twelvedata", r.degraded.message, r.degraded.status === "disconnected" ? "NETWORK" : "RATE_LIMITED");
    return r.quote;
  }
}

export const twelveData = new TwelveDataAdapter();
export { timeframeSeconds };
