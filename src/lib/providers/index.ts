import { getInstrument, sourceTimeframes } from "@/lib/market/instruments";
import { planTimeframe, supportedTimeframes, timeframeSeconds } from "@/lib/market/timeframes";
import type {
  CandleSeries,
  FeedStatus,
  Instrument,
  InstrumentSource,
  MarketDataAdapter,
  MarketErrorCode,
  OrderBook,
  ProviderId,
  Quote,
} from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { catalogEntry, PROVIDER_CATALOG, type ProviderKey } from "@/lib/providers/catalog";
import { getProviderConfig, isProviderReady, missingCredentials } from "@/server/credentials";
import { usageSummary } from "@/server/usage";
import { alphaVantage } from "./alphavantage";
import { biquote, biquoteHealth } from "./biquote";
import { binance } from "./binance";
import { binanceCoinm, binanceFutures } from "./binanceFutures";
import { coinbase } from "./coinbase";
import { demo, demoQuote, demoSeries } from "./demo";
import { frankfurter } from "./frankfurter";
import { kraken } from "./kraken";
import { oanda } from "./oanda";
import { twelveData, twelveDataPlan } from "./twelvedata";

export const ADAPTERS: Record<ProviderKey | "demo", MarketDataAdapter> = {
  binance,
  "binance-futures": binanceFutures,
  "binance-coinm": binanceCoinm,
  coinbase,
  kraken,
  oanda,
  twelvedata: twelveData,
  alphavantage: alphaVantage,
  frankfurter,
  biquote,
  demo,
};

/** Sources that never provide live prices, only end-of-day / periodic reference data. */
const HISTORICAL_ONLY = new Set<string>(["alphavantage", "frankfurter"]);

export type DataMode = "live" | "demo";

export function defaultDataMode(): DataMode {
  return process.env.DATA_MODE === "demo" ? "demo" : "live";
}

export function isProviderConfigured(provider: string): boolean {
  if (provider === "demo") return true;
  if (!catalogEntry(provider)) return false;
  return isProviderReady(provider as ProviderKey);
}

function missingFor(provider: string): string[] {
  return catalogEntry(provider) ? missingCredentials(provider as ProviderKey) : [];
}

export interface ProviderStatus {
  provider: ProviderId;
  label: string;
  configured: boolean;
  missing: string[];
  requiresCredentials: boolean;
  realtime: "websocket" | "polled" | "none";
  historical: string[];
  assetClasses: string[];
  depth: boolean;
  /** Public redistribution has NOT been verified for any provider; personal use only. */
  redistributionVerified: false;
  docsUrl: string;
  pricingLabel: string;
  usage?: ReturnType<typeof usageSummary>;
  /** Twelve Data only: the plan recorded by the last connection test (Basic until tested). */
  plan?: ReturnType<typeof twelveDataPlan>;
  /** BiQuote only: this server's last REST success / failure (the live stream's health is shown per chart). */
  health?: ReturnType<typeof biquoteHealth>;
  /** Set when this provider's status could not be read; the other providers are still reported. */
  error?: string;
}

const loggedErrors = new Set<string>();

/** Server-side log of an unexpected error (once per distinct message), so a caught failure is never silent. */
function logOnce(context: string, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const key = `${context}: ${message}`;
  if (!loggedErrors.has(key)) {
    loggedErrors.add(key);
    if (loggedErrors.size > 200) loggedErrors.clear();
    console.error(`[devxtrades] ${context}:`, err);
  }
  return message;
}

