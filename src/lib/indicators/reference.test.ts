import { describe, expect, it } from "vitest";
import { ema, macd, rsi } from "./math";

/**
 * Reference-dataset checks for the EMA-first indicator set.
 *
 * 1. StockCharts "Moving Averages – Simple and Exponential" worked example (EMA 10, SMA-seeded, α = 2/11).
 *    Published values are rounded to 2 decimals, so we compare to ±0.01.
 * 2. Wilder RSI(14) worked example from the StockCharts RSI article (70.53, 66.32, 66.55, 69.41, 66.36, 57.97).
 * 3. An independent, deliberately naive recursive EMA used as an oracle for lengths 9/20/50/100/200 on a fixed
 *    deterministic 600-bar series (exact to 1e-9).
 */

const SC_EMA_CLOSES = [
  22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05, 23.75, 23.83,
  23.95, 23.63, 23.82, 23.87, 23.65, 23.19, 23.1, 23.33, 22.68, 23.1, 22.4, 22.17,
];
const SC_EMA10 = [22.22, 22.21, 22.24, 22.27, 22.33, 22.52, 22.8, 22.97, 23.13, 23.28, 23.34, 23.43, 23.51, 23.54, 23.47, 23.4, 23.39, 23.26, 23.23, 23.08, 22.92];

const SC_RSI_CLOSES = [
  44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931, 46.0328, 45.614, 46.282, 46.282,
  46.0028, 46.0328, 46.4116, 46.2222, 45.6439,
];
/** Published RSI(14) values for bars 14..19 of the dataset above. */
const SC_RSI14 = [70.53, 66.32, 66.55, 69.41, 66.36, 57.97];

/** Deterministic pseudo-random walk (LCG) so the dataset is fixed forever. */
function fixedSeries(n: number): number[] {
  let seed = 123456789;
  let price = 100;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    seed = (1103515245 * seed + 12345) % 2147483648;
    price = Math.max(1, price + ((seed / 2147483648) - 0.5) * 2);
    out.push(Number(price.toFixed(4)));
  }
  return out;
}

/** Oracle: SMA seed at len-1, then e[i] = (x − e[i−1])·α + e[i−1]. */
function oracleEma(values: number[], len: number): Array<number | null> {
  const out: Array<number | null> = values.map(() => null);
  if (values.length < len) return out;
  let sum = 0;
  for (let i = 0; i < len; i++) sum += values[i];
  let prev = sum / len;
  out[len - 1] = prev;
  const alpha = 2 / (len + 1);
  for (let i = len; i < values.length; i++) {
    prev = (values[i] - prev) * alpha + prev;
    out[i] = prev;
  }
  return out;
}

describe("EMA reference datasets", () => {
  it("matches the StockCharts EMA(10) worked example", () => {
    const out = ema(SC_EMA_CLOSES, 10);
    expect(out.slice(0, 9).every((v) => v === null)).toBe(true);
    SC_EMA10.forEach((expected, k) => {
      expect(out[9 + k]).not.toBeNull();
      expect(Math.abs((out[9 + k] as number) - expected)).toBeLessThanOrEqual(0.01);
    });
  });

  it.each([9, 20, 50, 100, 200])("EMA %i equals the independent oracle on a fixed 600-bar series", (len) => {
    const data = fixedSeries(600);
    const got = ema(data, len);
    const want = oracleEma(data, len);
    for (let i = 0; i < data.length; i++) {
      if (want[i] === null) expect(got[i]).toBeNull();
      else expect(Math.abs((got[i] as number) - (want[i] as number))).toBeLessThan(1e-9);
    }
  });

  it("live update of the forming bar only changes the last EMA value", () => {
    const data = fixedSeries(300);
    const before = ema(data, 20);
    const live = data.slice();
    live[live.length - 1] += 1.5; // tick on the forming candle
    const after = ema(live, 20);
    for (let i = 0; i < data.length - 1; i++) expect(after[i]).toBe(before[i]);
    expect(after[after.length - 1]).toBeCloseTo((before[before.length - 1] as number) + 1.5 * (2 / 21), 9);
  });

  it("EMA 9 > EMA 20 > EMA 50 stack holds on a sustained uptrend", () => {
    const up = Array.from({ length: 300 }, (_, i) => 100 + i * 0.5);
    const i = up.length - 1;
    const [e9, e20, e50] = [ema(up, 9)[i]!, ema(up, 20)[i]!, ema(up, 50)[i]!];
    expect(e9).toBeGreaterThan(e20);
    expect(e20).toBeGreaterThan(e50);
  });
});

describe("RSI reference dataset (Wilder)", () => {
  it("matches the StockCharts RSI(14) worked example", () => {
    const out = rsi(SC_RSI_CLOSES, 14);
    expect(out.slice(0, 14).every((v) => v === null)).toBe(true);
    SC_RSI14.forEach((expected, k) => expect(Math.abs((out[14 + k] as number) - expected)).toBeLessThan(0.01));
  });
});

describe("MACD consistency", () => {
  it("MACD line = EMA12 − EMA26 and histogram = MACD − signal", () => {
    const data = fixedSeries(400);
    const m = macd(data, 12, 26, 9);
    const e12 = ema(data, 12);
    const e26 = ema(data, 26);
    for (let i = 30; i < data.length; i++) {
      expect(m.line[i]).toBeCloseTo((e12[i] as number) - (e26[i] as number), 9);
      if (m.signal[i] !== null) expect(m.hist[i]).toBeCloseTo((m.line[i] as number) - (m.signal[i] as number), 9);
    }
  });
});

describe("volume profile value area", () => {
  it("expands from the POC into the heavier neighbour until 70% is enclosed", async () => {
    const { valueArea } = await import("./math");
    const vols = [1, 2, 10, 30, 20, 5, 1, 12, 2];
    const levels = vols.map((volume, i) => ({ price: 100 + i, volume }));
    const va = valueArea(levels)!;
    expect(va.poc).toBe(103);
    // total 83 → 70% = 58.1: POC 30, +20 (104) = 50, then 10 (102) vs 5 (105) → 102 = 60 ≥ 58.1
    expect(va.vah).toBe(104);
    expect(va.val).toBe(102);
    expect(va.hvn).toContain(107);
    expect(va.lvn).toContain(106);
  });

  it("returns null for series without volume (e.g. ECB reference rates)", async () => {
    const { valueArea } = await import("./math");
    expect(valueArea([{ price: 1, volume: 0 }, { price: 2, volume: 0 }])).toBeNull();
  });
});
