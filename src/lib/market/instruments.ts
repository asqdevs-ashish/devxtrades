import type { AssetClass, Instrument } from "./types";

function fx(
  symbol: string,
  name: string,
  category: "major" | "minor" | "exotic",
  precision: number,
  pipSize: number,
): Instrument {
  const [base, quote] = symbol.split("/");
  return {
    id: `forex:${symbol.replace("/", "_")}`,
    symbol,
    name,
    assetClass: "forex",
    exchange: null,
    base,
    quote,
    pricePrecision: precision,
    tickSize: Math.pow(10, -precision),
    pipSize,
    contractSize: 100_000,
    category,
    sources: [
      { provider: "oanda", symbol: symbol.replace("/", "_"), kind: "cfd" },
      { provider: "twelvedata", symbol, kind: "reference" },
    ],
    keyless: false,
    note: "Requires OANDA or Twelve Data credentials. OANDA prices are broker quotes, not interbank feeds.",
  };
}

function crypto(
  provider: "binance" | "binance-futures" | "coinbase" | "kraken",
  providerSymbol: string,
  display: string,
  name: string,
  precision: number,
  kind: "spot" | "perpetual",
): Instrument {
  const [base, quote] = display.split("/");
  const exchange =
    provider === "binance" || provider === "binance-futures" ? "Binance" : provider === "coinbase" ? "Coinbase" : "Kraken";
  return {
    id: `crypto:${provider}:${providerSymbol}`,
    symbol: display,
    name,
    assetClass: "crypto",
    exchange,
    base,
    quote,
    pricePrecision: precision,
    tickSize: Math.pow(10, -precision),
    pipSize: null,
    contractSize: 1,
    category: "crypto",
    sources: [{ provider, symbol: providerSymbol, kind }],
    keyless: true,
  };
}

function commodity(
  symbol: string,
  name: string,
  category: "metal" | "energy" | "agriculture",
  precision: number,
  oandaSymbol: string,
  twelveSymbol: string,
  contractSize: number,
  note?: string,
): Instrument {
  const [base, quote] = symbol.split("/");
  return {
    id: `commodity:${symbol.replace("/", "_")}`,
    symbol,
    name,
    assetClass: "commodity",
    exchange: null,
    base,
    quote,
    pricePrecision: precision,
    tickSize: Math.pow(10, -precision),
    pipSize: null,
    contractSize,
    category,
    sources: [
      { provider: "oanda", symbol: oandaSymbol, kind: "cfd" },
      { provider: "twelvedata", symbol: twelveSymbol, kind: "reference" },
    ],
    keyless: false,
    note:
      note ??
      "CFD/reference price from the configured provider. This is NOT the exchange futures contract (e.g. COMEX GC). Never mixed with futures history.",
  };
}

export const FOREX_INSTRUMENTS: Instrument[] = [
  fx("EUR/USD", "Euro / US Dollar", "major", 5, 0.0001),
  fx("GBP/USD", "British Pound / US Dollar", "major", 5, 0.0001),
  fx("USD/JPY", "US Dollar / Japanese Yen", "major", 3, 0.01),
  fx("USD/CHF", "US Dollar / Swiss Franc", "major", 5, 0.0001),
  fx("AUD/USD", "Australian Dollar / US Dollar", "major", 5, 0.0001),
  fx("NZD/USD", "New Zealand Dollar / US Dollar", "major", 5, 0.0001),
  fx("USD/CAD", "US Dollar / Canadian Dollar", "major", 5, 0.0001),
  fx("EUR/GBP", "Euro / British Pound", "minor", 5, 0.0001),
  fx("EUR/JPY", "Euro / Japanese Yen", "minor", 3, 0.01),
  fx("GBP/JPY", "British Pound / Japanese Yen", "minor", 3, 0.01),
  fx("EUR/AUD", "Euro / Australian Dollar", "minor", 5, 0.0001),
  fx("GBP/AUD", "British Pound / Australian Dollar", "minor", 5, 0.0001),
  fx("AUD/JPY", "Australian Dollar / Japanese Yen", "minor", 3, 0.01),
  fx("CAD/JPY", "Canadian Dollar / Japanese Yen", "minor", 3, 0.01),
  fx("USD/TRY", "US Dollar / Turkish Lira", "exotic", 5, 0.0001),
  fx("USD/ZAR", "US Dollar / South African Rand", "exotic", 5, 0.0001),
  fx("USD/MXN", "US Dollar / Mexican Peso", "exotic", 5, 0.0001),
  fx("USD/SGD", "US Dollar / Singapore Dollar", "exotic", 5, 0.0001),
];

