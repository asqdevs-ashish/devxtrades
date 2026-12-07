import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BinanceStream, type StreamState } from "./binanceStream";

/** Minimal stand-in for the browser WebSocket: records every socket so the test can drive open/close/message. */
class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    // Like a browser: the close event arrives later, asynchronously.
    setTimeout(() => this.onclose?.(), 5);
  }
  open() {
    this.onopen?.();
  }
  drop() {
    this.closed = true;
    this.onclose?.();
  }
}
const live = () => FakeSocket.all.filter((s) => !s.closed);

describe("BinanceStream reconnects", () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("backs off with jitter after a drop and reports reconnecting → open", () => {
    const states: StreamState["status"][] = [];
    const s = new BinanceStream("wss://x", () => undefined, undefined, (st) => states.push(st.status));
    s.connect();
    FakeSocket.all[0].open();
    FakeSocket.all[0].drop();
    expect(states.at(-1)).toBe("reconnecting");
    // First retry: 500·2¹ = 1000 ms + up to 250 ms jitter. Nothing before 1 s.
    vi.advanceTimersByTime(999);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(260);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].open();
    expect(states.at(-1)).toBe("open");
    s.close();
  });

  it("caps the delay at about 30 s however many attempts failed", () => {
    const s = new BinanceStream("wss://x", () => undefined);
    s.connect();
    for (let i = 0; i < 12; i++) {
      live().at(-1)!.drop();
      vi.advanceTimersByTime(30_260);
    }
    // One socket per attempt, never a burst.
    expect(FakeSocket.all.length).toBe(13);
    s.close();
  });

  it("a socket that opens and drops at once keeps backing off; data or 10 s open starts the backoff over", () => {
    const s = new BinanceStream("wss://x", () => undefined);
    s.connect();
    const flap = () => {
      const ws = live().at(-1)!;
      ws.open();
      ws.drop();
    };
    flap(); // attempt 1: 1000–1250 ms
    vi.advanceTimersByTime(1_260);
    expect(FakeSocket.all).toHaveLength(2);
    flap(); // attempt 2: 2000–2250 ms — not back to 1 s just because it opened
    vi.advanceTimersByTime(1_300);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.all).toHaveLength(3);

    // A socket that delivers data is healthy: the next drop retries after the first step again.
    let ws = live().at(-1)!;
    ws.open();
    ws.onmessage?.({ data: JSON.stringify({ data: { e: "kline", k: { t: 1, o: "1", h: "1", l: "1", c: "1", v: "1", x: false } } }) });
    ws.drop();
    vi.advanceTimersByTime(1_260);
    expect(FakeSocket.all).toHaveLength(4);

    // So is one that stayed open for 10 s, even on a quiet market.
    flap(); // attempt 2 again
    vi.advanceTimersByTime(2_260);
    expect(FakeSocket.all).toHaveLength(5);
    ws = live().at(-1)!;
    ws.open();
    vi.advanceTimersByTime(10_000);
    ws.drop();
    vi.advanceTimersByTime(1_260);
    expect(FakeSocket.all).toHaveLength(6);
    s.close();
  });

  it("a late close from a replaced socket never starts a second connection", () => {
    const s = new BinanceStream("wss://x", () => undefined);
    s.connect();
    FakeSocket.all[0].open();
    s.restart("No data for 45s");
    vi.advanceTimersByTime(2_000); // old socket's close event (5 ms) + backoff
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].open();
    vi.advanceTimersByTime(60_000);
    expect(live()).toHaveLength(1);
    s.close();
  });

  it("reconnectNow skips the backoff while disconnected and does nothing while connected", () => {
    const s = new BinanceStream("wss://x", () => undefined);
    s.connect();
    FakeSocket.all[0].open();
    s.reconnectNow();
    expect(FakeSocket.all).toHaveLength(1);
    FakeSocket.all[0].drop();
    s.reconnectNow();
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(60_000); // the cancelled backoff timer must not open a third
    expect(FakeSocket.all).toHaveLength(2);
    s.close();
  });

  it("ignores messages from a replaced socket and stops after close()", () => {
    const got: number[] = [];
    const s = new BinanceStream("wss://x", (c) => got.push(c.c));
    s.connect();
    const first = FakeSocket.all[0];
    first.open();
    s.restart("stale");
    first.onmessage?.({ data: JSON.stringify({ data: { e: "kline", k: { t: 1, o: "1", h: "1", l: "1", c: "9", v: "1", x: false } } }) });
    expect(got).toEqual([]);
    s.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });
});
