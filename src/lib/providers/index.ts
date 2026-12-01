import { getInstrument, preferredSource } from "@/lib/market/instruments";
import type {
  CandleSeries,
  Instrument,
  MarketDataAdapter,
  OrderBook,
  ProviderId,
  Quote,
} from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { binance } from "./binance";
import { binanceFutures } from "./binanceFutures";
import { coinbase } from "./coinbase";
import { demo, demoQuote, demoSeries } from "./demo";
import { kraken } from "./kraken";
import { oanda } from "./oanda";
import { twelveData } from "./twelvedata";

export const ADAPTERS: Record<Exclude<ProviderId, "forex" | "commodity">, MarketDataAdapter> = {
  binance,
  "binance-futures": binanceFutures,
  coinbase,
  kraken,
  oanda,
  twelvedata: twelveData,
  demo,
};

export type DataMode = "live" | "demo";

export function defaultDataMode(): DataMode {
  return process.env.DATA_MODE === "demo" ? "demo" : "live";
}

export function isProviderConfigured(provider: string): boolean {
  const adapter = ADAPTERS[provider as keyof typeof ADAPTERS];
  return Boolean(adapter?.isConfigured());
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
  /** Public redistribution has NOT been verified for any provider in this build. */
  redistributionVerified: false;
  docsUrl: string;
}

const DOCS: Record<string, string> = {
  binance: "https://github.com/binance/binance-spot-api-docs",
  "binance-futures": "https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info",
  coinbase: "https://docs.cdp.coinbase.com/exchange/docs/welcome",
  kraken: "https://docs.kraken.com/api/",
  oanda: "https://developer.oanda.com/rest-live-v20/introduction/",
  twelvedata: "https://twelvedata.com/docs",
  demo: "#",
};

export function providerStatuses(): ProviderStatus[] {
  return (Object.keys(ADAPTERS) as Array<keyof typeof ADAPTERS>).map((id) => {
    const a = ADAPTERS[id];
    return {
      provider: id,
      label: a.label,
      configured: a.isConfigured(),
      missing: a.missingConfig(),
      requiresCredentials: a.capabilities.requiresCredentials,
      realtime: a.capabilities.realtime,
      historical: a.capabilities.historical,
      assetClasses: a.capabilities.instruments,
      depth: a.capabilities.depth,
      redistributionVerified: false,
      docsUrl: DOCS[id] ?? "",
    };
  });
}

export type Resolution =
  | { ok: true; adapter: MarketDataAdapter; providerSymbol: string; instrument: Instrument }
  | { ok: false; instrument: Instrument; reason: "unknown_instrument" | "not_configured"; missing: string[] };

export function resolveInstrument(instrumentId: string, mode: DataMode): Resolution {
  const instrument = getInstrument(instrumentId);
  if (!instrument) {
    return {
      ok: false,
      instrument: { id: instrumentId } as Instrument,
      reason: "unknown_instrument",
      missing: [],
    };
  }
  if (mode === "demo") {
    return { ok: true, adapter: demo, providerSymbol: instrument.sources[0]?.symbol ?? instrument.id, instrument };
  }
  const source = preferredSource(instrument, isProviderConfigured);
  if (!source) {
    const missing = instrument.sources.flatMap((s) => {
      const adapter = ADAPTERS[s.provider as keyof typeof ADAPTERS];
      return adapter ? adapter.missingConfig() : [];
    });
    return { ok: false, instrument, reason: "not_configured", missing: [...new Set(missing)] };
  }
  const adapter = ADAPTERS[source.provider as keyof typeof ADAPTERS];
  return { ok: true, adapter, providerSymbol: source.symbol, instrument };
}