export function providerStatuses(): ProviderStatus[] {
  return PROVIDER_CATALOG.map((entry) => {
    const a = ADAPTERS[entry.id];
    const base = {
      provider: entry.id,
      label: entry.label,
      requiresCredentials: entry.fields.length > 0,
      realtime: a.capabilities.realtime,
      depth: a.capabilities.depth,
      redistributionVerified: false as const,
      docsUrl: entry.docsUrl,
      pricingLabel: entry.pricingLabel,
    };
    // One provider whose state cannot be read must not take /market/status (and so the whole UI) down.
    try {
      const plan = entry.id === "twelvedata" ? twelveDataPlan() : undefined;
      return {
        ...base,
        configured: isProviderConfigured(entry.id),
        missing: missingFor(entry.id),
        historical: supportedTimeframes(entry.id),
        // Twelve Data Basic has no commodities: do not advertise them unless a connection test reported a paid plan.
        assetClasses: plan && !plan.commodities ? a.capabilities.instruments.filter((c) => c !== "commodity") : a.capabilities.instruments,
        usage: usageSummary(entry.id),
        ...(plan ? { plan } : {}),
        ...(entry.id === "biquote" ? { health: biquoteHealth() } : {}),
      };
    } catch (err) {
      const message = logOnce(`status of provider ${entry.id} could not be read`, err);
      return {
        ...base,
        configured: false,
        missing: [],
        historical: [],
        assetClasses: [],
        error: `${entry.label} status could not be read: ${message}`,
      };
    }
  });
}

/**
 * A configured provider that still cannot serve this instrument on the account's plan (reason), or null.
 * Never throws: if the plan cannot be read, the provider is NOT used for plan-gated instruments (fail closed) and
 * the error is logged, so plan detection can never take the market-data API down.
 */
function planRestriction(source: InstrumentSource, instrument: Instrument): string | null {
  if (source.provider !== "twelvedata" || instrument.assetClass !== "commodity") return null;
  try {
    const plan = twelveDataPlan();
    if (plan.commodities) return null;
    return plan.note ?? "Twelve Data Grow plan or higher (Basic has no commodities)";
  } catch (err) {
    const message = logOnce("Twelve Data plan could not be read (not used for commodities)", err);
    return `Twelve Data plan could not be read (${message}); not used for commodities`;
  }
}

/** Plan wording for messages: "Basic", "Grow", … (only for a plan that was read successfully). */
function tdPlanLabel(): string {
  try {
    const plan = twelveDataPlan();
    if (plan.source === "invalid") return "";
    return plan.plan.charAt(0).toUpperCase() + plan.plan.slice(1);
  } catch {
    return "";
  }
}

function usable(source: InstrumentSource, instrument: Instrument): boolean {
  return isProviderConfigured(source.provider) && !planRestriction(source, instrument);
}

function alternativesFor(instrument: Instrument): NonNullable<CandleSeries["alternatives"]> {
  return instrument.sources.map((s) => {
    const restriction = planRestriction(s, instrument);
    const configured = isProviderConfigured(s.provider);
    return {
      provider: s.provider,
      kind: s.kind,
      ready: configured && !restriction,
      missing: restriction ? [...missingFor(s.provider), restriction] : missingFor(s.provider),
      ...(configured && restriction ? { notSupported: restriction } : {}),
    };
  });
}

function timeframesFor(source: InstrumentSource): string[] {
  return sourceTimeframes(source) ?? supportedTimeframes(source.provider);
}

function canServe(source: InstrumentSource, timeframe?: string): boolean {
  if (!timeframe) return true;
  const restricted = sourceTimeframes(source);
  if (restricted) return restricted.includes(timeframe);
  return planTimeframe(source.provider, timeframe) !== null;
}

export type Resolution =
  | {
      ok: true;
      adapter: MarketDataAdapter;
      source: InstrumentSource;
      providerSymbol: string;
      instrument: Instrument;
      fallbackFrom?: ProviderId;
    }
  | {
      ok: false;
      instrument: Instrument;
      reason: "unknown_instrument" | "not_configured" | "provider_not_supported" | "no_source" | "unsupported_timeframe";
      missing: string[];
      message: string;
    };

/** API error code for a failed resolution (see MarketErrorCode). */
export function resolutionErrorCode(reason: Extract<Resolution, { ok: false }>["reason"]): MarketErrorCode {
  if (reason === "not_configured") return "NOT_CONFIGURED";
  if (reason === "provider_not_supported") return "PROVIDER_NOT_SUPPORTED";
  if (reason === "unsupported_timeframe") return "UNSUPPORTED_TIMEFRAME";
  return "DATA_UNAVAILABLE";
}

