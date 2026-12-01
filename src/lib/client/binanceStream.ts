import type { Candle } from "@/lib/market/types";
import type { BinanceCombinedMessage } from "@/lib/market/streams";

export interface StreamState {
  status: "connecting" | "open" | "reconnecting" | "closed" | "error";
  lastMessageAt: number | null;
  reconnects: number;
  lastError: string | null;
}

/**
 * Binance public combined-stream client.
 * - Pings are answered by the browser automatically; the server also sends pings every 20s.
 * - We rotate the socket every 21 hours, before Binance's 24h forced disconnect.
 * - Reconnect uses exponential backoff with jitter.
 */
export class BinanceStream {
  private ws: WebSocket | null = null;
  private url: string;
  private closed = false;
  private reconnectAttempt = 0;
  private rotationTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private state: StreamState = { status: "closed", lastMessageAt: null, reconnects: 0, lastError: null };

  constructor(
    url: string,
    private onKline: (candle: Candle, closed: boolean) => void,
    private onBook?: (bid: number, ask: number) => void,
    private onState?: (state: StreamState) => void,
    private volumeField: "v" | "q" = "v",
  ) {
    this.url = url;
  }

  connect(): void {
    this.closed = false;
    this.open();
  }

  private open(): void {
    if (this.closed) return;
    this.setState({ status: this.reconnectAttempt === 0 ? "connecting" : "reconnecting" });
    try {
      this.ws = new WebSocket(this.url);
    } catch (err) {
      this.scheduleReconnect(err instanceof Error ? err.message : "WebSocket failed");
      return;
    }
    this.ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.setState({ status: "open", lastError: null });
      this.scheduleRotation();
    };
    this.ws.onmessage = (event) => {
      this.setState({ lastMessageAt: Date.now() });
      let msg: BinanceCombinedMessage;
      try {
        msg = JSON.parse(event.data as string) as BinanceCombinedMessage;
      } catch {
        return;
      }
      const data = msg.data;
      if (!data) return;
      if (data.e === "kline" || data.k) {
        const k = data.k;
        if (!k) return;
        this.onKline(
          {
            t: k.t,
            o: Number(k.o),
            h: Number(k.h),
            l: Number(k.l),
            c: Number(k.c),
            v: Number(this.volumeField === "q" ? (k.q ?? k.v) : k.v),
          },
          Boolean(k.x),
        );
      } else if (data.b && data.a) {
        const bid = Number(data.b);
        const ask = Number(data.a);
        if (Number.isFinite(bid) && Number.isFinite(ask)) this.onBook?.(bid, ask);
      }
    };
    this.ws.onerror = () => {
      this.setState({ status: "error", lastError: "WebSocket error" });
    };
    this.ws.onclose = () => {
      if (this.closed) {
        this.setState({ status: "closed" });
        return;
      }
      this.scheduleReconnect("Connection closed by server");
    };
  }

  private scheduleRotation(): void {
    if (this.rotationTimer) clearTimeout(this.rotationTimer);
    // Rotate before Binance's 24h limit.
    this.rotationTimer = setTimeout(() => {
      this.rotate();
    }, 21 * 60 * 60 * 1000);
  }

  private rotate(): void {
    const old = this.ws;
    this.ws = null;
    try {
      old?.close(1000, "rotation");
    } catch {
      /* ignore */
    }
    this.open();
  }

  private scheduleReconnect(reason: string): void {
    if (this.closed) return;
    this.reconnectAttempt += 1;
    const delay = Math.min(30_000, 500 * 2 ** Math.min(6, this.reconnectAttempt)) + Math.random() * 250;
    this.setState({
      status: "reconnecting",
      reconnects: this.reconnectAttempt,
      lastError: reason,
    });
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.open(), delay);
  }

  private setState(patch: Partial<StreamState>): void {
    this.state = { ...this.state, ...patch };
    this.onState?.({ ...this.state });
  }

  close(): void {
    this.closed = true;
    if (this.rotationTimer) clearTimeout(this.rotationTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try {
      this.ws?.close(1000, "client closed");
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.setState({ status: "closed" });
  }

  getState(): StreamState {
    return { ...this.state };
  }
}