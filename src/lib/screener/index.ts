import type { Candle, Instrument } from "@/lib/market/types";
import { getIndicator, INDICATORS } from "@/lib/indicators";
import { lastValue } from "@/lib/indicators/math";

/** Snapshot of the technical state used by screeners. */
export interface Snapshot {
  instrumentId: string;
  symbol: string;
  assetClass: Instrument["assetClass"];
  exchange: string | null;
  price: number;
  changePct: number;
  volume: number;
  relativeVolume: number | null;
  ema9: number | null;
  ema20: number | null;
  ema50: number | null;
  ema100: number | null;
  ema200: number | null;
  rsi14: number | null;
  macdHist: number | null;
  atr: number | null;
  atrPct: number | null;
  volatilityPct: number | null;
  ema9Above20: boolean | null;
  ema20Above50: boolean | null;
  ema50Above200: boolean | null;
  priceAboveEma200: boolean | null;
  lastCandleTime: number;
}

export function buildSnapshot(
  instrument: Instrument,
  candles: Candle[],
  changePct: number,
): Snapshot {
  const closes = candles.map((c) => c.c);
  const last = candles[candles.length - 1];
  const emaOf = (len: number) => {
    const def = getIndicator("ema");
    if (!def || !candles.length) return null;
    return lastValue(def.compute(candles, { length: len, source: "close" }).plots.ma);
  };
  const rsiDef = getIndicator("rsi");
  const macdDef = getIndicator("macd");
  const atrDef = getIndicator("atr");
  const volumes = candles.map((c) => c.v);
  const avgVolume = volumes.slice(-21, -1).reduce((s, v) => s + v, 0) / Math.max(1, volumes.slice(-21, -1).length);

  const ema9 = emaOf(9);
  const ema20 = emaOf(20);
  const ema50 = emaOf(50);
  const ema100 = emaOf(100);
  const ema200 = emaOf(200);
  const atr = atrDef ? lastValue(atrDef.compute(candles, { length: 14 }).plots.atr) : null;
  const price = last?.c ?? 0;

  return {
    instrumentId: instrument.id,
    symbol: instrument.symbol,
    assetClass: instrument.assetClass,
    exchange: instrument.exchange,
    price,
    changePct,
    volume: last?.v ?? 0,
    relativeVolume: avgVolume > 0 ? (last?.v ?? 0) / avgVolume : null,
    ema9,
    ema20,
    ema50,
    ema100,
    ema200,
    rsi14: rsiDef ? lastValue(rsiDef.compute(candles, { length: 14 }).plots.rsi) : null,
    macdHist: macdDef ? lastValue(macdDef.compute(candles, { fast: 12, slow: 26, signal: 9 }).plots.hist) : null,
    atr,
    atrPct: atr && price > 0 ? (atr / price) * 100 : null,
    volatilityPct:
      closes.length > 20
        ? Math.sqrt(
            closes
              .slice(-21)
              .map((c, i, arr) => (i === 0 ? 0 : Math.log(c / arr[i - 1])))
              .slice(1)
              .reduce((s, r) => s + r * r, 0) / 20,
          ) * 100
        : null,
    ema9Above20: ema9 !== null && ema20 !== null ? ema9 > ema20 : null,
    ema20Above50: ema20 !== null && ema50 !== null ? ema20 > ema50 : null,
    ema50Above200: ema50 !== null && ema200 !== null ? ema50 > ema200 : null,
    priceAboveEma200: ema200 !== null ? price > ema200 : null,
    lastCandleTime: last?.t ?? 0,
  };
}

export type ScreenField =
  | "price"
  | "changePct"
  | "volume"
  | "relativeVolume"
  | "rsi14"
  | "macdHist"
  | "atrPct"
  | "volatilityPct"
  | "ema9"
  | "ema20"
  | "ema50"
  | "ema100"
  | "ema200";

export type ScreenOperator = "gt" | "lt" | "gte" | "lte" | "between";