function resolutionStatus(reason: Extract<Resolution, { ok: false }>["reason"]): FeedStatus {
  if (reason === "not_configured") return "not_configured";
  if (reason === "unsupported_timeframe") return "error";
  return "unavailable";
}

/**
 * Pick the source for an instrument.
 * 1. If `preferred` is given and ready (and supports the timeframe) use it.
 * 2. Otherwise the first ready source in catalogue order that supports the timeframe; if this differs from the
 *    explicitly preferred provider the result carries `fallbackFrom` so the UI can show the switch.
 * Never switches to a different instrument: every source of an instrument quotes the same underlying+unit.
 */
export function resolveInstrument(
  instrumentId: string,
  mode: DataMode,
  opts: { preferred?: string | null; timeframe?: string } = {},
): Resolution {
  const instrument = getInstrument(instrumentId);
  if (!instrument) {
    return {
      ok: false,
      instrument: { id: instrumentId, sources: [] } as unknown as Instrument,
      reason: "unknown_instrument",
      missing: [],
      message: "Unknown instrument id.",
    };
  }
  if (!instrument.sources.length) {
    return {
      ok: false,
      instrument,
      reason: "no_source",
      missing: [],
      message: "DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS. No free source exists for this instrument.",
    };
  }
  if (mode === "demo") {
    const source = instrument.sources[0];
    return { ok: true, adapter: demo, source, providerSymbol: source.symbol, instrument };
  }
  const tf = opts.timeframe;
  const preferred = opts.preferred ? instrument.sources.find((s) => s.provider === opts.preferred) : undefined;
  if (preferred && usable(preferred, instrument) && canServe(preferred, tf)) {
    return { ok: true, adapter: ADAPTERS[preferred.provider as ProviderKey], source: preferred, providerSymbol: preferred.symbol, instrument };
  }
  const ready = instrument.sources.filter((s) => usable(s, instrument));
  const source = ready.find((s) => canServe(s, tf));
  if (!source) {
    const restrictedSources = instrument.sources.filter((s) => isProviderConfigured(s.provider) && planRestriction(s, instrument));
    const restricted = restrictedSources.map((s) => planRestriction(s, instrument)).filter((r): r is string => Boolean(r));
    if (ready.length && tf) {
      const options = [...new Set(ready.flatMap(timeframesFor))];
      return {
        ok: false,
        instrument,
        reason: "unsupported_timeframe",
        missing: [],
        message: `Timeframe ${tf} is not available from the configured source(s) (${ready
          .map((s) => catalogEntry(s.provider)?.label ?? s.provider)
          .join(", ")}). Available: ${options.join(", ")}.`,
      };
    }
    const missing = [...new Set([...instrument.sources.flatMap((s) => missingFor(s.provider)), ...restricted])];
    const label = (s: InstrumentSource) => catalogEntry(s.provider)?.label ?? s.provider;
    if (restricted.length) {
      // A provider IS configured, but its plan does not include this instrument: never select it, and do not call
      // this "not configured" either. Name the providers that can genuinely serve it.
      const others = instrument.sources.filter((s) => !restrictedSources.includes(s));
      const why = restrictedSources
        .map((s) => {
          if (s.provider !== "twelvedata") return `${label(s)} cannot serve ${instrument.symbol} on this account (${planRestriction(s, instrument)}).`;
          const plan = tdPlanLabel();
          return plan
            ? `Twelve Data ${plan} does not include commodities, so it is not used for ${instrument.symbol}.`
            : `Twelve Data is not used for ${instrument.symbol}: ${planRestriction(s, instrument)}.`;
        })
        .join(" ");
      return {
        ok: false,
        instrument,
        reason: "provider_not_supported",
        missing,
        message: others.length
          ? `${why} Configure ${others.map(label).join(" or ")} in Settings → Data Providers${
              restrictedSources.some((s) => s.provider === "twelvedata") ? " (or run Test connection there if your Twelve Data plan is Grow or higher)" : ""
            }.`
          : `${why} No other source is available for it.`,
      };
    }
    return {
      ok: false,
      instrument,
      reason: "not_configured",
      missing,
      message: `No configured provider for this instrument. Configure one in Settings → Data Providers: ${instrument.sources.map(label).join(" / ")}.`,
    };
  }
  return {
    ok: true,
    adapter: ADAPTERS[source.provider as ProviderKey],
    source,
    providerSymbol: source.symbol,
    instrument,
    fallbackFrom: preferred && preferred.provider !== source.provider ? preferred.provider : undefined,
  };
}

