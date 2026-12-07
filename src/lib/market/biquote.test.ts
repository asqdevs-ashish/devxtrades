import { describe, expect, it } from "vitest";
import {
  applyClosedCandle,
  applyTick,
  BIQUOTE_TICK_STALE_MS,
  biquoteFeedStatus,
  biquoteLiveFor,
  closedCandle,
  tickPoint,
} from "./biquote";
import type { Candle } from "./types";

const T0 = Date.parse("2026-12-07T06:44:00Z");
const bar = (t: number, o: number, h: number, l: number, c: number, v = 10): Candle => ({ t, o, h, l, c, v });

describe("biquoteLiveFor", () => {
  it("subscribes the native base interval of the chart timeframe", () => {
    expect(biquoteLiveFor("XAUUSD", "1m")).toEqual({ symbol: "XAUUSD", timeframe: "1m", baseInterval: "1m", bucketSeconds: 60, native: true });
    expect(biquoteLiveFor("XAGUSD", "1D")).toMatchObject({ baseInterval: "1d", bucketSeconds: 86400, native: true });
    expect(biquoteLiveFor("XAUUSD", "3m")).toMatchObject({ baseInterval: "1m", bucketSeconds: 180, native: false });
    expect(biquoteLiveFor("XAUUSD", "2h")).toMatchObject({ baseInterval: "1h", native: false });
    expect(biquoteLiveFor("XAUUSD", "1W")).toMatchObject({ baseInterval: "1d", native: false });
    expect(biquoteLiveFor("XAUUSD", "5s")).toBeNull();
    expect(biquoteLiveFor("", "1m")).toBeNull();
  });
});

describe("tickPoint", () => {
  it("uses mid and BiQuote's ISO timestamp; falls back to (bid+ask)/2; rejects ticks without a price or time", () => {
    expect(tickPoint({ symbol: "XAUUSD", mid: 3768.006, bid: 3767.936, ask: 3768.076, timestamp: "2026-12-07T06:44:26Z" })).toEqual({
      price: 3768.006,
      ts: Date.parse("2026-12-07T06:44:26Z"),
    });
    expect(tickPoint({ symbol: "X", bid: 1, ask: 3, timestamp: "2026-12-07T06:44:26Z" })?.price).toBe(2);
    expect(tickPoint({ symbol: "X", mid: 1, timestamp: "2026.12.07 06:44:26" })).toBeNull(); // MetaTrader `time` format
    expect(tickPoint({ symbol: "X", timestamp: "2026-12-07T06:44:26Z" })).toBeNull();
    expect(tickPoint({ symbol: "X", mid: 0, timestamp: "2026-12-07T06:44:26Z" })).toBeNull();
  });
});

describe("applyTick (live 1m bar)", () => {
  const hist = [bar(T0 - 60_000, 10, 11, 9, 10.5), bar(T0, 10.5, 10.8, 10.4, 10.6, 21)];

  it("same minute: high/low widen, close follows, tick volume + 1; open unchanged", () => {
    const next = applyTick(hist, { price: 10.9, ts: T0 + 30_000 }, 60, T0 + 10_000);
    expect(next[1]).toEqual({ t: T0, o: 10.5, h: 10.9, l: 10.4, c: 10.9, v: 22 });
    expect(next[0]).toBe(hist[0]);
    const lower = applyTick(next, { price: 10.1, ts: T0 + 31_000 }, 60, T0 + 30_000);
    expect(lower[1]).toMatchObject({ h: 10.9, l: 10.1, c: 10.1, v: 23 });
  });

  it("next minute: a new bar opens at the tick price (bucket from the tick's own UTC timestamp)", () => {
    const next = applyTick(hist, { price: 10.7, ts: T0 + 60_000 + 1_000 }, 60, T0);
    expect(next).toHaveLength(3);
    expect(next[2]).toEqual({ t: T0 + 60_000, o: 10.7, h: 10.7, l: 10.7, c: 10.7, v: 1 });
  });

  it("an older minute is ignored (one tick never overwrites a whole REST bar); out-of-order ticks keep the close", () => {
    expect(applyTick(hist, { price: 99, ts: T0 - 30_000 }, 60, T0)).toBe(hist);
    const late = applyTick(hist, { price: 10.95, ts: T0 + 5_000 }, 60, T0 + 20_000);
    expect(late[1]).toMatchObject({ h: 10.95, c: 10.6 });
  });

  it("history not loaded yet → unchanged; aggregated 5m chart buckets ticks by 5 minutes", () => {
    expect(applyTick([], { price: 1, ts: T0 }, 60, 0)).toEqual([]);
    const five = [bar(T0 - 240_000, 10, 11, 9, 10.5)]; // 06:40 bucket
    const next = applyTick(five, { price: 11.5, ts: T0 + 50_000 }, 300, 0);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ t: T0 - 240_000, h: 11.5, c: 11.5 });
  });
});

