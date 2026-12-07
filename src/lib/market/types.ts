/** Canonical market data types shared by server adapters and the browser client. */

export type AssetClass = "forex" | "crypto" | "commodity";

export type ProviderId =
  | "binance"
  | "binance-futures"
  | "binance-coinm"
  | "coinbase"
  | "kraken"
  | "oanda"
  | "twelvedata"
  | "alphavantage"
  | "frankfurter"
  | "biquote"
  | "forex"
  | "commodity"
  | "demo";

export type InstrumentKind = "spot" | "perpetual" | "futures" | "cfd" | "reference";

export interface InstrumentSource {
  provider: ProviderId;
  symbol: string;
  kind: InstrumentKind;
  /** Short description of this source's price type, e.g. "EIA spot (daily close)". */
  label?: string;
}

export interface Instrument {
  /** Stable canonical id, e.g. `crypto:binance:BTCUSDT`, `forex:EUR_USD`. */
  id: string;
  /** Human display symbol, e.g. `BTC/USDT`. */
  symbol: string;
  name: string;
  assetClass: AssetClass;
  exchange: string | null;
  base: string;
  quote: string;
  pricePrecision: number;
  tickSize: number;
  /** Pip size for FX-style pip maths. `null` for crypto. */
  pipSize: number | null;
  /** Units of base asset per 1.00 lot / contract. */
  contractSize: number;
  category: "major" | "minor" | "exotic" | "metal" | "energy" | "agriculture" | "crypto";
  sources: InstrumentSource[];
  /** Contract metadata where known (futures/perpetuals). */
  contract?: {
    multiplier?: string;
    tickSize?: number;
    expiry?: string | null;
    tradingHours?: string;
    rollover?: string;
    settlement?: string;
  };
  /** True when at least one source is public and keyless. */
  keyless: boolean;
  note?: string;
}