function emptySeries(instrumentId: string, timeframe: string, note: string, status: CandleSeries["status"]): CandleSeries {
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

function freshness(exchangeTs: number | null, timeframeSeconds: number): CandleSeries["status"] {
  if (!exchangeTs) return "live";
  const age = Date.now() - exchangeTs;
  const tolerance = Math.max(120_000, timeframeSeconds * 2500);
  return age > tolerance ? "stale" : "live";
}

export async function fetchSeries(params: {
  instrumentId: string;
  timeframe: string;
  limit?: number;
  mode?: DataMode;
}): Promise<CandleSeries> {
  const { instrumentId, timeframe, limit = 500 } = params;
  const mode = params.mode ?? defaultDataMode();
  const resolution = resolveInstrument(instrumentId, mode);
  if (!resolution.ok) {
    if (resolution.reason === "unknown_instrument") {
      return emptySeries(instrumentId, timeframe, "Unknown instrument id.", "error");
    }
    return {
      ...emptySeries(
        instrumentId,
        timeframe,
        `No configured provider for this instrument. Missing: ${resolution.missing.join(", ") || "provider credentials"}. Add them to .env or switch to DEMO mode.`,
        "not_configured",
      ),
      provider: resolution.instrument.sources[0]?.provider ?? "demo",
      providerSymbol: resolution.instrument.sources[0]?.symbol ?? instrumentId,
      exchange: resolution.instrument.exchange,
    };
  }
  const { adapter, providerSymbol, instrument } = resolution;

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
      note: "DEMO data — simulated, not a real market price.",
    };
  }

  try {
    const { candles, exchangeTs } = await adapter.fetchCandles({ providerSymbol, timeframe, limit });
    return {
      instrumentId,
      provider: adapter.provider,
      providerSymbol,
      exchange: instrument.exchange,
      exchangeTs,
      receivedAt: Date.now(),
      status: candles.length ? freshness(exchangeTs, 60) : "error",
      live: true,
      timeframe,
      candles,
      note: candles.length ? undefined : "Provider returned no candles for this interval.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Provider request failed";
    return {
      ...emptySeries(instrumentId, timeframe, message, err instanceof ProviderError && err.code === "NOT_CONFIGURED" ? "not_configured" : "error"),
      provider: adapter.provider,
      providerSymbol,
      exchange: instrument.exchange,
    };
  }
}

export async function fetchQuoteFor(instrumentId: string, mode: DataMode = defaultDataMode()): Promise<Quote> {
  const resolution = resolveInstrument(instrumentId, mode);
  if (!resolution.ok) {
    return {
      instrumentId,
      provider: resolution.instrument.sources?.[0]?.provider ?? "demo",
      providerSymbol: resolution.instrument.sources?.[0]?.symbol ?? instrumentId,
      exchange: null,
      exchangeTs: null,
      receivedAt: Date.now(),
      status: resolution.reason === "unknown_instrument" ? "error" : "not_configured",
      live: false,
      note: resolution.reason === "unknown_instrument" ? "Unknown instrument." : `Provider not configured: ${resolution.missing.join(", ")}`,
      price: NaN,
      bid: null,
      ask: null,
      changePct24h: null,
      high24h: null,
      low24h: null,
      volume24h: null,
    };
  }
  const { adapter, providerSymbol, instrument } = resolution;
  if (mode === "demo") return demoQuote(instrument);
  try {
    const q = await adapter.fetchQuote(providerSymbol, instrument);
    return {
      ...q,
      instrumentId,
      provider: adapter.provider,
      providerSymbol,
      exchange: instrument.exchange,
      receivedAt: Date.now(),
      status: q.exchangeTs && Date.now() - q.exchangeTs > 300_000 ? "stale" : "live",
      live: true,
    };
  } catch (err) {
    return {
      instrumentId,
      provider: adapter.provider,
      providerSymbol,
      exchange: instrument.exchange,
      exchangeTs: null,
      receivedAt: Date.now(),
      status: err instanceof ProviderError && err.code === "NOT_CONFIGURED" ? "not_configured" : "error",
      live: false,
      note: err instanceof Error ? err.message : "Quote failed",
      price: NaN,
      bid: null,
      ask: null,
      changePct24h: null,
      high24h: null,
      low24h: null,
      volume24h: null,
    };
  }
}

export async function fetchDepthFor(
  instrumentId: string,
  limit = 20,
  mode: DataMode = defaultDataMode(),
): Promise<OrderBook> {
  const resolution = resolveInstrument(instrumentId, mode);
  if (!resolution.ok || !resolution.adapter.fetchDepth) {
    return {
      instrumentId,
      provider: mode === "demo" ? "demo" : "binance",
      bids: [],
      asks: [],
      exchangeTs: null,
      receivedAt: Date.now(),
    };
  }
  const { adapter, providerSymbol } = resolution;
  const depthFn = adapter.fetchDepth?.bind(adapter);
  try {
    if (!depthFn) throw new Error("Provider has no depth endpoint");
    const book = await depthFn(providerSymbol, limit);
    return { instrumentId, provider: adapter.provider, ...book, receivedAt: Date.now() };
  } catch {
    return { instrumentId, provider: adapter.provider, bids: [], asks: [], exchangeTs: null, receivedAt: Date.now() };
  }
}