import type { HubConnection } from "@microsoft/signalr";
import type { StreamState } from "./binanceStream";
import {
  BIQUOTE_HUB_URL,
  type BiquoteStreamCandle,
  type BiquoteStreamTick,
  type BiquoteSubscriptionState,
} from "@/lib/market/biquote";

/**
 * ONE SignalR connection to the BiQuote hub per page, shared by every chart (BiQuote asks for one connection, not one
 * per symbol). Subscriptions are reference-counted: two charts on XAUUSD 1m cost one Subscribe/SubscribeCandles.
 *
 * - Automatic reconnect with backoff that never gives up while something is subscribed; a failed first start is
 *   retried the same way. Subscriptions do not survive a reconnect, so they are renewed every time and listeners are
 *   told (`onResubscribed`) so they can fill the gap over REST.
 * - The connection is stopped 15 s after the last listener leaves (chart closed / switched to another provider).
 * - The SignalR client is loaded on first use only (code-split): pages without a BiQuote chart never download it.
 * - Handlers are block-bodied: an arrow that returns a value makes the client try to answer a one-way message.
 */
export interface BiquoteHubState extends StreamState {
  /** When the current connection last (re)subscribed: the reference time for "no tick since". */
  subscribedAt: number | null;
}

export interface BiquoteListener {
  symbol: string;
  /** BiQuote interval for SubscribeCandles ("1m" … "1d"); null = ticks only. */
  candleInterval: string | null;
  onTick?: (tick: BiquoteStreamTick, info: { seed: boolean }) => void;
  onCandle?: (candle: BiquoteStreamCandle) => void;
  onSubscription?: (state: BiquoteSubscriptionState) => void;
  onConnection?: (state: BiquoteHubState) => void;
  /** Called after a reconnect (or a retried start) renewed the subscriptions: whatever happened meanwhile was missed. */
  onResubscribed?: () => void;
}

const IDLE_STOP_MS = 15_000;

function backoff(attempt: number): number {
  return Math.min(30_000, 1_000 * 2 ** Math.min(5, attempt)) + Math.floor(Math.random() * 400);
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : err ? String(err) : "unknown error";
}

function bump(map: Map<string, number>, key: string, by: number): number {
  const n = (map.get(key) ?? 0) + by;
  if (n <= 0) map.delete(key);
  else map.set(key, n);
  return Math.max(0, n);
}

class BiquoteHub {
  private conn: HubConnection | null = null;
  private starting = false;
  private listeners = new Set<BiquoteListener>();
  private tickRefs = new Map<string, number>();
  /** key `${interval}|${symbol}` */
  private candleRefs = new Map<string, number>();
  private seedPending = new Set<string>();
  private subStates = new Map<string, BiquoteSubscriptionState>();
  private state: BiquoteHubState = { status: "closed", lastMessageAt: null, reconnects: 0, lastError: null, subscribedAt: null };
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  /** Bumped when a connection is abandoned: its late callbacks are ignored. */
  private generation = 0;
  ticksReceived = 0;
  candlesReceived = 0;

