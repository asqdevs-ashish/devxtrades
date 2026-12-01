import { aggregateCandles } from "@/lib/market/timeframes";
import type { Candle } from "@/lib/market/types";
import {
  adx,
  atr,
  bollinger,
  ema,
  rma,
  rsi,
  sma,
  stdev,
  supertrend,
  trueRange,
  vwap,
  wma,
} from "./math";

/** Thin re-export layer so tests exercise the public math surface without import cycles. */
export const aggregateTestHelper = (candles: Candle[], targetSeconds: number, sourceSeconds: number) =>
  aggregateCandles(candles, targetSeconds, sourceSeconds);

export { adx, atr, bollinger, ema, rma, rsi, sma, stdev, supertrend, trueRange, vwap, wma };