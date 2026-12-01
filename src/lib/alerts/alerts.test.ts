import { describe, expect, it } from "vitest";
import { evaluateAlert, shouldFire, type Alert } from "./index";
import type { Candle } from "@/lib/market/types";

const candles = (closes: number[]): Candle[] =>
  closes.map((c, i) => ({ t: i * 60_000, o: c, h: c, l: c, c, v: 1 }));

function priceAlert(op: "crosses_above" | "crosses_below" | "greater_than", value: number): Alert {
  return {
    id: "a",
    name: "test",
    instrumentId: "crypto:binance:BTCUSDT",
    symbol: "BTC/USDT",
    timeframe: "1m",
    root: { id: "g", logic: "AND", items: [{ id: "c", left: { kind: "price", field: "close" }, op, right: { kind: "constant", value } }] },
    channels: ["in_app"],
    enabled: true,
    createdAt: 0,
    lastTriggeredAt: null,
    triggerCount: 0,
    cooldownMs: 60_000,
    expiresAt: null,
  };
}

describe("alert crossover semantics", () => {
  it("crosses_above fires only on the bar that crosses, not while price stays above", () => {
    const alert = priceAlert("crosses_above", 100);
    expect(evaluateAlert(alert, { candles: candles([98, 99, 101]) }).triggered).toBe(true);
    expect(evaluateAlert(alert, { candles: candles([99, 101, 102]) }).triggered).toBe(false);
  });

  it("crosses_below mirrors crosses_above", () => {
    const alert = priceAlert("crosses_below", 100);
    expect(evaluateAlert(alert, { candles: candles([102, 101, 99]) }).triggered).toBe(true);
    expect(evaluateAlert(alert, { candles: candles([101, 99, 98]) }).triggered).toBe(false);
  });

  it("level conditions are true while satisfied", () => {
    expect(evaluateAlert(priceAlert("greater_than", 100), { candles: candles([101, 102, 103]) }).triggered).toBe(true);
  });

  it("EMA crossover condition (EMA 9 crosses above EMA 20) uses the previous bar", () => {
    const series = [...Array.from({ length: 40 }, () => 100), ...Array.from({ length: 3 }, (_, i) => 100 + (i + 1) * 3)];
    const alert: Alert = {
      ...priceAlert("crosses_above", 0),
      root: {
        id: "g",
        logic: "AND",
        items: [
          {
            id: "c",
            left: { kind: "indicator", indicator: "ema", params: { length: 9, source: "close" }, plot: "ma" },
            op: "crosses_above",
            right: { kind: "indicator", indicator: "ema", params: { length: 20, source: "close" }, plot: "ma" },
          },
        ],
      },
    };
    // Flat history: EMAs equal; the first up bar puts EMA9 above EMA20 → cross on that bar only.
    expect(evaluateAlert(alert, { candles: candles(series.slice(0, 41)) }).triggered).toBe(true);
    expect(evaluateAlert(alert, { candles: candles(series) }).triggered).toBe(false);
  });

  it("cooldown, expiry and disabled state block firing", () => {
    const a = priceAlert("greater_than", 1);
    expect(shouldFire({ ...a, enabled: false }, 1000)).toBe(false);
    expect(shouldFire({ ...a, expiresAt: 500 }, 1000)).toBe(false);
    expect(shouldFire({ ...a, lastTriggeredAt: 990_000 }, 1_000_000)).toBe(false);
    expect(shouldFire({ ...a, lastTriggeredAt: 900_000 }, 1_000_000)).toBe(true);
  });
});