export interface Candle {
  /** Candle open time, UTC ms. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export type FeedStatus =
  | "live"
  | "delayed"
  | "historical"
  | "stale"
  | "rate_limited"
  | "closed"
  | "connecting"
  | "disconnected"
  | "error"
  | "not_configured"
  /** No configured provider offers this instrument (or not on the account's plan): see errorCode + note. */
  | "unavailable"
  | "demo";

/**
 * Why a quote / series carries no data. Mirrors the API error codes so the UI can tell a provider limitation apart
 * from a DEVXTRADES server failure.
 *   NOT_CONFIGURED          no provider for the instrument has credentials yet
 *   PROVIDER_NOT_SUPPORTED  a configured provider exists but cannot serve this instrument (e.g. Twelve Data Basic + gold)
 *   DATA_UNAVAILABLE        no source exists for the instrument / the provider has no data for it
 *   UNSUPPORTED_TIMEFRAME   the configured source(s) cannot serve the requested timeframe
 *   AUTH_FAILED · RATE_LIMITED · NETWORK · UPSTREAM   the provider's own answer (never turned into success)
 *   INTERNAL                an unexpected DEVXTRADES error while selecting a provider (logged on the server)
 */
export type MarketErrorCode =
  | "NOT_CONFIGURED"
  | "PROVIDER_NOT_SUPPORTED"
  | "DATA_UNAVAILABLE"
  | "UNSUPPORTED_TIMEFRAME"
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  | "NETWORK"
  | "UPSTREAM"
  | "INTERNAL";

export interface DataProvenance {
  instrumentId: string;
  provider: ProviderId;
  providerSymbol: string;
  exchange: string | null;
  /** Exchange / provider timestamp of the last datum (ms). */
  exchangeTs: number | null;
  /** Time this server received the datum (ms). */
  receivedAt: number;
  status: FeedStatus;
  /** `true` when the payload is real market data, `false` for demo/replay. */
  live: boolean;
  note?: string;
  /** Set when there is no data: the reason as a stable code (the note explains it in words). */
  errorCode?: MarketErrorCode;
  /**
   * true when NO provider was selected (nothing configured / not on the plan / no source / timeframe): provider and
   * providerSymbol are then only the instrument's first listed source, not a source in use.
   */
  noSource?: boolean;
  /** What kind of price this source provides (spot, CFD, perpetual, reference …). */
  sourceKind?: InstrumentKind;
  /** Human label of the price type, e.g. "Spot reference (daily)". */
  sourceLabel?: string;
  /** Set when the requested/preferred provider could not serve and another one did. */
  fallbackFrom?: ProviderId;
  /** Other providers that can serve this instrument (for manual selection). */
  alternatives?: Array<{
    provider: ProviderId;
    kind: InstrumentKind;
    ready: boolean;
    missing: string[];
    /** Configured, but this instrument is not included in the account's plan (the reason). */
    notSupported?: string;
  }>;
  /** Timeframes the resolved provider can serve (native or exact aggregation). */
  supportedTimeframes?: string[];
  /** Volume semantics, e.g. "tick volume (not centralized)" for FX. */
  volumeNote?: string;
}

export interface CandleSeries extends DataProvenance {
  timeframe: string;
  candles: Candle[];
}

export interface Quote extends DataProvenance {
  price: number;
  bid: number | null;
  ask: number | null;
  changePct24h: number | null;
  high24h: number | null;
  low24h: number | null;
  volume24h: number | null;
  /** Perpetual futures extras (Binance Futures only). */
  fundingRate?: number | null;
  nextFundingTime?: number | null;
  openInterest?: number | null;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
}

export interface OrderBook {
  instrumentId: string;
  provider: ProviderId;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  exchangeTs: number | null;
  receivedAt: number;
}

/**
 * A real response that could not be refreshed right now (rate limit, cooldown, network): the data is the last real
 * response with its original timestamps, and `status` says why it is not current. Never "live".
 */
export interface Degraded {
  status: Extract<FeedStatus, "delayed" | "rate_limited" | "disconnected">;
  message: string;
}

/**
 * The provider itself says its newest datum is not a current price (BiQuote: `marketState: "closed"` or
 * `stale: true` on the tick that accompanies the candles). Overrides the generic age-based check, which cannot tell a
 * closed market's last daily bar from a live one.
 */
export interface ProviderFreshness {
  status: Extract<FeedStatus, "closed" | "stale">;
  message: string;
}

export interface AdapterCandles {
  candles: Candle[];
  exchangeTs: number | null;
  freshness?: ProviderFreshness;
  /** True when served from a cache instead of a new upstream request. */
  fromCache?: boolean;
  /** When the served candles were fetched from the provider (ms). */
  fetchedAt?: number;
  degraded?: Degraded;
}

export interface AdapterQuote {
  quote: QuotePayload;
  fetchedAt: number;
  fromCache: boolean;
  degraded?: Degraded;
}

export interface QuotePayload {
  price: number;
  bid: number | null;
  ask: number | null;
  changePct24h: number | null;
  high24h: number | null;
  low24h: number | null;
  volume24h: number | null;
  exchangeTs: number | null;
  fundingRate?: number | null;
  nextFundingTime?: number | null;
  openInterest?: number | null;
  /** Provider-reported market state when this is not a current price (see ProviderFreshness). Not sent to clients. */
  freshness?: ProviderFreshness;
}

export interface MarketDataAdapter {
  provider: ProviderId;
  label: string;
  /** Capabilities actually supported by the provider's public/official API. */
  capabilities: {
    instruments: AssetClass[];
    realtime: "websocket" | "polled" | "none";
    historical: string[];
    depth: boolean;
    requiresCredentials: boolean;
  };
  isConfigured(): boolean;
  missingConfig(): string[];
  fetchCandles(params: {
    providerSymbol: string;
    timeframe: string;
    limit: number;
    endTime?: number;
    /** Credit-metered providers: "low" requests (background checks) yield to chart loads. Default "high". */
    priority?: "high" | "low";
  }): Promise<AdapterCandles>;
  fetchQuote(providerSymbol: string, instrument: Instrument): Promise<QuotePayload>;
  /**
   * Optional richer quote call for credit-metered providers: may answer from a short-lived cache of a real quote and
   * reports when the answer is older than requested because of a rate limit (`degraded`).
   */
  fetchQuoteCached?(providerSymbol: string, instrument: Instrument, opts?: { priority?: "high" | "low" }): Promise<AdapterQuote>;
  fetchDepth?(providerSymbol: string, limit: number): Promise<{
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
    exchangeTs: number | null;
  }>;
}

export class ProviderError extends Error {
  constructor(
    public provider: ProviderId,
    message: string,
    /** NOT_SUPPORTED: the provider answered that this instrument is not included in the account's plan. */
    public code: "NOT_CONFIGURED" | "AUTH_FAILED" | "RATE_LIMITED" | "UPSTREAM" | "BAD_REQUEST" | "NETWORK" | "NOT_SUPPORTED" = "UPSTREAM",
  ) {
    super(message);
    this.name = "ProviderError";
  }
}