/**
 * Client-safe provider catalogue: what each provider offers on its FREE tier, which credentials it needs and
 * where its official docs/pricing live. Contains no secrets. Facts researched 2026-12-01 and re-verified 2026-12-06
 * (official docs + live requests) — see FREE_API_RESEARCH.md.
 */
export type ProviderKey =
  | "binance"
  | "binance-futures"
  | "binance-coinm"
  | "coinbase"
  | "kraken"
  | "oanda"
  | "twelvedata"
  | "alphavantage"
  | "frankfurter"
  | "biquote";

export type ProviderSection = "crypto" | "forex" | "commodity" | "news" | "calendar";

export interface CredentialField {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  placeholder?: string;
  help?: string;
}

export interface ProviderCatalogEntry {
  id: ProviderKey;
  label: string;
  sections: ProviderSection[];
  assets: string;
  pricing: "free-public" | "free-key" | "free-demo-account";
  pricingLabel: string;
  freeTier: string;
  limits: string;
  realtime: string;
  fields: CredentialField[];
  environments?: Array<{ id: string; label: string }>;
  docsUrl: string;
  pricingUrl?: string;
  signupUrl?: string;
  /** Page that shows the API key after sign-up. */
  keyUrl?: string;
  caveat?: string;
}

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    id: "binance",
    label: "Binance Spot",
    sections: ["crypto"],
    assets: "Crypto spot pairs (BTCUSDT, ETHUSDT …)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "Public market-data REST + WebSocket. No account needed.",
    limits: "6,000 request weight / min per IP (published in /api/v3/exchangeInfo; klines cost 2). HTTP 429 when exceeded, repeated violations → 418 IP ban. WS: 1,024 streams per connection, 24 h connection lifetime.",
    realtime: "Live WebSocket (klines incl. 1s, trades, ticker, depth)",
    fields: [],
    docsUrl: "https://github.com/binance/binance-spot-api-docs",
  },
  {
    id: "binance-futures",
    label: "Binance USDⓈ-M Futures",
    sections: ["crypto"],
    assets: "USDT-margined perpetuals (funding, open interest)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "Public market data from fapi.binance.com.",
    limits: "2,400 request weight / min per IP (published in /fapi/v1/exchangeInfo); HTTP 429 when exceeded, 418 ban on repeat.",
    realtime: "Live WebSocket klines; funding + OI polled",
    fields: [],
    docsUrl: "https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info",
    caveat: "Perpetual futures are crypto-exchange derivatives settled in USDT — not spot and not CME/ICE exchange futures.",
  },
  {
    id: "binance-coinm",
    label: "Binance COIN-M Futures",
    sections: ["crypto"],
    assets: "Coin-margined perpetuals (BTCUSD_PERP, ETHUSD_PERP)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "Public market data from dapi.binance.com.",
    limits: "2,400 request weight / min per IP (published in /dapi/v1/exchangeInfo); HTTP 429 when exceeded.",
    realtime: "Live WebSocket klines; funding + OI polled",
    fields: [],
    docsUrl: "https://developers.binance.com/docs/derivatives/coin-margined-futures/general-info",
  },
  {
    id: "coinbase",
    label: "Coinbase",
    sections: ["crypto"],
    assets: "Coinbase spot products (BTC-USD …)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "Public REST candles (max 300 per request, granularity 1m/5m/15m/1h/6h/1d). No account needed.",
    limits: "Public REST: 10 requests/s per IP (bursts up to 15); HTTP 429 when exceeded.",
    realtime: "REST polled every ~10 s in this build (Coinbase also offers a public WebSocket, not used here)",
    fields: [],
    docsUrl: "https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-overview",
  },
  {
    id: "kraken",
    label: "Kraken",
    sections: ["crypto"],
    assets: "Kraken spot pairs (XBT/USD …)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "Public REST OHLC: up to 720 most recent candles per interval (older data cannot be fetched). No account needed.",
    limits: "REST call counter (max 15, decays 0.33/s on the Starter tier); \"EAPI:Rate limit exceeded\" when exceeded.",
    realtime: "REST polled every ~10 s in this build (Kraken also offers a public WebSocket v2, not used here)",
    fields: [],
    docsUrl: "https://docs.kraken.com/api/",
  },
  {
    id: "oanda",
    label: "OANDA v20 (Practice)",
    sections: ["forex", "commodity"],
    assets: "Forex pairs + metal/energy/agri CFDs (broker quotes)",
    pricing: "free-demo-account",
    pricingLabel: "Free demo (fxTrade Practice) account + API token",
    freeTier: "fxTrade Practice (demo) account is free. Token: My Account → My Services → Manage API Access.",
    limits: "120 REST requests/s per IP (HTTP 429 beyond), 20 active streams, max 2 new connections/s.",
    realtime: "Live polled pricing (bid/ask), candles from 5s",
    fields: [
      { key: "apiKey", label: "API token", secret: true, required: true, placeholder: "Personal access token" },
      { key: "accountId", label: "Account ID", secret: false, required: true, placeholder: "101-001-1234567-001" },
    ],
    environments: [
      { id: "practice", label: "Practice (demo)" },
      { id: "live", label: "Live" },
    ],
    docsUrl: "https://developer.oanda.com/rest-live-v20/introduction/",
    signupUrl: "https://fxtrade.oanda.com/your_account/fxtrade/register/gate",
    caveat:
      "Account availability depends on your country of residence (OANDA shows 'unable to offer accounts to residents of this country' where it cannot). Practice prices are broker CFD quotes, not exchange futures, and demo conditions differ from live.",
  },
  {
    id: "twelvedata",
    label: "Twelve Data (Basic)",
    // Forex only: Basic has no commodities, so Twelve Data is not offered as a commodities provider (gold/silver are
    // requested from it only after a connection test reported a paid Grow+ plan).
    sections: ["forex"],
    assets: "Forex pairs (real-time on Basic). Gold/silver only on paid Grow+ plans — never requested with a Basic key.",
    pricing: "free-key",
    pricingLabel: "Free Basic plan – API key required",
    freeTier: "Basic ($0): real-time forex. Commodities need the paid Grow plan or higher.",
    limits: "8 API credits / min, 800 / day (resets 00:00 UTC). /price, /quote, /time_series = 1 credit per symbol; Test connection uses 2. WebSocket: 8-credit trial only.",
    realtime: "Polled, credit-budgeted: candles cached per symbol/interval (< 1 bar), quotes cached 50 s and polled once a minute, 2 credits/min kept for opening charts, cooldown until the reset after a 429. WebSocket is a trial on Basic — not used.",
    fields: [{ key: "apiKey", label: "API key", secret: true, required: true, placeholder: "Twelve Data API key" }],
    docsUrl: "https://twelvedata.com/docs",
    pricingUrl: "https://twelvedata.com/pricing",
    signupUrl: "https://twelvedata.com/register",
    keyUrl: "https://twelvedata.com/account/api-keys",
    caveat: "Basic is licensed for personal/internal use only. Commodity prices (XAU/USD, WTI…) need the paid Grow plan.",
  },
  {
    id: "alphavantage",
    label: "Alpha Vantage (free key)",
    sections: ["forex", "commodity"],
    assets: "FX daily/weekly/monthly, gold & silver spot + history, WTI/Brent/Nat-gas daily, agri/copper monthly",
    pricing: "free-key",
    pricingLabel: "Free API key – 25 requests / day",
    freeTier: "Free key: FX_DAILY/WEEKLY/MONTHLY, GOLD_SILVER_SPOT/HISTORY, WTI, BRENT, NATURAL_GAS, COPPER, WHEAT, CORN, COTTON, SUGAR, COFFEE.",
    limits: "25 requests per day, at most ~1 request/second. FX_INTRADAY and NEWS_SENTIMENT are premium (not used). Free endpoints do not validate the key (any key returns data), so Test can confirm connectivity, not the key.",
    realtime: "Historical / end-of-day only — never shown as LIVE",
    fields: [{ key: "apiKey", label: "API key", secret: true, required: true, placeholder: "Alpha Vantage API key" }],
    docsUrl: "https://www.alphavantage.co/documentation/",
    pricingUrl: "https://www.alphavantage.co/premium/",
    signupUrl: "https://www.alphavantage.co/support/#api-key",
    caveat: "Energy/agri series come from EIA/FRED/IMF and are single-value spot or monthly index prices, not OHLC futures.",
  },
  {
    id: "biquote",
    label: "BiQuote (public)",
    sections: ["forex", "commodity"],
    assets: "Gold XAUUSD, silver XAGUSD, platinum, palladium, WTI (USOIL), Brent (UKOIL), natural gas, base metals + forex pairs (MetaTrader 5 broker CFD quotes)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "No key, no signup. REST OHLC (1m 5m 15m 30m 1h 4h 1d) + SignalR live ticks and closed candles.",
    limits:
      "15,000 REST requests/min per IP (HTTP 429 + Retry-After beyond). The SignalR stream is unmetered. Candles are rolling windows: 300×1m, 288×5m, 192×15m/30m, 168×1h, 180×4h, 500×1d.",
    realtime: "Live SignalR stream in the browser (ticks build the open bar, ReceiveCandle replaces each closed bar); REST when the stream is down",
    fields: [],
    docsUrl: "https://biquote.io/docs/",
    caveat:
      "Indicative OTC broker (MetaTrader 5) CFD quotes, not exchange-licensed data; no SLA. Volume is tick count, not traded volume. Terms allow display in your own app but not redistribution of the raw feed.",
  },
  {
    id: "frankfurter",
    label: "Frankfurter (ECB reference rates)",
    sections: ["forex"],
    assets: "Daily ECB euro foreign-exchange reference rates (30+ currencies incl. INR)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "Open-source API over ECB reference rates. No account.",
    limits: "No quotas (rate-limited only against abuse). Uses the v1 API (deprecated in favour of v2 but \"available indefinitely\"); cached in SQLite.",
    realtime: "Historical daily reference rate (~16:00 CET) — never LIVE",
    fields: [],
    docsUrl: "https://frankfurter.dev/",
    caveat: "One reference rate per business day (no intraday, no bid/ask, no high/low).",
  },
];

export const PROVIDER_LABELS: Record<string, string> = Object.fromEntries(
  PROVIDER_CATALOG.map((p) => [p.id, p.label]),
);

export function catalogEntry(id: string): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((p) => p.id === id);
}