const BINANCE_SPOT: Array<[string, string, number]> = [
  ["BTCUSDT", "BTC/USDT", 2],
  ["ETHUSDT", "ETH/USDT", 2],
  ["BNBUSDT", "BNB/USDT", 2],
  ["SOLUSDT", "SOL/USDT", 3],
  ["XRPUSDT", "XRP/USDT", 5],
  ["DOGEUSDT", "DOGE/USDT", 5],
  ["ADAUSDT", "ADA/USDT", 5],
  ["AVAXUSDT", "AVAX/USDT", 4],
  ["LINKUSDT", "LINK/USDT", 4],
  ["LTCUSDT", "LTC/USDT", 3],
  ["DOTUSDT", "DOT/USDT", 4],
  ["TRXUSDT", "TRX/USDT", 5],
  ["POLUSDT", "POL/USDT", 5],
  ["ATOMUSDT", "ATOM/USDT", 4],
  ["BCHUSDT", "BCH/USDT", 2],
  ["ETCUSDT", "ETC/USDT", 3],
  ["FILUSDT", "FIL/USDT", 4],
  ["NEARUSDT", "NEAR/USDT", 4],
  ["APTUSDT", "APT/USDT", 4],
  ["ARBUSDT", "ARB/USDT", 5],
  ["OPUSDT", "OP/USDT", 4],
  ["SUIUSDT", "SUI/USDT", 5],
  ["SHIBUSDT", "SHIB/USDT", 8],
  ["PEPEUSDT", "PEPE/USDT", 8],
  ["BTCUSDC", "BTC/USDC", 2],
  ["ETHUSDC", "ETH/USDC", 2],
  ["ETHBTC", "ETH/BTC", 6],
  ["SOLBTC", "SOL/BTC", 6],
  ["BNBETH", "BNB/ETH", 5],
];

export const CRYPTO_INSTRUMENTS: Instrument[] = [
  ...BINANCE_SPOT.map(([ps, display, prec]) =>
    crypto("binance", ps, display, `${display.split("/")[0]} / ${display.split("/")[1]} · Binance spot`, prec, "spot"),
  ),
  ...["BTCUSDT", "ETHUSDT", "BNBUSDT", "SOLUSDT", "XRPUSDT", "DOGEUSDT", "ADAUSDT", "AVAXUSDT", "LINKUSDT"].map(
    (ps) =>
      crypto(
        "binance-futures",
        ps,
        `${ps.replace("USDT", "/USDT")}`,
        `${ps.replace("USDT", "")} / USDT perpetual · Binance Futures`,
        3,
        "perpetual",
      ),
  ),
  ...[
    ["BTC-USD", "BTC/USD", 2],
    ["ETH-USD", "ETH/USD", 2],
    ["SOL-USD", "SOL/USD", 3],
    ["XRP-USD", "XRP/USD", 5],
    ["DOGE-USD", "DOGE/USD", 5],
    ["ADA-USD", "ADA/USD", 5],
    ["AVAX-USD", "AVAX/USD", 4],
    ["LINK-USD", "LINK/USD", 4],
  ].map(([ps, display, prec]) =>
    crypto("coinbase", ps as string, display as string, `${display} · Coinbase spot`, prec as number, "spot"),
  ),
  ...[
    ["XBTUSD", "BTC/USD", 1],
    ["ETHUSD", "ETH/USD", 2],
    ["SOLUSD", "SOL/USD", 3],
    ["XRPUSD", "XRP/USD", 5],
    ["ADAUSD", "ADA/USD", 5],
    ["DOGEUSD", "DOGE/USD", 5],
  ].map(([ps, display, prec]) =>
    crypto("kraken", ps as string, display as string, `${display} · Kraken spot`, prec as number, "spot"),
  ),
];

