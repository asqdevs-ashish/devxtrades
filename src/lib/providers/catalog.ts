/**
 * Client-safe provider catalogue: what each provider offers on its FREE tier, which credentials it needs and
 * where its official docs/pricing live. Contains no secrets. Facts researched 2026-12-01 — see FREE_API_RESEARCH.md.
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
  | "frankfurter";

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
    limits: "6,000 request weight / min per IP; WS 1,024 streams per connection, 24h connection lifetime.",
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
    limits: "Per-IP weight limits published in /fapi/v1/exchangeInfo; HTTP 429 when exceeded.",
    realtime: "Live WebSocket klines; funding + OI polled",
    fields: [],
    docsUrl: "https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info",
  },
  {
    id: "binance-coinm",
    label: "Binance COIN-M Futures",
    sections: ["crypto"],
    assets: "Coin-margined perpetuals (BTCUSD_PERP, ETHUSD_PERP)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "Public market data from dapi.binance.com.",
    limits: "Per-IP weight limits; HTTP 429 when exceeded.",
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
    freeTier: "Public REST candles (max 300/request) + public Advanced Trade WebSocket channels.",
    limits: "WS: 8 connections and 8 unauthenticated messages per second per IP.",
    realtime: "Live WebSocket ticker",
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
    freeTier: "Public REST OHLC (last 720 candles) + public WebSocket v2 ticker.",
    limits: "Public REST call counter (~1 req/s sustained).",
    realtime: "Live WebSocket ticker",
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
    freeTier: "Practice account is free. Token from Account → Manage API Access.",
    limits: "120 REST requests/s, 20 active streams per IP.",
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
    signupUrl: "https://www.oanda.com/",
    caveat:
      "Account availability depends on your country of residence (OANDA shows 'unable to offer accounts to residents of this country' where it cannot). Practice prices are broker CFD quotes, not exchange futures, and demo conditions differ from live.",
  },
  {
    id: "twelvedata",
    label: "Twelve Data (Basic)",
    sections: ["forex", "commodity", "calendar"],
    assets: "Forex pairs (real-time on Basic). Commodities market data is NOT on Basic.",
    pricing: "free-key",
    pricingLabel: "Free Basic plan – API key required",
    freeTier: "Basic ($0): real-time forex & crypto; commodities = reference data only.",
    limits: "8 API credits / min, 800 / day (resets 00:00 UTC). WebSocket: 8-symbol trial only.",
    realtime: "Polled quotes (credit-budgeted). WebSocket is a trial on Basic — not used.",
    fields: [{ key: "apiKey", label: "API key", secret: true, required: true, placeholder: "Twelve Data API key" }],
    docsUrl: "https://twelvedata.com/docs",
    pricingUrl: "https://twelvedata.com/pricing",
    signupUrl: "https://twelvedata.com/register",
    caveat: "Basic is licensed for personal/internal use only. Commodity prices (XAU/USD, WTI…) need the paid Grow plan.",
  },
  {
    id: "alphavantage",
    label: "Alpha Vantage (free key)",
    sections: ["forex", "commodity", "news"],
    assets: "FX daily/weekly/monthly, gold & silver spot + history, WTI/Brent/Nat-gas daily, agri/copper monthly",
    pricing: "free-key",
    pricingLabel: "Free API key – 25 requests / day",
    freeTier: "Free key: FX_DAILY/WEEKLY/MONTHLY, GOLD_SILVER_SPOT/HISTORY, WTI, BRENT, NATURAL_GAS, COPPER, WHEAT, CORN, COTTON, SUGAR, COFFEE.",
    limits: "25 requests per day. FX_INTRADAY is premium (not used).",
    realtime: "Historical / end-of-day only — never shown as LIVE",
    fields: [{ key: "apiKey", label: "API key", secret: true, required: true, placeholder: "Alpha Vantage API key" }],
    docsUrl: "https://www.alphavantage.co/documentation/",
    pricingUrl: "https://www.alphavantage.co/premium/",
    signupUrl: "https://www.alphavantage.co/support/#api-key",
    caveat: "Energy/agri series come from EIA/FRED/IMF and are single-value spot or monthly index prices, not OHLC futures.",
  },
  {
    id: "frankfurter",
    label: "Frankfurter (ECB reference rates)",
    sections: ["forex"],
    assets: "Daily ECB euro foreign-exchange reference rates (30+ currencies incl. INR)",
    pricing: "free-public",
    pricingLabel: "Public API – No key required",
    freeTier: "Open-source API over ECB reference rates. No account.",
    limits: "No published hard limit; cached aggressively (rates change once per business day).",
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
