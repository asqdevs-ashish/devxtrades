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
  | "demo";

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
  /** What kind of price this source provides (spot, CFD, perpetual, reference …). */
  sourceKind?: InstrumentKind;
  /** Human label of the price type, e.g. "Spot reference (daily)". */
  sourceLabel?: string;
  /** Set when the requested/preferred provider could not serve and another one did. */
  fallbackFrom?: ProviderId;
  /** Other providers that can serve this instrument (for manual selection). */
  alternatives?: Array<{ provider: ProviderId; kind: InstrumentKind; ready: boolean; missing: string[] }>;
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
  }): Promise<{ candles: Candle[]; exchangeTs: number | null }>;
  fetchQuote(providerSymbol: string, instrument: Instrument): Promise<QuotePayload>;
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
    public code: "NOT_CONFIGURED" | "RATE_LIMITED" | "UPSTREAM" | "BAD_REQUEST" | "NETWORK" = "UPSTREAM",
  ) {
    super(message);
    this.name = "ProviderError";
  }
}