function statusForError(err: unknown): FeedStatus {
  if (err instanceof ProviderError) {
    if (err.code === "NOT_CONFIGURED") return "not_configured";
    if (err.code === "AUTH_FAILED") return "error";
    if (err.code === "RATE_LIMITED") return "rate_limited";
    if (err.code === "NETWORK") return "disconnected";
    if (err.code === "NOT_SUPPORTED") return "unavailable";
  }
  return "error";
}

/** The provider's own failure as an API error code (never turned into success). */
function errorCodeForError(err: unknown): MarketErrorCode {
  if (err instanceof ProviderError) {
    if (err.code === "NOT_SUPPORTED") return "PROVIDER_NOT_SUPPORTED";
    if (err.code === "BAD_REQUEST") return "DATA_UNAVAILABLE";
    return err.code;
  }
  return "INTERNAL";
}

function emptySeries(instrumentId: string, timeframe: string, note: string, status: FeedStatus): CandleSeries {
  return {
    instrumentId,
    provider: "demo",
    providerSymbol: instrumentId,
    exchange: null,
    exchangeTs: null,
    receivedAt: Date.now(),
    status,
    live: false,
    timeframe,
    candles: [],
    note,
  };
}

/** Status for a successful response: live / delayed / historical / stale, based on provider and data age. */
export function freshnessStatus(provider: string, exchangeTs: number | null, timeframe: string): FeedStatus {
  if (HISTORICAL_ONLY.has(provider)) return "historical";
  if (!exchangeTs) return "live";
  const age = Date.now() - exchangeTs;
  const tolerance = Math.max(180_000, timeframeSeconds(timeframe) * 2_500);
  return age > tolerance ? "stale" : "live";
}

function volumeNote(instrument: Instrument, provider: string): string | undefined {
  if (provider === "biquote") return "Tick volume (BiQuote price updates per bar), not traded volume";
  if (instrument.assetClass === "forex" || (instrument.assetClass === "commodity" && provider === "oanda")) {
    return provider === "oanda" ? "Tick volume (OANDA price updates), not centralized traded volume" : "No traded volume (OTC reference rate)";
  }
  if (provider === "alphavantage" || provider === "frankfurter") return "No volume in this reference series";
  if (instrument.assetClass === "crypto") return `Volume traded on ${instrument.exchange} only (not aggregated across exchanges)`;
  return undefined;
}

type SeriesParams = {
  instrumentId: string;
  timeframe: string;
  limit?: number;
  mode?: DataMode;
  provider?: string | null;
  endTime?: number;
  /** "low" for background work (alert checks, screeners): metered providers keep credits free for charts. */
  priority?: "high" | "low";
};

/**
 * Candles for one instrument. Never throws: provider failures come back as the provider's status + note, and an
 * unexpected DEVXTRADES error is logged and returned as status "error" / errorCode INTERNAL for this one request.
 */
export async function fetchSeries(params: SeriesParams): Promise<CandleSeries> {
  try {
    return await seriesFor(params);
  } catch (err) {
    const message = logOnce(`candles for ${params.instrumentId} ${params.timeframe} failed inside DEVXTRADES`, err);
    return {
      ...emptySeries(params.instrumentId, params.timeframe, `DEVXTRADES server error while preparing this chart: ${message}. Other instruments are not affected; see the server log.`, "error"),
      errorCode: "INTERNAL",
    };
  }
}