describe("closed candles (ReceiveCandle)", () => {
  const payload = { symbol: "XAUUSD", interval: "1m", openTime: "2026-12-07T06:44:00Z", open: 3768.325, high: 3768.533, low: 3767.25, close: 3768.109, volume: 0, tickVolume: 192 };

  it("parses the payload; invalid prices or time are rejected, not repaired", () => {
    expect(closedCandle(payload)).toEqual({ t: T0, o: 3768.325, h: 3768.533, l: 3767.25, c: 3768.109, v: 192 });
    expect(closedCandle({ ...payload, high: 1 })).toBeNull();
    expect(closedCandle({ ...payload, openTime: "nope" })).toBeNull();
    expect(closedCandle({ ...payload, close: Number.NaN })).toBeNull();
  });

  it("native timeframe: replaces the tick-built bar with BiQuote's own; appends or fills a missed bar in order", () => {
    const official = closedCandle(payload)!;
    const live = [bar(T0 - 60_000, 1, 2, 0.5, 1.5), bar(T0, 3768.3, 3768.4, 3767.9, 3768.0, 150), bar(T0 + 60_000, 3768.1, 3768.1, 3768.1, 3768.1, 1)];
    const replaced = applyClosedCandle(live, official, { native: true, bucketSeconds: 60 });
    expect(replaced[1]).toEqual(official);
    expect(replaced[2]).toBe(live[2]);
    const appended = applyClosedCandle(live.slice(0, 1), official, { native: true, bucketSeconds: 60 });
    expect(appended.map((c) => c.t)).toEqual([T0 - 60_000, T0]);
    const gap = [bar(T0 - 120_000, 1, 2, 0.5, 1.5), bar(T0 + 60_000, 1, 1, 1, 1)];
    expect(applyClosedCandle(gap, official, { native: true, bucketSeconds: 60 }).map((c) => c.t)).toEqual([T0 - 120_000, T0, T0 + 60_000]);
  });

  it("aggregated timeframe: a closed 1m candle only widens high/low of its 5m bucket", () => {
    const official = closedCandle(payload)!;
    const five = [bar(T0 - 240_000, 3768, 3768.4, 3767.5, 3768.2, 400)];
    const next = applyClosedCandle(five, official, { native: false, bucketSeconds: 300 });
    expect(next[0]).toEqual({ t: T0 - 240_000, o: 3768, h: 3768.533, l: 3767.25, c: 3768.2, v: 400 });
    const inside = [bar(T0 - 240_000, 3768, 3769, 3767, 3768.2, 400)];
    expect(applyClosedCandle(inside, official, { native: false, bucketSeconds: 300 })).toBe(inside);
  });
});

describe("biquoteFeedStatus: never LIVE without real ticks", () => {
  const now = Date.parse("2026-12-07T07:00:00Z");
  const base = { connection: "open" as const, subscription: "open", lastTickAt: now - 1_000, subscribedAt: now - 60_000, now };

  it("real ticks on an open market → live", () => {
    expect(biquoteFeedStatus(base)).toMatchObject({ status: "live" });
  });

  it("stream not connected → not decided by the stream (REST state applies)", () => {
    for (const connection of ["connecting", "reconnecting", "closed", "error", null] as const) expect(biquoteFeedStatus({ ...base, connection })).toBeNull();
  });

  it("market closed → closed; symbol unknown to the hub → unavailable", () => {
    expect(biquoteFeedStatus({ ...base, subscription: "closed" })).toMatchObject({ status: "closed" });
    expect(biquoteFeedStatus({ ...base, subscription: "unknown" })).toMatchObject({ status: "unavailable" });
  });

  it("no real tick yet (only the seed) → undecided until the stale limit, then stale", () => {
    expect(biquoteFeedStatus({ ...base, lastTickAt: null })).toBeNull();
    expect(biquoteFeedStatus({ ...base, lastTickAt: null, subscribedAt: now - BIQUOTE_TICK_STALE_MS - 1 })).toMatchObject({ status: "stale" });
  });

  it("ticks stopped for more than 2 minutes → stale with the reason", () => {
    const r = biquoteFeedStatus({ ...base, lastTickAt: now - BIQUOTE_TICK_STALE_MS - 5_000 });
    expect(r).toMatchObject({ status: "stale" });
    expect(r?.note).toMatch(/No BiQuote tick for 125 s/);
  });

  it("REST said closed after the last tick (daily break) → closed; a tick after that REST answer → live again", () => {
    expect(biquoteFeedStatus({ ...base, lastTickAt: now - 200_000, rest: { status: "closed", at: now - 10_000 } })).toMatchObject({ status: "closed" });
    expect(biquoteFeedStatus({ ...base, lastTickAt: now - 1_000, rest: { status: "closed", at: now - 10_000 } })).toMatchObject({ status: "live" });
  });
});