export interface ScreenCondition {
  id: string;
  field: ScreenField;
  op: ScreenOperator;
  value: number;
  value2?: number;
}

export interface ScreenPresetCondition {
  id: string;
  kind:
    | "ema9_above_20"
    | "ema20_above_50"
    | "ema50_above_200"
    | "price_above_ema200"
    | "price_below_ema200"
    | "stack_bullish"
    | "stack_bearish";
  enabled: boolean;
}

export interface ScreenTemplate {
  id: string;
  name: string;
  assetClass: Instrument["assetClass"] | "all";
  logic: "AND" | "OR";
  conditions: ScreenCondition[];
  presets: ScreenPresetCondition[];
  createdAt: number;
}

export const SCREEN_FIELDS: Array<{ key: ScreenField; label: string; unit?: string }> = [
  { key: "price", label: "Price" },
  { key: "changePct", label: "Change %", unit: "%" },
  { key: "volume", label: "Volume" },
  { key: "relativeVolume", label: "Relative volume", unit: "×" },
  { key: "rsi14", label: "RSI (14)" },
  { key: "macdHist", label: "MACD histogram" },
  { key: "atrPct", label: "ATR %", unit: "%" },
  { key: "volatilityPct", label: "Volatility %", unit: "%" },
  { key: "ema9", label: "EMA 9" },
  { key: "ema20", label: "EMA 20" },
  { key: "ema50", label: "EMA 50" },
  { key: "ema100", label: "EMA 100" },
  { key: "ema200", label: "EMA 200" },
];

function compareNumber(v: number | null, op: ScreenOperator, a: number, b?: number): boolean {
  if (v === null || !Number.isFinite(v)) return false;
  switch (op) {
    case "gt":
      return v > a;
    case "lt":
      return v < a;
    case "gte":
      return v >= a;
    case "lte":
      return v <= a;
    case "between":
      return b !== undefined ? v >= Math.min(a, b) && v <= Math.max(a, b) : false;
  }
}

export function matchesTemplate(snapshot: Snapshot, template: ScreenTemplate): boolean {
  const results: boolean[] = [];
  for (const preset of template.presets) {
    if (!preset.enabled) continue;
    switch (preset.kind) {
      case "ema9_above_20":
        results.push(snapshot.ema9Above20 === true);
        break;
      case "ema20_above_50":
        results.push(snapshot.ema20Above50 === true);
        break;
      case "ema50_above_200":
        results.push(snapshot.ema50Above200 === true);
        break;
      case "price_above_ema200":
        results.push(snapshot.priceAboveEma200 === true);
        break;
      case "price_below_ema200":
        results.push(snapshot.priceAboveEma200 === false);
        break;
      case "stack_bullish":
        results.push(snapshot.ema9Above20 === true && snapshot.ema20Above50 === true);
        break;
      case "stack_bearish":
        results.push(snapshot.ema9Above20 === false && snapshot.ema20Above50 === false);
        break;
    }
  }
  for (const c of template.conditions) {
    results.push(compareNumber(snapshot[c.field], c.op, c.value, c.value2));
  }
  if (!results.length) return true;
  return template.logic === "AND" ? results.every(Boolean) : results.some(Boolean);
}

export function emptyTemplate(assetClass: Instrument["assetClass"], name = "New screen"): ScreenTemplate {
  return {
    id: `screen_${Date.now()}`,
    name,
    assetClass,
    logic: "AND",
    conditions: [],
    presets: [],
    createdAt: Date.now(),
  };
}

export const INDICATOR_CATEGORY_ORDER = [
  "Moving Averages",
  "Trend",
  "Momentum",
  "Volatility",
  "Volume",
  "Price & Levels",
] as const;

export function indicatorCatalog() {
  return INDICATORS.map((i) => ({
    id: i.id,
    name: i.name,
    category: i.category,
    placement: i.placement,
    description: i.description,
    params: i.params,
  }));
}