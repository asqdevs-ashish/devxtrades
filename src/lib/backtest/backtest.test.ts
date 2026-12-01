import { describe, expect, it } from "vitest";
import type { Candle } from "@/lib/market/types";
import { runBacktest } from "./index";
import type { StrategyConfig } from "./types";

function candle(t: number, o: number, h: number, l: number, c: number): Candle {
  return { t, o, h, l, c, v: 1000 };
}

function baseConfig(overrides: Partial<StrategyConfig> = {}): StrategyConfig {
  return {
    name: "test",
    longEntry: {
      id: "g",
      logic: "AND",
      items: [{ id: "c", left: { kind: "price", field: "close" }, op: "greater_than", right: { kind: "constant", value: 105 } }],
    },
    longExit: {
      id: "gx",
      logic: "AND",
      items: [{ id: "cx", left: { kind: "price", field: "close" }, op: "less_than", right: { kind: "constant", value: 90 } }],
    },
    stopLossPercent: 0,
    takeProfitPercent: 0,
    trailingStopPercent: 0,
    allowLong: true,
    allowShort: false,
    sizing: { mode: "fixed_qty", qty: 1 },
    costs: { feePercent: 0, slippagePercent: 0, spread: 0, leverage: 1 },
    initialCapital: 10_000,
    cooldownBars: 0,
    ...overrides,
  };
}

describe("backtest look-ahead safety", () => {
  it("fills the signal from bar i at the open of bar i+1, never at bar i's close", () => {
    const candles = [
      candle(0, 100, 101, 99, 100),
      candle(60_000, 100, 106, 99, 106), // signal fires on this close
      candle(120_000, 110, 112, 109, 111), // must fill here at 110
      candle(180_000, 111, 113, 110, 112),
    ];
    const result = runBacktest({ candles, config: baseConfig(), instrumentId: "x", timeframe: "1m" });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].entryPrice).toBe(110);
    expect(result.trades[0].entryTime).toBe(120_000);
  });

  it("does not enter on the final bar (no bar left to fill)", () => {
    const candles = [candle(0, 100, 101, 99, 100), candle(60_000, 100, 110, 100, 109)];
    const result = runBacktest({ candles, config: baseConfig(), instrumentId: "x", timeframe: "1m" });
    expect(result.trades).toHaveLength(0);
  });
});

describe("backtest stops and targets", () => {
  it("closes at the stop price when the low breaches it", () => {
    const candles = [
      candle(0, 100, 101, 99, 100),
      candle(60_000, 100, 106, 99, 106),
      candle(120_000, 104, 105, 99, 100), // fill at 104, stop at 104*0.99=102.96 hit
      candle(180_000, 100, 101, 99, 100),
    ];
    const result = runBacktest({
      candles,
      config: baseConfig({ stopLossPercent: 1 }),
      instrumentId: "x",
      timeframe: "1m",
    });
    const t = result.trades[0];
    expect(t.exitReason).toBe("stop");
    expect(t.exitPrice).toBeCloseTo(104 * 0.99, 9);
  });

  it("assumes the stop is hit first when a bar touches both levels", () => {
    const candles = [
      candle(0, 100, 101, 99, 100),
      candle(60_000, 100, 106, 99, 106),
      candle(120_000, 100, 200, 1, 150),
    ];
    const result = runBacktest({
      candles,
      config: baseConfig({ stopLossPercent: 1, takeProfitPercent: 1 }),
      instrumentId: "x",
      timeframe: "1m",
    });
    expect(result.trades[0].exitReason).toBe("stop");
  });
});

describe("backtest costs", () => {
  it("deducts fees from the net P&L", () => {
    const candles = [
      candle(0, 100, 101, 99, 100),
      candle(60_000, 100, 106, 99, 106),
      candle(120_000, 100, 112, 99, 110),
      candle(180_000, 110, 112, 109, 111),
      candle(240_000, 111, 112, 80, 85),
      candle(300_000, 85, 86, 84, 85),
    ];
    const withFees = runBacktest({
      candles,
      config: baseConfig({
        costs: { feePercent: 0.1, slippagePercent: 0, spread: 0, leverage: 1 },
        longExit: { id: "gx", logic: "AND", items: [] },
        takeProfitPercent: 0,
      }),
      instrumentId: "x",
      timeframe: "1m",
    });
    const noFees = runBacktest({
      candles,
      config: baseConfig({ longExit: { id: "gx", logic: "AND", items: [] } }),
      instrumentId: "x",
      timeframe: "1m",
    });
    expect(withFees.trades[0].netPnl).toBeLessThan(noFees.trades[0].netPnl);
    expect(withFees.trades[0].fees).toBeGreaterThan(0);
  });
});

describe("metrics", () => {
  it("computes drawdown and win rate from the trade list", () => {
    const candles = Array.from({ length: 30 }, (_, i) => candle(i * 60_000, 100 + i * 2, 101 + i * 2, 99 + i * 2, 100 + i * 2));
    const result = runBacktest({ candles, config: baseConfig(), instrumentId: "x", timeframe: "1m" });
    expect(result.metrics.totalTrades).toBe(1);
    expect(result.metrics.winRate).toBe(100);
    expect(result.metrics.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    expect(result.metrics.finalEquity).toBeCloseTo(10_000 + result.metrics.netProfit, 6);
  });
});