  subscribe(l: BiquoteListener): () => void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.listeners.add(l);
    l.onConnection?.({ ...this.state });
    const known = this.subStates.get(l.symbol);
    if (known) l.onSubscription?.(known);
    const firstTick = bump(this.tickRefs, l.symbol, 1) === 1;
    const candleKey = l.candleInterval ? `${l.candleInterval}|${l.symbol}` : null;
    const firstCandle = candleKey ? bump(this.candleRefs, candleKey, 1) === 1 : false;
    if (this.isOpen()) {
      if (firstTick) this.invokeSubscribe([l.symbol]);
      if (firstCandle && l.candleInterval) this.invoke("SubscribeCandles", [l.symbol], l.candleInterval);
    } else {
      this.ensureStarted();
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.listeners.delete(l);
      const lastTick = bump(this.tickRefs, l.symbol, -1) === 0;
      const lastCandle = candleKey ? bump(this.candleRefs, candleKey, -1) === 0 : false;
      if (lastTick) {
        this.subStates.delete(l.symbol);
        this.seedPending.delete(l.symbol);
      }
      if (this.isOpen()) {
        if (lastTick) this.invoke("Unsubscribe", [l.symbol]);
        if (lastCandle && l.candleInterval) this.invoke("UnsubscribeCandles", [l.symbol], l.candleInterval);
      }
      if (!this.listeners.size) this.scheduleIdleStop();
    };
  }

  /** Manual refresh: retry now instead of waiting for the backoff (no effect while connected or connecting). */
  reconnectNow(): void {
    if (this.conn || this.starting) return;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.attempts = 0;
    if (this.listeners.size) this.ensureStarted();
  }

  debug() {
    return {
      ...this.state,
      listeners: this.listeners.size,
      symbols: [...this.tickRefs.keys()],
      candleSubscriptions: [...this.candleRefs.keys()],
      subscriptionStates: [...this.subStates.values()],
      ticksReceived: this.ticksReceived,
      candlesReceived: this.candlesReceived,
    };
  }

  private isOpen(): boolean {
    return this.conn !== null && this.state.status === "open";
  }

  private setState(patch: Partial<BiquoteHubState>, notify = true): void {
    this.state = { ...this.state, ...patch };
    if (notify) for (const l of [...this.listeners]) l.onConnection?.({ ...this.state });
  }

  private ensureStarted(): void {
    if (this.conn || this.starting || this.restartTimer || !this.listeners.size) return;
    this.starting = true;
    void this.start().finally(() => {
      this.starting = false;
    });
  }

  private async start(): Promise<void> {
    const gen = ++this.generation;
    // A retry after a lost / failed connection: listeners missed whatever happened meanwhile.
    const retry = this.attempts > 0;
    this.setState({ status: this.attempts ? "reconnecting" : "connecting", subscribedAt: null });
    let signalR: typeof import("@microsoft/signalr");
    try {
      signalR = await import("@microsoft/signalr");
    } catch (err) {
      this.retryLater(gen, `The SignalR client could not be loaded: ${message(err)}`);
      return;
    }
    if (gen !== this.generation) return;
    const conn = new signalR.HubConnectionBuilder()
      // BiQuote's CORS is open to every origin WITHOUT credentials. The SignalR client sends credentials by default,
      // which makes the browser block the negotiate request ("Failed to fetch"); there are no cookies to send anyway.
      .withUrl(BIQUOTE_HUB_URL, { withCredentials: false })
      .withAutomaticReconnect({ nextRetryDelayInMilliseconds: (ctx) => backoff(ctx.previousRetryCount) })
      .configureLogging(signalR.LogLevel.None)
      .build();
    conn.on("ReceiveTick", (tick: BiquoteStreamTick) => {
      this.handleTick(gen, tick);
    });
    conn.on("ReceiveCandle", (candle: BiquoteStreamCandle) => {
      this.handleCandle(gen, candle);
    });
    conn.on("ReceiveSubscriptionState", (states: BiquoteSubscriptionState[]) => {
      this.handleSubscriptionStates(gen, states);
    });
    conn.onreconnecting((err) => {
      if (gen !== this.generation) return;
      this.subStates.clear();
      this.setState({ status: "reconnecting", reconnects: this.state.reconnects + 1, lastError: err ? message(err) : "Connection lost", subscribedAt: null });
    });
    conn.onreconnected(() => {
      if (gen !== this.generation) return;
      this.setState({ status: "open", lastError: null });
      void this.subscribeAll(gen, true);
    });
    conn.onclose((err) => {
      if (gen !== this.generation) return;
      this.conn = null;
      this.retryLater(gen, err ? `Stream closed: ${message(err)}` : "Stream closed");
    });
    this.conn = conn;
    try {
      await conn.start();
    } catch (err) {
      if (gen !== this.generation) return;
      this.conn = null;
      this.retryLater(gen, `Cannot connect to the BiQuote stream: ${message(err)}`);
      return;
    }
    if (gen !== this.generation) {
      void conn.stop().catch(() => undefined);
      return;
    }
    this.attempts = 0;
    this.setState({ status: "open", lastError: null });
    await this.subscribeAll(gen, retry);
  }

  private retryLater(gen: number, reason: string): void {
    if (gen !== this.generation || this.restartTimer) return;
    this.subStates.clear();
    if (!this.listeners.size) {
      this.setState({ status: "closed", lastError: reason, subscribedAt: null });
      return;
    }
    this.attempts += 1;
    this.setState({ status: "reconnecting", reconnects: this.state.reconnects + 1, lastError: reason, subscribedAt: null });
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.ensureStarted();
    }, backoff(this.attempts));
  }

  private scheduleIdleStop(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.listeners.size) return;
      this.generation += 1;
      const conn = this.conn;
      this.conn = null;
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
      }
      this.attempts = 0;
      this.subStates.clear();
      this.seedPending.clear();
      this.setState({ status: "closed", subscribedAt: null }, false);
      void conn?.stop().catch(() => undefined);
    }, IDLE_STOP_MS);
  }

  /** (Re)subscribes everything listeners want. A reconnect starts with no subscriptions on the server. */
  private async subscribeAll(gen: number, afterReconnect: boolean): Promise<void> {
    const symbols = [...this.tickRefs.keys()];
    const byInterval = new Map<string, string[]>();
    for (const key of this.candleRefs.keys()) {
      const [interval, symbol] = key.split("|");
      byInterval.set(interval, [...(byInterval.get(interval) ?? []), symbol]);
    }
    const calls: Promise<void>[] = [];
    if (symbols.length) calls.push(this.invokeSubscribe(symbols));
    for (const [interval, syms] of byInterval) calls.push(this.invoke("SubscribeCandles", syms, interval));
    await Promise.all(calls);
    if (gen !== this.generation) return;
    this.setState({ subscribedAt: Date.now() });
    if (afterReconnect) for (const l of [...this.listeners]) l.onResubscribed?.();
  }

  private invokeSubscribe(symbols: string[]): Promise<void> {
    for (const s of symbols) this.seedPending.add(s);
    return this.invoke("Subscribe", symbols);
  }

  private async invoke(method: string, ...args: unknown[]): Promise<void> {
    const conn = this.conn;
    if (!conn) return;
    try {
      await conn.invoke(method, ...args);
    } catch (err) {
      // e.g. HubException "Invalid interval": reported on the chart, never retried in a loop.
      this.setState({ lastError: `${method} failed: ${message(err)}` });
    }
  }

  private handleTick(gen: number, tick: BiquoteStreamTick): void {
    if (gen !== this.generation || !tick || typeof tick.symbol !== "string") return;
    this.ticksReceived += 1;
    this.state.lastMessageAt = Date.now();
    // The first tick after Subscribe is the seed (last known quote): it carries a price but is no sign of a live feed.
    const seed = this.seedPending.delete(tick.symbol);
    for (const l of [...this.listeners]) if (l.symbol === tick.symbol) l.onTick?.(tick, { seed });
  }

  private handleCandle(gen: number, candle: BiquoteStreamCandle): void {
    if (gen !== this.generation || !candle || typeof candle.symbol !== "string") return;
    this.candlesReceived += 1;
    this.state.lastMessageAt = Date.now();
    for (const l of [...this.listeners]) if (l.symbol === candle.symbol && l.candleInterval === candle.interval) l.onCandle?.(candle);
  }

  private handleSubscriptionStates(gen: number, states: BiquoteSubscriptionState[]): void {
    if (gen !== this.generation || !Array.isArray(states)) return;
    for (const s of states) {
      if (!s || typeof s.symbol !== "string") continue;
      this.subStates.set(s.symbol, s);
      if (!s.seeded) this.seedPending.delete(s.symbol);
      for (const l of [...this.listeners]) if (l.symbol === s.symbol) l.onSubscription?.(s);
    }
  }
}

let hub: BiquoteHub | null = null;

function getHub(): BiquoteHub {
  if (!hub) {
    hub = new BiquoteHub();
    if (typeof window !== "undefined") {
      // Diagnostics for automated tests. Added to the existing object (never replaced: ChartPanel keeps a reference).
      const w = window as unknown as { __devx?: Record<string, unknown> };
      (w.__devx ??= {}).biquote = () => hub?.debug();
    }
  }
  return hub;
}

export function subscribeBiquote(listener: BiquoteListener): () => void {
  return getHub().subscribe(listener);
}

export function reconnectBiquote(): void {
  hub?.reconnectNow();
}