async function seriesFor(params: SeriesParams): Promise<CandleSeries> {
  const { instrumentId, timeframe, limit = 500 } = params;
  const mode = params.mode ?? defaultDataMode();
  const resolution = resolveInstrument(instrumentId, mode, { preferred: params.provider, timeframe });
  if (!resolution.ok) {
    const inst = resolution.instrument;
    return {
      ...emptySeries(
        instrumentId,
        timeframe,
        resolution.message + (resolution.missing.length ? ` Missing: ${resolution.missing.join(", ")}.` : ""),
        resolutionStatus(resolution.reason),
      ),
      errorCode: resolutionErrorCode(resolution.reason),
      noSource: true,
      provider: inst.sources?.[0]?.provider ?? "demo",
      providerSymbol: inst.sources?.[0]?.symbol ?? instrumentId,
      exchange: inst.exchange ?? null,
      alternatives: inst.sources ? alternativesFor(inst) : [],
      supportedTimeframes: inst.sources ? [...new Set(inst.sources.filter((s) => usable(s, inst)).flatMap(timeframesFor))] : [],
    };
  }
  const { adapter, providerSymbol, instrument, source } = resolution;
  const meta = {
    sourceKind: source.kind,
    sourceLabel: source.label,
    alternatives: alternativesFor(instrument),
    supportedTimeframes: timeframesFor(source),
    fallbackFrom: resolution.fallbackFrom,
    volumeNote: volumeNote(instrument, source.provider),
  };

  if (mode === "demo") {
    const candles = demoSeries(instrument, timeframe, limit);
    return {
      instrumentId,
      provider: "demo",
      providerSymbol,
      exchange: "DEMO",
      exchangeTs: candles.length ? candles[candles.length - 1].t : null,
      receivedAt: Date.now(),
      status: "demo",
      live: false,
      timeframe,
      candles,
      note: "DEMO data: simulated, not a real market price.",
      ...meta,
      supportedTimeframes: supportedTimeframes("demo"),
      sourceLabel: "Simulated",
    };
  }

  try {
    const res = await adapter.fetchCandles({ providerSymbol, timeframe, limit, endTime: params.endTime, priority: params.priority });
    // A provider that reports its own market state (BiQuote: closed / stale) overrides the age-based check, which
    // cannot tell a closed market's last daily bar from a live one.
    const status: FeedStatus = !res.candles.length
      ? "error"
      : res.degraded
        ? res.degraded.status
        : res.freshness
          ? res.freshness.status
          : freshnessStatus(adapter.provider, res.exchangeTs, timeframe);
    const notes: string[] = [];
    if (res.degraded) notes.push(`Not refreshed: ${res.degraded.message}`);
    if (!res.degraded && res.freshness && res.candles.length) notes.push(res.freshness.message);
    if (!res.candles.length) notes.push("Provider returned no candles for this interval.");
    if (HISTORICAL_ONLY.has(adapter.provider)) notes.push(`${source.label ?? adapter.label}: end-of-day reference data, not a live price.`);
    if (res.fromCache && res.fetchedAt) notes.push(`Cached copy fetched ${new Date(res.fetchedAt).toISOString()} (saves free-tier quota).`);
    if (resolution.fallbackFrom) notes.push(`Requested ${catalogEntry(resolution.fallbackFrom)?.label ?? resolution.fallbackFrom} is unavailable; showing ${adapter.label}.`);
    return {
      instrumentId,
      provider: adapter.provider,
      providerSymbol,
      exchange: instrument.exchange,
      exchangeTs: res.exchangeTs,
      receivedAt: Date.now(),
      status,
      live: !HISTORICAL_ONLY.has(adapter.provider),
      timeframe,
      candles: res.candles,
      note: notes.length ? notes.join(" ") : undefined,
      ...(res.candles.length ? {} : { errorCode: "DATA_UNAVAILABLE" as const }),
      ...meta,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Provider request failed";
    if (!(err instanceof ProviderError)) logOnce(`${adapter.provider} candles for ${instrumentId}`, err);
    return {
      ...emptySeries(instrumentId, timeframe, message, statusForError(err)),
      errorCode: errorCodeForError(err),
      provider: adapter.provider,
      providerSymbol,
      exchange: instrument.exchange,
      ...meta,
    };
  }
}

function emptyQuote(instrumentId: string, provider: ProviderId, providerSymbol: string, status: FeedStatus, note: string): Quote {
  return {
    instrumentId,
    provider,
    providerSymbol,
    exchange: null,
    exchangeTs: null,
    receivedAt: Date.now(),
    status,
    live: false,
    note,
    price: NaN,
    bid: null,
    ask: null,
    changePct24h: null,
    high24h: null,
    low24h: null,
    volume24h: null,
  };
}

/**
 * Quote for one instrument. Never throws (a batch of quotes must not fail because of one instrument): provider
 * failures come back as the provider's status + note, an unexpected DEVXTRADES error as status "error" / INTERNAL.
 */
export async function fetchQuoteFor(
  instrumentId: string,
  mode: DataMode = defaultDataMode(),
  preferred?: string | null,
  opts: { priority?: "high" | "low" } = {},
): Promise<Quote> {
  try {
    return await quoteFor(instrumentId, mode, preferred, opts);
  } catch (err) {
    const message = logOnce(`quote for ${instrumentId} failed inside DEVXTRADES`, err);
    return {
      ...emptyQuote(instrumentId, "demo", instrumentId, "error", `DEVXTRADES server error while preparing this quote: ${message}. Other instruments are not affected; see the server log.`),
      errorCode: "INTERNAL",
    };
  }
}

async function quoteFor(instrumentId: string, mode: DataMode, preferred: string | null | undefined, opts: { priority?: "high" | "low" }): Promise<Quote> {
  const resolution = resolveInstrument(instrumentId, mode, { preferred });
  if (!resolution.ok) {
    const src = resolution.instrument.sources?.[0];
    return {
      ...emptyQuote(instrumentId, src?.provider ?? "demo", src?.symbol ?? instrumentId, resolutionStatus(resolution.reason), resolution.message),
      errorCode: resolutionErrorCode(resolution.reason),
      noSource: true,
    };
  }
  const { adapter, providerSymbol, instrument, source } = resolution;
  if (mode === "demo") return demoQuote(instrument);
  try {
    const detailed = adapter.fetchQuoteCached
      ? await adapter.fetchQuoteCached(providerSymbol, instrument, { priority: opts.priority ?? "low" })
      : null;
    const { freshness, ...q } = detailed ? detailed.quote : await adapter.fetchQuote(providerSymbol, instrument);
    const historical = HISTORICAL_ONLY.has(adapter.provider);
    const notes: string[] = [];
    if (detailed?.degraded) {
      notes.push(`Not refreshed: ${detailed.degraded.message} Showing the last real quote, fetched ${new Date(detailed.fetchedAt).toISOString()}.`);
    } else if (detailed?.fromCache) {
      notes.push(`Quote fetched ${new Date(detailed.fetchedAt).toISOString()} (shared cache, saves API credits).`);
    }
    if (freshness && !detailed?.degraded) notes.push(freshness.message);
    const status: FeedStatus = detailed?.degraded
      ? detailed.degraded.status
      : historical
        ? "historical"
        : freshness
          ? freshness.status
          : q.exchangeTs && Date.now() - q.exchangeTs > 300_000
            ? "stale"
            : "live";
    return {
      ...q,
      instrumentId,
      provider: adapter.provider,
      providerSymbol,
      exchange: instrument.exchange,
      receivedAt: detailed ? detailed.fetchedAt : Date.now(),
      status,
      live: !historical && !detailed?.degraded && !freshness,
      note: notes.length ? notes.join(" ") : undefined,
      sourceKind: source.kind,
      sourceLabel: source.label,
      fallbackFrom: resolution.fallbackFrom,
    };
  } catch (err) {
    if (!(err instanceof ProviderError)) logOnce(`${adapter.provider} quote for ${instrumentId}`, err);
    return {
      ...emptyQuote(instrumentId, adapter.provider, providerSymbol, statusForError(err), err instanceof Error ? err.message : "Quote failed"),
      errorCode: errorCodeForError(err),
      exchange: instrument.exchange,
      sourceKind: source.kind,
      sourceLabel: source.label,
    };
  }
}

export async function fetchDepthFor(instrumentId: string, limit = 20, mode: DataMode = defaultDataMode()): Promise<OrderBook> {
  const resolution = resolveInstrument(instrumentId, mode);
  if (!resolution.ok || !resolution.adapter.fetchDepth || mode === "demo") {
    return {
      instrumentId,
      provider: mode === "demo" ? "demo" : resolution.ok ? resolution.adapter.provider : "demo",
      bids: [],
      asks: [],
      exchangeTs: null,
      receivedAt: Date.now(),
    };
  }
  const { adapter, providerSymbol } = resolution;
  try {
    const book = await adapter.fetchDepth!(providerSymbol, limit);
    return { instrumentId, provider: adapter.provider, ...book, receivedAt: Date.now() };
  } catch {
    return { instrumentId, provider: adapter.provider, bids: [], asks: [], exchangeTs: null, receivedAt: Date.now() };
  }
}

/** Runs the provider's real connection test (network call with the stored credentials). */
/** Outcome categories shown in Settings and by `npm run providers:check`. */
export type ProviderTestStatus =
  | "connected"
  | "not_configured"
  | "disabled"
  | "auth_failed"
  | "rate_limited"
  | "data_unavailable"
  | "disconnected";

export interface ProviderTestResult {
  ok: boolean;
  status: ProviderTestStatus;
  message: string;
  details?: Record<string, unknown>;
}

export function testStatusForError(err: unknown): ProviderTestStatus {
  if (err instanceof ProviderError) {
    if (err.code === "AUTH_FAILED") return "auth_failed";
    if (err.code === "NOT_CONFIGURED") return "not_configured";
    if (err.code === "RATE_LIMITED") return "rate_limited";
    if (err.code === "NETWORK") return "disconnected";
  }
  return "data_unavailable";
}

/**
 * Real connection test (Settings → Test connection, `npm run providers:check`). Whatever the provider said, the
 * returned message never contains a secret credential of that provider (from .env.local, Settings or typed values).
 */
export async function testProvider(provider: ProviderKey): Promise<ProviderTestResult> {
  const result = await runProviderTest(provider);
  const cfg = getProviderConfig(provider);
  const secrets = (catalogEntry(provider)?.fields ?? [])
    .filter((f) => f.secret)
    .map((f) => cfg.credentials[f.key])
    .filter((v): v is string => typeof v === "string" && v.length >= 4);
  const message = secrets.reduce((m, s) => m.split(s).join("••••"), result.message);
  return { ...result, message };
}

async function runProviderTest(provider: ProviderKey): Promise<ProviderTestResult> {
  const adapter = ADAPTERS[provider] as MarketDataAdapter & {
    testConnection?: () => Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }>;
  };
  const missing = missingCredentials(provider).filter((m) => !m.includes("disabled"));
  if (missing.length) return { ok: false, status: "not_configured", message: `Missing: ${missing.join(", ")}` };
  try {
    if (adapter.testConnection) {
      const r = await adapter.testConnection();
      return { ...r, status: r.ok ? "connected" : "data_unavailable" };
    }
    // Keyless exchanges: fetch two real candles for a liquid symbol.
    const probe: Record<string, string> = {
      binance: "BTCUSDT",
      "binance-futures": "BTCUSDT",
      "binance-coinm": "BTCUSD_PERP",
      coinbase: "BTC-USD",
      kraken: "XBTUSD",
    };
    const symbol = probe[provider];
    const { candles, exchangeTs } = await adapter.fetchCandles({ providerSymbol: symbol, timeframe: "1m", limit: 2 });
    if (!candles.length) return { ok: false, status: "data_unavailable", message: "Reachable but returned no candles." };
    const age = exchangeTs ? Math.round((Date.now() - exchangeTs) / 1000) : null;
    return {
      ok: true,
      status: "connected",
      message: `Reachable. ${symbol} last close ${candles[candles.length - 1].c}${age !== null ? `, data age ${Math.max(0, age)}s` : ""}.`,
    };
  } catch (err) {
    return { ok: false, status: testStatusForError(err), message: err instanceof Error ? err.message : "Connection test failed" };
  }
}
