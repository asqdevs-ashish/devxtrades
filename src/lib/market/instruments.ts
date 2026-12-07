import type { AssetClass, Instrument, InstrumentSource } from "./types";

/**
 * DEVXTRADES instrument catalogue — FOREX, CRYPTO and COMMODITIES only.
 *
 * Identity rules
 * - Exchange-specific crypto instruments are separate records (BTCUSDT on Binance ≠ BTC-USD on Coinbase ≠ XBT/USD
 *   on Kraken). Their histories and volumes are never merged.
 * - A multi-source instrument only lists sources that quote the SAME underlying in the SAME unit. Each source
 *   carries its own `kind` (spot / cfd / reference) and label, which the UI shows next to every price.
 * - Reference series published in different units or at different frequencies (EIA spot oil, IMF monthly agri)
 *   are separate instruments, never blended into a CFD chart.
 * - No exchange futures contracts are listed: no free, licensed futures feed was found (see FREE_API_RESEARCH.md).
 */

/** Providers that need no key: an instrument with one of them as a source works without any configuration. */
const KEYLESS_PROVIDERS: ReadonlySet<string> = new Set(["binance", "binance-futures", "binance-coinm", "coinbase", "kraken", "frankfurter", "biquote"]);

function isKeyless(sources: InstrumentSource[]): boolean {
  return sources.some((s) => KEYLESS_PROVIDERS.has(s.provider));
}

/**
 * BiQuote (public, no key): MetaTrader 5 broker quotes. Symbols verified against /api/symbols?quotedWithinDays=7 and
 * /api/active on 2026-12-07 (all listed here were quoting). Order in an instrument's sources = automatic preference:
 * a provider the user configured with a key (OANDA, Twelve Data) stays first; BiQuote comes before end-of-day sources.
 */
function bq(symbol: string, kind: "spot" | "cfd"): InstrumentSource {
  return {
    provider: "biquote",
    symbol,
    kind,
    label: kind === "cfd" ? "BiQuote broker CFD (MT5 feed, live stream)" : "BiQuote broker quote (MT5 feed, live stream)",
  };
}

function fxSources(pair: string, opts: { oanda?: boolean; frankfurter?: boolean; biquote?: boolean }): InstrumentSource[] {
  const s: InstrumentSource[] = [];
  if (opts.oanda !== false) {
    s.push({ provider: "oanda", symbol: pair.replace("/", "_"), kind: "spot", label: "OANDA broker quote (bid/ask)" });
  }
  s.push({ provider: "twelvedata", symbol: pair, kind: "reference", label: "Twelve Data FX rate" });
  if (opts.biquote !== false) s.push(bq(pair.replace("/", ""), "spot"));
  s.push({ provider: "alphavantage", symbol: `FX:${pair}`, kind: "reference", label: "Alpha Vantage FX (end of day)" });
  if (opts.frankfurter !== false) {
    s.push({ provider: "frankfurter", symbol: pair, kind: "reference", label: "ECB reference rate (daily fixing)" });
  }
  return s;
}

function fx(
  symbol: string,
  name: string,
  category: "major" | "minor" | "exotic",
  precision: number,
  pipSize: number,
  opts: { oanda?: boolean; frankfurter?: boolean; biquote?: boolean } = {},
): Instrument {
  const [base, quote] = symbol.split("/");
  const sources = fxSources(symbol, opts);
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
    sources,
    keyless: isKeyless(sources),
    note:
      "OTC market with no central exchange. OANDA / BiQuote = broker bid/ask; Twelve Data = aggregated rate; ECB = one daily fixing. FX volume is provider tick volume, not traded volume.",
  };
}

type CryptoProvider = "binance" | "binance-futures" | "binance-coinm" | "coinbase" | "kraken";

function crypto(
  provider: CryptoProvider,
  providerSymbol: string,
  display: string,
  name: string,
  precision: number,
  kind: "spot" | "perpetual",
  contract?: Instrument["contract"],
  contractSize = 1,
): Instrument {
  const [base, quote] = display.split("/");
  const exchange = provider.startsWith("binance") ? "Binance" : provider === "coinbase" ? "Coinbase" : "Kraken";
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
    contractSize,
    category: "crypto",
    sources: [
      {
        provider,
        symbol: providerSymbol,
        kind,
        label: kind === "perpetual" ? `${exchange} perpetual (exchange trades)` : `${exchange} spot (exchange trades)`,
      },
    ],
    keyless: true,
    contract,
  };
}

