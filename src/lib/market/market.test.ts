import { describe, expect, it } from "vitest";
import { aggregateCandles, bucketStart, planTimeframe, supportedTimeframes } from "./timeframes";
import { LiveBucketAggregator } from "./liveAggregator";
import { ALL_INSTRUMENTS, getInstrument } from "./instruments";
import { liveStreamFor } from "./streams";
import type { Candle } from "./types";

describe("timeframe planner", () => {
  it("never claims an interval Binance spot does not have", () => {
    expect(planTimeframe("binance", "45m")).toEqual({ base: "15m", native: false });
    expect(planTimeframe("binance", "3h")).toEqual({ base: "1h", native: false });
    expect(planTimeframe("binance", "5s")).toEqual({ base: "1s", native: false });
    expect(planTimeframe("binance", "1s")).toEqual({ base: "1s", native: true });
  });

  it("futures have no second bars", () => {
    expect(planTimeframe("binance-futures", "1s")).toBeNull();
    expect(planTimeframe("binance-futures", "30s")).toBeNull();
  });

  it("only aggregates from exact divisors", () => {
    // Kraken has 4h but 6h must come from 1h (4h bars straddle 6h boundaries).
    expect(planTimeframe("kraken", "6h")).toEqual({ base: "1h", native: false });
    expect(planTimeframe("coinbase", "4h")).toEqual({ base: "1h", native: false });
    expect(planTimeframe("coinbase", "1s")).toBeNull();
  });

  it("end-of-day sources expose daily-and-above only", () => {
    expect(supportedTimeframes("frankfurter")).toEqual(["1D", "1W", "1M"]);
    expect(supportedTimeframes("alphavantage")).toEqual(["1D", "1W", "1M"]);
    expect(planTimeframe("frankfurter", "1h")).toBeNull();
  });

  it("weekly buckets start Monday 00:00 UTC, monthly on the 1st", () => {
    const thu = Date.UTC(2026, 10, 26, 13);
    expect(new Date(bucketStart(thu, 604800)).toISOString()).toBe("2026-11-23T00:00:00.000Z");
    expect(new Date(bucketStart(thu, 2592000)).toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });

  it("aggregates 15m bars into 45m bars with correct OHLCV", () => {
    const t0 = Date.UTC(2026, 0, 1, 0, 0);
    const bars: Candle[] = [
      { t: t0, o: 10, h: 12, l: 9, c: 11, v: 1 },
      { t: t0 + 900e3, o: 11, h: 15, l: 10, c: 14, v: 2 },
      { t: t0 + 1800e3, o: 14, h: 14, l: 8, c: 9, v: 3 },
      { t: t0 + 2700e3, o: 9, h: 10, l: 9, c: 10, v: 4 },
    ];
    const out = aggregateCandles(bars, 2700, 900);
    expect(out).toEqual([
      { t: t0, o: 10, h: 15, l: 8, c: 9, v: 6 },
      { t: t0 + 2700e3, o: 9, h: 10, l: 9, c: 10, v: 4 },
    ]);
  });
});

describe("live bucket aggregation (stream)", () => {
  it("builds a 5s bar from 1s klines without double-counting the REST bar", () => {
    const t = Date.UTC(2026, 0, 1, 0, 0, 0);
    // REST already returned the 5s bar for [t, t+5s) containing 1s bars t..t+2 (t+2 partial, v=0.5 so far).
    const rest: Candle = { t, o: 100, h: 102, l: 99, c: 101, v: 3.5 };
    const agg = new LiveBucketAggregator(5);
    let bar = agg.apply(rest, { t: t + 2000, o: 101, h: 101.5, l: 100.5, c: 101.2, v: 0.5 });
    expect(bar).toMatchObject({ t, o: 100, h: 102, l: 99, c: 101.2, v: 3.5 });
    bar = agg.apply(bar, { t: t + 2000, o: 101, h: 103, l: 100.5, c: 102.5, v: 1.0 });
    expect(bar).toMatchObject({ h: 103, c: 102.5, v: 4.0 });
    bar = agg.apply(bar, { t: t + 3000, o: 102.5, h: 102.6, l: 98, c: 98.5, v: 2 });
    expect(bar).toMatchObject({ o: 100, h: 103, l: 98, c: 98.5, v: 6.0 });
    // Next bucket starts fresh from the first sub-bar.
    const next = agg.apply(bar, { t: t + 5000, o: 98.5, h: 99, l: 98, c: 98.7, v: 0.2 });
    expect(next).toEqual({ t: t + 5000, o: 98.5, h: 99, l: 98, c: 98.7, v: 0.2 });
  });

  it("stream descriptors subscribe to the native base interval", () => {
    expect(liveStreamFor("crypto:binance:BTCUSDT", "45m")).toMatchObject({ baseInterval: "15m", bucketSeconds: 2700 });
    expect(liveStreamFor("crypto:binance:BTCUSDT", "1D")?.streams[0]).toBe("btcusdt@kline_1d");
    expect(liveStreamFor("crypto:binance-coinm:BTCUSD_PERP", "1h")).toMatchObject({ provider: "binance-coinm", volumeField: "q" });
    expect(liveStreamFor("forex:EUR_USD", "1h")).toBeNull();
    // USD-M futures: klines on /market, book ticker on /public (two sockets).
    const usdm = liveStreamFor("crypto:binance-futures:BTCUSDT", "1m")!;
    expect(usdm.url).toBe("wss://fstream.binance.com/market/stream?streams=btcusdt@kline_1m");
    expect(usdm.bookUrl).toBe("wss://fstream.binance.com/public/stream?streams=btcusdt@bookTicker");
  });
});

describe("instrument catalogue rules", () => {
  it("contains only forex, crypto and commodities", () => {
    expect(new Set(ALL_INSTRUMENTS.map((i) => i.assetClass))).toEqual(new Set(["forex", "crypto", "commodity"]));
  });

  it("keeps exchange-specific crypto instruments separate", () => {
    const btc = ALL_INSTRUMENTS.filter((i) => i.base === "BTC" && i.assetClass === "crypto");
    expect(new Set(btc.map((i) => i.id)).size).toBe(btc.length);
    for (const i of btc) expect(i.sources).toHaveLength(1);
  });

  it("does not list exchange futures as commodity sources, and labels every source", () => {
    for (const i of ALL_INSTRUMENTS.filter((x) => x.assetClass === "commodity")) {
      for (const s of i.sources) {
        expect(["cfd", "reference", "spot"]).toContain(s.kind);
        expect(s.label).toBeTruthy();
      }
    }
  });

  it("monthly reference series are separate from CFD instruments", () => {
    expect(getInstrument("commodity:COPPER_GLOBAL_M")?.sources[0].provider).toBe("alphavantage");
    expect(getInstrument("commodity:XCU_USD")?.sources.map((s) => s.provider)).toEqual(["oanda"]);
  });

  it("ids are unique", () => {
    expect(new Set(ALL_INSTRUMENTS.map((i) => i.id)).size).toBe(ALL_INSTRUMENTS.length);
  });
});
