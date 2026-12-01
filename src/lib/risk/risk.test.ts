import { describe, expect, it } from "vitest";
import { getInstrument } from "@/lib/market/instruments";
import { calculateRisk, netPnl, pipValueInAccount, positionSizeUnits } from "./index";

describe("pip value", () => {
  it("EUR/USD 1.00 lot = $10 per pip", () => {
    const eurusd = getInstrument("forex:EUR_USD")!;
    expect(pipValueInAccount(eurusd, 1, 1.0842, "USD")).toBeCloseTo(10, 6);
  });

  it("USD/JPY pip value converts to account currency", () => {
    const usdjpy = getInstrument("forex:USD_JPY")!;
    // contract 100k * 0.01 = 1000 JPY per pip, / 151.42 = ~6.60 USD
    expect(pipValueInAccount(usdjpy, 1, 151.42, "USD")).toBeCloseTo(1000 / 151.42, 6);
  });

  it("returns null for cross pairs we cannot convert", () => {
    const eurgbp = getInstrument("forex:EUR_GBP")!;
    expect(pipValueInAccount(eurgbp, 1, 0.8526, "USD")).toBeNull();
  });

  it("does not apply pip maths to crypto", () => {
    const btc = getInstrument("crypto:binance:BTCUSDT")!;
    expect(pipValueInAccount(btc, 1, 60000, "USD")).toBeNull();
  });
});

describe("position sizing", () => {
  it("risks exactly the requested amount on a 50-pip stop", () => {
    const r = calculateRisk({
      accountBalance: 10_000,
      riskPercent: 1,
      entry: 1.0842,
      stop: 1.0792,
      target: 1.0942,
      direction: "long",
      pipValuePerLot: 10,
      pipSize: 0.0001,
    });
    expect(r.riskAmount).toBe(100);
    expect(r.stopPips).toBeCloseTo(50, 6);
    expect(r.positionSizeLots).toBeCloseTo(0.2, 6);
    expect(r.riskRewardRatio).toBeCloseTo(2, 6);
    expect(r.rewardAmount).toBeCloseTo(200, 6);
  });

  it("returns zero size when the stop equals the entry", () => {
    const r = calculateRisk({
      accountBalance: 1000,
      riskPercent: 2,
      entry: 100,
      stop: 100,
      direction: "long",
      pipValuePerLot: 1,
      pipSize: 1,
    });
    expect(r.positionSizeLots).toBe(0);
    expect(r.riskRewardRatio).toBeNull();
  });

  it("computes crypto unit size from price distance", () => {
    expect(positionSizeUnits(50, 60000, 59000)).toBeCloseTo(0.05, 8);
  });
});

describe("net P&L with costs", () => {
  it("subtracts entry+exit fees and slippage", () => {
    const pnl = netPnl({ entry: 100, exit: 110, units: 10, direction: "long", feePercent: 0.1, slippagePercent: 0.05 });
    expect(pnl).toBeLessThan(100);
    expect(pnl).toBeCloseTo(100 - (210 * 10 * 0.1) / 100 - (210 * 10 * 0.1) / 100, 6);
  });

  it("is negative for a short when price rises", () => {
    expect(netPnl({ entry: 100, exit: 105, units: 1, direction: "short" })).toBeCloseTo(-5, 8);
  });
});