import { describe, expect, it } from "vitest";
import { parseAvDataArray, parseAvTimeSeries } from "./alphavantage";

describe("Alpha Vantage parsers", () => {
  it("parses FX_DAILY time series ascending", () => {
    const candles = parseAvTimeSeries({
      "Meta Data": { "1. Information": "x" },
      "Time Series FX (Daily)": {
        "2026-11-30": { "1. open": "1.0950", "2. high": "1.0990", "3. low": "1.0880", "4. close": "1.0894" },
        "2026-11-27": { "1. open": "1.0930", "2. high": "1.0970", "3. low": "1.0920", "4. close": "1.0957" },
      },
    } as never);
    expect(candles.map((c) => c.c)).toEqual([1.0957, 1.0894]);
    expect(new Date(candles[0].t).toISOString()).toBe("2026-11-27T00:00:00.000Z");
    expect(candles[0].v).toBe(0);
  });

  it("parses single-value commodity series and skips missing '.' observations", () => {
    const candles = parseAvDataArray({
      name: "Crude Oil Prices WTI",
      interval: "daily",
      data: [
        { date: "2026-11-28", value: "." },
        { date: "2026-11-27", value: "68.40" },
        { date: "2026-11-26", value: "67.90" },
      ],
    } as never);
    expect(candles).toHaveLength(2);
    expect(candles[1]).toMatchObject({ o: 68.4, h: 68.4, l: 68.4, c: 68.4 });
  });

  it("accepts price-keyed history rows", () => {
    const candles = parseAvDataArray({ data: [{ date: "2026-11-27", price: "2650.10" }] } as never);
    expect(candles[0].c).toBe(2650.1);
  });
});
