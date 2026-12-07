import type { Page, WebSocketRoute } from "@playwright/test";

/**
 * TEST-ONLY stand-in for the BiQuote SignalR hub (https://biquote.io/hubs/tick), served inside the browser through
 * page.route (negotiate) + page.routeWebSocket, so the hub client in src/lib/client/biquoteHub.ts runs unchanged.
 *
 * Speaks the SignalR JSON hub protocol (records end with 0x1E): handshake {"protocol":"json","version":1} → {};
 * invocations (type 1) are answered with a completion (type 3); pings (type 6) are sent every 5 s so the client's
 * 30 s server timeout never fires. Behaviour copied from the real hub (checked 2026-12-07):
 *  - Subscribe(symbols) → one SEED tick per symbol (last known quote) + ReceiveSubscriptionState [{symbol, state, …}];
 *    a symbol it does not carry gets state "unknown" and no seed;
 *  - SubscribeCandles(symbols, interval): interval outside 1m…1d → HubException (completion with an error);
 *  - ReceiveTick / ReceiveCandle are pushed by the test (tick(), candle());
 *  - subscriptions belong to one connection: a reconnect starts with none.
 * Like the real hub, CORS allows every origin without credentials.
 */
const RS = "\x1e";
const INTERVALS = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"];

export interface HubCall {
  at: number;
  socket: number;
  target: string;
  args: any[];
}

const iso = (t: number) => new Date(Math.floor(t / 1000) * 1000).toISOString().replace(".000Z", "Z");

export class BiquoteHubMock {
  calls: HubCall[] = [];
  negotiations = 0;
  /** What ReceiveSubscriptionState reports, and the seed tick's age. */
  market: "open" | "closed" = "open";
  /** Seed tick time while closed (the REST mock's fixed last quote). */
  closedAt = Date.now() - 3 * 86_400_000;
  /** Symbols the hub carries, with the seed price. */
  carried: Record<string, number> = { XAUUSD: 3000, XAGUSD: 40, EURUSD: 1.1, GBPUSD: 1.3, USOIL: 80, UKOIL: 85 };
  private sockets: WebSocketRoute[] = [];
  private open = new Set<number>();
  private timers: ReturnType<typeof setInterval>[] = [];
  /** While set, negotiate requests wait (keeps the client in "reconnecting" long enough to look at). */
  private gate: { promise: Promise<void>; release: () => void } | null = null;

  async install(page: Page): Promise<void> {
    await page.route(/^https:\/\/biquote\.io\/hubs\/tick\/negotiate/, async (route) => {
      const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      if (this.gate) await this.gate.promise;
      this.negotiations += 1;
      const n = this.negotiations;
      return route.fulfill({
        status: 200,
        headers: { ...cors, "Content-Type": "application/json" },
        body: JSON.stringify({
          negotiateVersion: 1,
          connectionId: `e2e-conn-${n}`,
          connectionToken: `e2e-token-${n}`,
          availableTransports: [{ transport: "WebSockets", transferFormats: ["Text", "Binary"] }],
        }),
      });
    });
    await page.routeWebSocket(/^wss:\/\/biquote\.io\/hubs\/tick/, (ws) => this.accept(ws));
  }

  /** Socket index of the current connection (0 = first). */
  get socketCount(): number {
    return this.sockets.length;
  }

  private accept(ws: WebSocketRoute): void {
    const id = this.sockets.push(ws) - 1;
    this.open.add(id);
    let handshaken = false;
    let buffer = "";
    const ping = setInterval(() => this.send(id, { type: 6 }), 5_000);
    this.timers.push(ping);
    ws.onClose(() => {
      this.open.delete(id);
      clearInterval(ping);
    });
    ws.onMessage((message) => {
      buffer += typeof message === "string" ? message : message.toString("utf8");
      for (let i = buffer.indexOf(RS); i >= 0; i = buffer.indexOf(RS)) {
        const frame = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        if (!handshaken) {
          handshaken = true;
          this.raw(id, `{}${RS}`);
          continue;
        }
        const msg = JSON.parse(frame) as { type: number; invocationId?: string; target?: string; arguments?: any[] };
        if (msg.type === 1 && msg.target) this.invoked(id, msg.target, msg.arguments ?? [], msg.invocationId);
      }
    });
  }