export const COMMODITY_INSTRUMENTS: Instrument[] = [
  commodity("XAU/USD", "Gold spot", "metal", 2, "XAU_USD", "XAU/USD", 1, "Spot gold (XAU/USD) reference price. Not COMEX GC futures."),
  commodity("XAG/USD", "Silver spot", "metal", 3, "XAG_USD", "XAG/USD", 1, "Spot silver. Not COMEX SI futures."),
  commodity("XPT/USD", "Platinum spot", "metal", 2, "XPT_USD", "XPT/USD", 1),
  commodity("XPD/USD", "Palladium spot", "metal", 2, "XPD_USD", "XPD/USD", 1),
  commodity("XCU/USD", "Copper", "metal", 4, "XCU_USD", "XCU/USD", 1),
  commodity("WTI/USD", "WTI Crude Oil", "energy", 3, "WTICO_USD", "WTI/USD", 1, "WTI CFD/reference price. Not NYMEX CL futures."),
  commodity("Brent/USD", "Brent Crude Oil", "energy", 3, "BCO_USD", "BRENT/USD", 1),
  commodity("NG/USD", "Natural Gas", "energy", 4, "NATGAS_USD", "NG/USD", 1),
  commodity("HO/USD", "Heating Oil", "energy", 4, "HEATINGOIL_USD", "HO/USD", 1),
  commodity("Wheat/USD", "Wheat", "agriculture", 3, "WHEAT_USD", "WHEAT/USD", 1),
  commodity("Corn/USD", "Corn", "agriculture", 3, "CORN_USD", "CORN/USD", 1),
  commodity("Soybean/USD", "Soybeans", "agriculture", 3, "SOYBN_USD", "SOYBEAN/USD", 1),
  commodity("Coffee/USD", "Coffee", "agriculture", 4, "COFFEE_USD", "COFFEE/USD", 1),
  commodity("Sugar/USD", "Sugar", "agriculture", 4, "SUGAR_USD", "SUGAR/USD", 1),
  commodity("Cocoa/USD", "Cocoa", "agriculture", 2, "COCOA_USD", "COCOA/USD", 1),
  commodity("Cotton/USD", "Cotton", "agriculture", 4, "COTTON_USD", "COTTON/USD", 1),
];

export const ALL_INSTRUMENTS: Instrument[] = [...FOREX_INSTRUMENTS, ...CRYPTO_INSTRUMENTS, ...COMMODITY_INSTRUMENTS];

const byId = new Map(ALL_INSTRUMENTS.map((i) => [i.id, i]));

export function getInstrument(id: string): Instrument | undefined {
  return byId.get(id);
}

export function instrumentsFor(assetClass: AssetClass): Instrument[] {
  return ALL_INSTRUMENTS.filter((i) => i.assetClass === assetClass);
}

export function searchInstruments(query: string, assetClass?: AssetClass): Instrument[] {
  const q = query.trim().toUpperCase();
  if (!q) return ALL_INSTRUMENTS;
  return ALL_INSTRUMENTS.filter((i) => {
    if (assetClass && i.assetClass !== assetClass) return false;
    return (
      i.symbol.toUpperCase().includes(q) ||
      i.name.toUpperCase().includes(q) ||
      i.id.toUpperCase().includes(q) ||
      (i.exchange ?? "").toUpperCase().includes(q)
    );
  });
}

/** Resolves which configured source should serve an instrument. */
export function preferredSource(
  instrument: Instrument,
  isConfigured: (p: string) => boolean,
): { provider: string; symbol: string; kind: string } | null {
  const configured = instrument.sources.find((s) => isConfigured(s.provider));
  if (configured) return configured;
  return null;
}

export const DEFAULT_SYMBOL = "crypto:binance:BTCUSDT";