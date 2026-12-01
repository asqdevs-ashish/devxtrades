import { describe, expect, it } from "vitest";
import {
  adx,
  aggregateTestHelper,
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
} from "./test-helpers";

describe("SMA", () => {
  it("matches hand-computed values", () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });

  it("returns all nulls when there is not enough data", () => {
    expect(sma([1, 2], 5)).toEqual([null, null]);
  });
});

describe("EMA", () => {
  it("seeds with the SMA and then applies 2/(n+1) smoothing", () => {
    // alpha = 0.5 for length 3
    expect(ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });

  it("converges to the steady-state offset on a linear ramp", () => {
    const values = Array.from({ length: 200 }, (_, i) => i);
    const series = ema(values, 20);
    const last = series[series.length - 1] as number;
    // offset = (len - 1) / 2 = 9.5
    expect(last).toBeCloseTo(199 - 9.5, 6);
  });

  it("is stable on a constant series", () => {
    const series = ema(new Array(50).fill(42), 9);
    expect(series[8]).toBe(42);
    expect(series[49]).toBeCloseTo(42, 10);
  });

  it("does not recalculate history when new values arrive (no drift)", () => {
    const base = [10, 11, 12, 13, 14, 15, 16];
    const short = ema(base, 3);
    const extended = ema([...base, 17, 18], 3);
    for (let i = 0; i < short.length; i++) expect(extended[i]).toBe(short[i]);
  });

  it("handles length 1", () => {
    expect(ema([5, 6, 7], 1)).toEqual([5, 6, 7]);
  });
});

describe("WMA", () => {
  it("weights recent values more heavily", () => {
    // weights 1,2,3 => (1*1 + 2*2 + 3*3)/6 = 14/6
    expect((wma([1, 2, 3], 3)[2] as number).toFixed(4)).toBe((14 / 6).toFixed(4));
  });
});

describe("RMA / RSI", () => {
  it("RMA seeds with an SMA", () => {
    expect(rma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.25, 3.125]);
  });

  it("RSI is bounded 0–100", () => {
    const values = Array.from({ length: 100 }, (_, i) => 100 + Math.sin(i / 3) * 10);
    for (const v of rsi(values, 14)) {
      if (v === null) continue;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });

  it("RSI is 100 for a monotonic rise and 0 for a monotonic fall", () => {
    const up = Array.from({ length: 40 }, (_, i) => 100 + i);
    const down = Array.from({ length: 40 }, (_, i) => 100 - i);
    expect(rsi(up, 14)[30]).toBe(100);
    expect(rsi(down, 14)[30]).toBe(0);
  });
});

describe("ATR", () => {
  it("equals the constant true range for constant-range candles", () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({
      t: i * 60_000,
      o: 100,
      h: 101,
      l: 99,
      c: 100,
      v: 10,
    }));
    const a = atr(candles, 14);
    expect(a[30]).toBeCloseTo(2, 8);
    expect(trueRange(candles)[10]).toBe(2);
  });
});

describe("Bollinger Bands", () => {
  it("upper - mid equals mult * stdev", () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const bb = bollinger(values, 5, 2);
    const sd = stdev(values, 5)[6] as number;
    expect(bb.upper[6] as number).toBeCloseTo((bb.mid[6] as number) + 2 * sd, 10);
  });
});

describe("ADX", () => {
  it("rises above 25 in a sustained trend", () => {
    const candles = Array.from({ length: 120 }, (_, i) => ({
      t: i * 60_000,
      o: 100 + i,
      h: 101 + i,
      l: 99.5 + i,
      c: 100.5 + i,
      v: 100,
    }));
    const a = adx(candles, 14).adx[100] as number;
    expect(a).toBeGreaterThan(25);
  });
});

describe("Supertrend", () => {
  it("tracks below price during an uptrend", () => {
    const candles = Array.from({ length: 80 }, (_, i) => ({
      t: i * 60_000,
      o: 100 + i * 0.5,
      h: 101 + i * 0.5,
      l: 99 + i * 0.5,
      c: 100.5 + i * 0.5,
      v: 100,
    }));
    const st = supertrend(candles, 10, 3);
    const lastIdx = candles.length - 1;
    expect(st.direction[lastIdx]).toBe(1);
    expect(st.supertrend[lastIdx] as number).toBeLessThan(candles[lastIdx].c);
  });
});

describe("VWAP", () => {
  it("weights by volume within a session", () => {
    const candles = [
      { t: 0, o: 10, h: 10, l: 10, c: 10, v: 1 },
      { t: 60_000, o: 20, h: 20, l: 20, c: 20, v: 3 },
    ];
    const v = vwap(candles, true);
    expect(v[1] as number).toBeCloseTo(17.5, 8);
  });
});

describe("candle aggregation", () => {
  it("aggregates OHLCV without losing the first open or last close", () => {
    const minutes = Array.from({ length: 6 }, (_, i) => ({
      t: i * 60_000,
      o: 100 + i,
      h: 110 + i,
      l: 90 + i,
      c: 105 + i,
      v: 10,
    }));
    const out = aggregateTestHelper(minutes, 300, 60);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ t: 0, o: 100, h: 114, l: 90, c: 109, v: 50 });
  });
});