  private invoked(id: number, target: string, args: any[], invocationId?: string): void {
    this.calls.push({ at: Date.now(), socket: id, target, args });
    if (target === "SubscribeCandles" && !INTERVALS.includes(args[1])) {
      if (invocationId) this.send(id, { type: 3, invocationId, error: `An unexpected error occurred invoking 'SubscribeCandles' on the server. HubException: Invalid interval '${args[1]}'` });
      return;
    }
    if (invocationId) this.send(id, { type: 3, invocationId, result: null });
    if (target === "Subscribe") {
      const symbols = (args[0] ?? []) as string[];
      for (const s of symbols) {
        if (!(s in this.carried)) continue;
        this.send(id, { type: 1, target: "ReceiveTick", arguments: [this.tickPayload(s, this.carried[s], this.market === "open" ? Date.now() - 1_000 : this.closedAt)] });
      }
      this.send(id, {
        type: 1,
        target: "ReceiveSubscriptionState",
        arguments: [
          symbols.map((s) =>
            s in this.carried
              ? { symbol: s, state: this.market, quoteAgeSeconds: this.market === "open" ? 1 : Math.round((Date.now() - this.closedAt) / 1000), seeded: true }
              : { symbol: s, state: "unknown", quoteAgeSeconds: null, seeded: false },
          ),
        ],
      });
    }
  }

  private tickPayload(symbol: string, mid: number, ts: number) {
    return {
      symbol,
      bid: +(mid - 0.05).toFixed(3),
      ask: +(mid + 0.05).toFixed(3),
      mid,
      last: 0,
      volume: 0,
      high: +(mid * 1.01).toFixed(3),
      low: +(mid * 0.99).toFixed(3),
      dayDiffPercent: 0.42,
      timestamp: iso(ts),
      time: "2026.12.07 06:44:26",
      marketState: this.market,
      stale: false,
      quoteAgeSeconds: 0,
    };
  }

  private raw(id: number, text: string): void {
    if (!this.open.has(id)) return;
    try {
      this.sockets[id].send(text);
    } catch {
      this.open.delete(id);
    }
  }

  private send(id: number, msg: unknown): void {
    this.raw(id, JSON.stringify(msg) + RS);
  }

  private current(): number {
    return this.sockets.length - 1;
  }

  /** A real (non-seed) tick at BiQuote time `ts` on the current connection. */
  tick(symbol: string, mid: number, ts: number): void {
    this.send(this.current(), { type: 1, target: "ReceiveTick", arguments: [this.tickPayload(symbol, mid, ts)] });
  }

  /** A closed candle on the current connection. */
  candle(symbol: string, interval: string, bar: { t: number; o: number; h: number; l: number; c: number; tickVolume: number }): void {
    this.send(this.current(), {
      type: 1,
      target: "ReceiveCandle",
      arguments: [{ symbol, interval, openTime: iso(bar.t), open: bar.o, high: bar.h, low: bar.l, close: bar.c, volume: 0, tickVolume: bar.tickVolume }],
    });
  }

  /** The hub drops the current connection (network blip / server restart). */
  async drop(): Promise<void> {
    const id = this.current();
    this.open.delete(id);
    await this.sockets[id]?.close({ code: 1011, reason: "e2e: connection dropped" });
  }

  holdNegotiate(): void {
    let release = () => {};
    const promise = new Promise<void>((r) => (release = r));
    this.gate = { promise, release };
  }

  releaseNegotiate(): void {
    this.gate?.release();
    this.gate = null;
  }

  callsOf(target: string, from = 0): HubCall[] {
    return this.calls.filter((c) => c.target === target && c.at >= from);
  }

  dispose(): void {
    this.releaseNegotiate();
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.open.clear();
  }
}
