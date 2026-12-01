import { getInstrument, sourceTimeframes } from "@/lib/market/instruments";
import { planTimeframe, supportedTimeframes, timeframeSeconds } from "@/lib/market/timeframes";
import type {
  CandleSeries,
  FeedStatus,
  Instrument,
  InstrumentSource,
  MarketDataAdapter,
  OrderBook,
  ProviderId,
  Quote,
} from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { catalogEntry, PROVIDER_CATALOG, type ProviderKey } from "@/lib/providers/catalog";
import { isProviderReady, missingCredentials } from "@/server/credentials";
import { usageSummary } from "@/server/usage";
import { alphaVantage } from "./alphavantage";
import { binance } from "./binance";
import { binanceCoinm, binanceFutures } from "./binanceFutures";
import { coinbase } from "./coinbase";
import { demo, demoQuote, demoSeries } from "./demo";
import { frankfurter } from "./frankfurter";
import { kraken } from "./kraken";
import { oanda } from "./oanda";
import { twelveData } from "./twelvedata";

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
  usage: ReturnType<typeof usageSummary>;
}

export function providerStatuses(): ProviderStatus[] {
  return PROVIDER_CATALOG.map((entry) => {
    const a = ADAPTERS[entry.id];
    return {
      provider: entry.id,
      label: entry.label,
      configured: isProviderConfigured(entry.id),
      missing: missingFor(entry.id),
      requiresCredentials: entry.fields.length > 0,
      realtime: a.capabilities.realtime,
      historical: supportedTimeframes(entry.id),
      assetClasses: a.capabilities.instruments,
      depth: a.capabilities.depth,
      redistributionVerified: false,
      docsUrl: entry.docsUrl,
      pricingLabel: entry.pricingLabel,
      usage: usageSummary(entry.id),
    };
  });
}

function alternativesFor(instrument: Instrument): NonNullable<CandleSeries["alternatives"]> {
  return instrument.sources.map((s) => ({
    provider: s.provider,
    kind: s.kind,
    ready: isProviderConfigured(s.provider),
    missing: missingFor(s.provider),
  }));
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
      reason: "unknown_instrument" | "not_configured" | "no_source" | "unsupported_timeframe";
      missing: string[];
      message: string;
    };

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
  if (preferred && isProviderConfigured(preferred.provider) && canServe(preferred, tf)) {
    return { ok: true, adapter: ADAPTERS[preferred.provider as ProviderKey], source: preferred, providerSymbol: preferred.symbol, instrument };
  }
  const ready = instrument.sources.filter((s) => isProviderConfigured(s.provider));
  const source = ready.find((s) => canServe(s, tf));
  if (!source) {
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
    const missing = [...new Set(instrument.sources.flatMap((s) => missingFor(s.provider)))];
    return {
      ok: false,
      instrument,
      reason: "not_configured",
      missing,
      message: `No configured provider for this instrument. Configure one in Settings → Data Providers: ${instrument.sources
        .map((s) => catalogEntry(s.provider)?.label ?? s.provider)
        .join(" / ")}.`,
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
    if (err.code === "RATE_LIMITED") return "rate_limited";
    if (err.code === "NETWORK") return "disconnected";
  }
  return "error";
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
  if (instrument.assetClass === "forex" || (instrument.assetClass === "commodity" && provider === "oanda")) {
    return provider === "oanda" ? "Tick volume (OANDA price updates), not centralized traded volume" : "No traded volume (OTC reference rate)";
  }
  if (provider === "alphavantage" || provider === "frankfurter") return "No volume in this reference series";
  if (instrument.assetClass === "crypto") return `Volume traded on ${instrument.exchange} only (not aggregated across exchanges)`;
  return undefined;
}

export async function fetchSeries(params: {
  instrumentId: string;
  timeframe: string;
  limit?: number;
  mode?: DataMode;
  provider?: string | null;
  endTime?: number;
}): Promise<CandleSeries> {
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
        resolution.reason === "not_configured" ? "not_configured" : "error",
      ),
      provider: inst.sources?.[0]?.provider ?? "demo",
      providerSymbol: inst.sources?.[0]?.symbol ?? instrumentId,
      exchange: inst.exchange ?? null,
      alternatives: inst.sources ? alternativesFor(inst) : [],
      supportedTimeframes: inst.sources ? [...new Set(inst.sources.filter((s) => isProviderConfigured(s.provider)).flatMap(timeframesFor))] : [],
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
    const res = (await adapter.fetchCandles({ providerSymbol, timeframe, limit, endTime: params.endTime })) as {
      candles: CandleSeries["candles"];
      exchangeTs: number | null;
      fromCache?: boolean;
      fetchedAt?: number;
    };
    const status: FeedStatus = res.candles.length ? freshnessStatus(adapter.provider, res.exchangeTs, timeframe) : "error";
    const notes: string[] = [];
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
      ...meta,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Provider request failed";
    return {
      ...emptySeries(instrumentId, timeframe, message, statusForError(err)),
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

export async function fetchQuoteFor(
  instrumentId: string,
  mode: DataMode = defaultDataMode(),
  preferred?: string | null,
): Promise<Quote> {
  const resolution = resolveInstrument(instrumentId, mode, { preferred });
  if (!resolution.ok) {
    const src = resolution.instrument.sources?.[0];
    return emptyQuote(
      instrumentId,
      src?.provider ?? "demo",
      src?.symbol ?? instrumentId,
      resolution.reason === "not_configured" ? "not_configured" : "error",
      resolution.message,
    );
  }
  const { adapter, providerSymbol, instrument, source } = resolution;
  if (mode === "demo") return demoQuote(instrument);
  try {
    const q = await adapter.fetchQuote(providerSymbol, instrument);
    const historical = HISTORICAL_ONLY.has(adapter.provider);
    return {
      ...q,
      instrumentId,
      provider: adapter.provider,
      providerSymbol,
      exchange: instrument.exchange,
      receivedAt: Date.now(),
      status: historical ? "historical" : q.exchangeTs && Date.now() - q.exchangeTs > 300_000 ? "stale" : "live",
      live: !historical,
      sourceKind: source.kind,
      sourceLabel: source.label,
      fallbackFrom: resolution.fallbackFrom,
    };
  } catch (err) {
    return {
      ...emptyQuote(instrumentId, adapter.provider, providerSymbol, statusForError(err), err instanceof Error ? err.message : "Quote failed"),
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
export async function testProvider(provider: ProviderKey): Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }> {
  const adapter = ADAPTERS[provider] as MarketDataAdapter & {
    testConnection?: () => Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }>;
  };
  const missing = missingCredentials(provider).filter((m) => !m.includes("disabled"));
  if (missing.length) return { ok: false, message: `Missing: ${missing.join(", ")}` };
  try {
    if (adapter.testConnection) return await adapter.testConnection();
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
    if (!candles.length) return { ok: false, message: "Reachable but returned no candles." };
    const age = exchangeTs ? Math.round((Date.now() - exchangeTs) / 1000) : null;
    return {
      ok: true,
      message: `Reachable. ${symbol} last close ${candles[candles.length - 1].c}${age !== null ? `, data age ${Math.max(0, age)}s` : ""}.`,
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Connection test failed" };
  }
}