function commodity(
  symbol: string,
  name: string,
  category: "metal" | "energy" | "agriculture",
  precision: number,
  sources: InstrumentSource[],
  note: string,
  id = `commodity:${symbol.replace("/", "_")}`,
): Instrument {
  const [base, quote] = symbol.split("/");
  return {
    id,
    symbol,
    name,
    assetClass: "commodity",
    exchange: null,
    base,
    quote: quote ?? "USD",
    pricePrecision: precision,
    tickSize: Math.pow(10, -precision),
    pipSize: null,
    contractSize: 1,
    category,
    sources,
    keyless: isKeyless(sources),
    note,
  };
}

function oandaCfd(symbol: string): InstrumentSource {
  return { provider: "oanda", symbol, kind: "cfd", label: "OANDA CFD (broker quote)" };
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
  fx("GBP/CHF", "British Pound / Swiss Franc", "minor", 5, 0.0001),
  fx("AUD/JPY", "Australian Dollar / Japanese Yen", "minor", 3, 0.01),
  fx("CAD/JPY", "Canadian Dollar / Japanese Yen", "minor", 3, 0.01),
  fx("USD/TRY", "US Dollar / Turkish Lira", "exotic", 5, 0.0001),
  fx("USD/ZAR", "US Dollar / South African Rand", "exotic", 5, 0.0001),
  fx("USD/MXN", "US Dollar / Mexican Peso", "exotic", 5, 0.0001),
  fx("USD/SGD", "US Dollar / Singapore Dollar", "exotic", 5, 0.0001),
  // BiQuote lists USDINR, but its own hasData flag flapped to false and its bid/ask spread was ~1.5 % (2026-12-07):
  // not a usable USD/INR rate, so it is not offered as a source.
  fx("USD/INR", "US Dollar / Indian Rupee", "exotic", 4, 0.01, { oanda: false, biquote: false }),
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

/** Price precision from /fapi/v1/exchangeInfo (2026-12-01). */
const USDM_PRECISION: Record<string, number> = {
  BTCUSDT: 2,
  ETHUSDT: 2,
  BNBUSDT: 3,
  SOLUSDT: 4,
  XRPUSDT: 4,
  DOGEUSDT: 6,
  ADAUSDT: 5,
  AVAXUSDT: 4,
  LINKUSDT: 3,
};

/** Live COIN-M perpetuals from /dapi/v1/exchangeInfo (2026-12-01). BTC = 100 USD/contract, others 10 USD. */
const COINM: Array<[string, number]> = [
  ["BTCUSD_PERP", 1],
  ["ETHUSD_PERP", 2],
  ["BNBUSD_PERP", 3],
  ["SOLUSD_PERP", 3],
  ["XRPUSD_PERP", 4],
  ["DOGEUSD_PERP", 6],
  ["ADAUSD_PERP", 5],
];

function perpContract(settlement: string, multiplier: string): Instrument["contract"] {
  return {
    multiplier,
    expiry: null,
    tradingHours: "24/7",
    rollover: "Perpetual: no expiry. Funding is exchanged every 8h (see funding rate).",
    settlement,
  };
}

export const CRYPTO_INSTRUMENTS: Instrument[] = [
  ...BINANCE_SPOT.map(([ps, display, prec]) =>
    crypto("binance", ps, display, `${display.split("/")[0]} / ${display.split("/")[1]} · Binance spot`, prec, "spot"),
  ),
  ...Object.entries(USDM_PRECISION).map(([ps, prec]) =>
    crypto(
      "binance-futures",
      ps,
      ps.replace("USDT", "/USDT"),
      `${ps.replace("USDT", "")} / USDT perpetual · Binance USDⓈ-M`,
      prec,
      "perpetual",
      perpContract("USDT-margined, linear", `1 ${ps.replace("USDT", "")} per unit`),
    ),
  ),
  ...COINM.map(([ps, prec]) => {
    const coin = ps.replace("USD_PERP", "");
    const usd = coin === "BTC" ? 100 : 10;
    return crypto(
      "binance-coinm",
      ps,
      `${coin}/USD`,
      `${coin} / USD perpetual · Binance COIN-M`,
      prec,
      "perpetual",
      perpContract(`${coin}-margined, inverse`, `${usd} USD per contract (volume shown in ${coin})`),
      usd,
    );
  }),
  ...(
    [
      ["BTC-USD", "BTC/USD", 2],
      ["ETH-USD", "ETH/USD", 2],
      ["SOL-USD", "SOL/USD", 3],
      ["XRP-USD", "XRP/USD", 5],
      ["DOGE-USD", "DOGE/USD", 5],
      ["ADA-USD", "ADA/USD", 5],
      ["AVAX-USD", "AVAX/USD", 4],
      ["LINK-USD", "LINK/USD", 4],
    ] as Array<[string, string, number]>
  ).map(([ps, display, prec]) => crypto("coinbase", ps, display, `${display} · Coinbase spot`, prec, "spot")),
  ...(
    [
      ["XBTUSD", "BTC/USD", 1],
      ["ETHUSD", "ETH/USD", 2],
      ["SOLUSD", "SOL/USD", 3],
      ["XRPUSD", "XRP/USD", 5],
      ["ADAUSD", "ADA/USD", 5],
      ["DOGEUSD", "DOGE/USD", 5],
    ] as Array<[string, string, number]>
  ).map(([ps, display, prec]) => crypto("kraken", ps, display, `${display} · Kraken spot`, prec, "spot")),
];

const CFD_NOTE =
  "OANDA CFD: a broker price on the underlying, NOT the exchange futures contract. Only available if your OANDA division offers it.";

const MONTHLY_SERIES: Array<[string, string, "metal" | "agriculture", string]> = [
  ["COPPER", "Copper", "metal", "USD per metric ton"],
  ["WHEAT", "Wheat", "agriculture", "USD per metric ton"],
  ["CORN", "Corn", "agriculture", "USD per metric ton"],
  ["COTTON", "Cotton", "agriculture", "US cents per pound"],
  ["SUGAR", "Sugar", "agriculture", "US cents per pound"],
  ["COFFEE", "Coffee", "agriculture", "US cents per pound"],
];

export const COMMODITY_INSTRUMENTS: Instrument[] = [
  // Metals — spot, USD per troy ounce
  commodity(
    "XAU/USD",
    "Gold spot",
    "metal",
    2,
    [
      oandaCfd("XAU_USD"),
      bq("XAUUSD", "cfd"),
      { provider: "alphavantage", symbol: "METAL:XAU", kind: "reference", label: "Alpha Vantage gold spot/history (end of day)" },
      { provider: "twelvedata", symbol: "XAU/USD", kind: "reference", label: "Twelve Data gold spot (paid Grow plan)" },
    ],
    "Spot gold, USD per troy ounce. Not COMEX GC futures. Free sources: BiQuote (public, live broker CFD), OANDA practice (CFD) or Alpha Vantage (end of day).",
  ),
  commodity(
    "XAG/USD",
    "Silver spot",
    "metal",
    3,
    [
      oandaCfd("XAG_USD"),
      bq("XAGUSD", "cfd"),
      { provider: "alphavantage", symbol: "METAL:XAG", kind: "reference", label: "Alpha Vantage silver spot/history (end of day)" },
      { provider: "twelvedata", symbol: "XAG/USD", kind: "reference", label: "Twelve Data silver spot (paid Grow plan)" },
    ],
    "Spot silver, USD per troy ounce. Not COMEX SI futures. Free sources: BiQuote (public, live broker CFD), OANDA practice (CFD) or Alpha Vantage (end of day).",
  ),
  commodity("XPT/USD", "Platinum spot", "metal", 2, [oandaCfd("XPT_USD"), bq("XPTUSD", "cfd")], `Platinum, USD/oz. ${CFD_NOTE} BiQuote: public broker CFD.`),
  commodity("XPD/USD", "Palladium spot", "metal", 2, [oandaCfd("XPD_USD"), bq("XPDUSD", "cfd")], `Palladium, USD/oz. ${CFD_NOTE} BiQuote: public broker CFD.`),
  commodity("XCU/USD", "Copper (CFD)", "metal", 4, [oandaCfd("XCU_USD")], `Copper, USD per pound. ${CFD_NOTE}`),
  // Energy CFDs
  commodity("WTI/USD", "WTI Crude Oil (CFD)", "energy", 3, [oandaCfd("WTICO_USD"), bq("USOIL", "cfd")], `USD per barrel. ${CFD_NOTE} BiQuote USOIL: public broker CFD. Not NYMEX CL.`),
  commodity("Brent/USD", "Brent Crude Oil (CFD)", "energy", 3, [oandaCfd("BCO_USD"), bq("UKOIL", "cfd")], `USD per barrel. ${CFD_NOTE} BiQuote UKOIL: public broker CFD. Not ICE Brent futures.`),
  commodity("NG/USD", "Natural Gas (CFD)", "energy", 4, [oandaCfd("NATGAS_USD"), bq("XNGUSD", "cfd")], `USD per MMBtu. ${CFD_NOTE} BiQuote XNGUSD: public broker CFD. Not NYMEX NG.`),
  commodity("HO/USD", "Heating Oil", "energy", 4, [], "DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS: no free heating-oil feed was found."),
  // Energy reference series (EIA via Alpha Vantage; one value per day)
  commodity(
    "WTI·EIA",
    "WTI Crude, EIA spot (daily)",
    "energy",
    2,
    [{ provider: "alphavantage", symbol: "SERIES:WTI", kind: "reference", label: "EIA Cushing WTI spot price (daily, single value)" }],
    "U.S. EIA spot price, USD per barrel, one value per day. Not a futures or CFD price.",
    "commodity:WTI_EIA",
  ),
  commodity(
    "Brent·EIA",
    "Brent Crude, EIA spot (daily)",
    "energy",
    2,
    [{ provider: "alphavantage", symbol: "SERIES:BRENT", kind: "reference", label: "EIA Europe Brent spot price (daily, single value)" }],
    "U.S. EIA spot price, USD per barrel, one value per day. Not ICE futures.",
    "commodity:BRENT_EIA",
  ),
  commodity(
    "NG·HenryHub",
    "Natural Gas, Henry Hub spot (daily)",
    "energy",
    3,
    [{ provider: "alphavantage", symbol: "SERIES:NATURAL_GAS", kind: "reference", label: "EIA Henry Hub spot (daily, single value)" }],
    "Henry Hub spot, USD per MMBtu, one value per day. Not NYMEX NG futures.",
    "commodity:NATGAS_EIA",
  ),
  // Base metals: BiQuote only. Quoted around LME levels (copper ≈ 12,000), i.e. USD per tonne; BiQuote's metadata does
  // not state the unit, so it is not combined with OANDA's copper (USD per pound) above.
  ...(
    [
      ["XCUUSD", "Copper", "XCU_T"],
      ["XALUSD", "Aluminium", "XAL"],
      ["XZNUSD", "Zinc", "XZN"],
      ["XNIUSD", "Nickel", "XNI"],
      ["XPBUSD", "Lead", "XPB"],
    ] as Array<[string, string, string]>
  ).map(([sym, name, id]) =>
    commodity(
      `${name}/USD`,
      `${name} (CFD, USD per tonne)`,
      "metal",
      2,
      [bq(sym, "cfd")],
      `${name} broker CFD from BiQuote (${sym}), quoted around LME price levels (USD per tonne; the unit is inferred, BiQuote does not state it). Not an LME contract.`,
      `commodity:${id}_USD`,
    ),
  ),
  // Agriculture CFDs
  commodity("Wheat/USD", "Wheat (CFD)", "agriculture", 3, [oandaCfd("WHEAT_USD")], CFD_NOTE),
  commodity("Corn/USD", "Corn (CFD)", "agriculture", 3, [oandaCfd("CORN_USD")], CFD_NOTE),
  commodity("Soybean/USD", "Soybeans (CFD)", "agriculture", 3, [oandaCfd("SOYBN_USD")], CFD_NOTE),
  commodity("Sugar/USD", "Sugar (CFD)", "agriculture", 4, [oandaCfd("SUGAR_USD")], CFD_NOTE),
  commodity("Cocoa/USD", "Cocoa", "agriculture", 2, [], "DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS: no free cocoa feed was found."),
  // Monthly global benchmark prices (IMF via Alpha Vantage)
  ...MONTHLY_SERIES.map(([fn, name, cat, unit]) =>
    commodity(
      `${name}·Global`,
      `${name}, global price (monthly)`,
      cat,
      2,
      [
        {
          provider: "alphavantage",
          symbol: `SERIES:${fn}`,
          kind: "reference",
          label: `Global price of ${name.toLowerCase()} (monthly, ${unit})`,
        },
      ],
      `Monthly global benchmark price (${unit}). Monthly frequency only: use the 1M timeframe. Not a futures price.`,
      `commodity:${fn}_GLOBAL_M`,
    ),
  ),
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
  if (!q) return assetClass ? instrumentsFor(assetClass) : ALL_INSTRUMENTS;
  const compact = q.replace(/[^A-Z0-9]/g, "");
  return ALL_INSTRUMENTS.filter((i) => {
    if (assetClass && i.assetClass !== assetClass) return false;
    return (
      i.symbol.toUpperCase().includes(q) ||
      (compact.length > 1 && i.symbol.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(compact)) ||
      i.name.toUpperCase().includes(q) ||
      i.id.toUpperCase().includes(q) ||
      (i.exchange ?? "").toUpperCase().includes(q)
    );
  });
}

/** First source whose provider is ready, in catalogue preference order. */
export function preferredSource(instrument: Instrument, isConfigured: (p: string) => boolean): InstrumentSource | null {
  return instrument.sources.find((s) => isConfigured(s.provider)) ?? null;
}

/** Source-specific timeframe restrictions (e.g. monthly-only reference series). */
export function sourceTimeframes(source: InstrumentSource): string[] | null {
  if (source.provider === "alphavantage" && /^SERIES:(COPPER|WHEAT|CORN|COTTON|SUGAR|COFFEE)$/.test(source.symbol)) return ["1M"];
  return null;
}

export const DEFAULT_SYMBOL = "crypto:binance:BTCUSDT";
