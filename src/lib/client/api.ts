import type { AssetClass, CandleSeries, Instrument, OrderBook, Quote } from "@/lib/market/types";
// Installs the CSRF header / signed-out redirect for every same-origin request (idempotent).
import "./authFetch";

const BASE = "/api/v1";

interface SharedGet {
  promise: Promise<unknown>;
  controller: AbortController;
  /** Callers still waiting with an AbortSignal; callers without a signal pin the request (it is never aborted). */
  waiting: number;
  pinned: boolean;
  abortTimer: ReturnType<typeof setTimeout> | null;
}

const sharedGets = new Map<string, SharedGet>();

/**
 * The DEVXTRADES server ANSWERED, but with an error (HTTP 4xx/5xx). Not a connection problem: the message is the
 * server's own `{ error: { code, message } }` when it sent one.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public path: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** No answer from the DEVXTRADES server at all (server stopped, network down). */
export class ServerUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServerUnreachableError";
  }
}

/** True only when the server could not be reached; an error response from a running server is NOT this. */
export function isServerUnreachable(err: unknown): boolean {
  return err instanceof ServerUnreachableError;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

async function apiErrorFrom(res: Response, path: string): Promise<ApiError> {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: { code?: unknown; message?: unknown } };
    if (body?.error && typeof body.error.message === "string") {
      return new ApiError(res.status, typeof body.error.code === "string" ? body.error.code : `HTTP_${res.status}`, body.error.message, path);
    }
  } catch {
    /* not JSON (e.g. a framework error page) */
  }
  return new ApiError(res.status, `HTTP_${res.status}`, `DEVXTRADES server error (HTTP ${res.status} from ${path}). See the server log.`, path);
}

function abortError(): Error {
  return typeof DOMException !== "undefined" ? new DOMException("The operation was aborted.", "AbortError") : new Error("Aborted");
}

/**
 * GET JSON with in-flight sharing: identical URLs requested while one is already running share that one HTTP
 * request. An AbortSignal only detaches its caller; the request itself is aborted when every caller has left — one
 * task later, so React StrictMode's mount → cleanup → mount (or two panels mounting together) reuses the same
 * request instead of cancelling it and sending a second one.
 */
function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError());
  let shared = sharedGets.get(url);
  if (!shared) {
    const controller = new AbortController();
    const path = url.split("?")[0];
    const promise = fetch(url, { signal: controller.signal, cache: "no-store" }).then(
      async (res) => {
        if (!res.ok) throw await apiErrorFrom(res, path);
        return (await res.json()) as unknown;
      },
      (err: unknown) => {
        if (isAbort(err)) throw err;
        throw new ServerUnreachableError(`Cannot reach the DEVXTRADES server (${path}): ${err instanceof Error ? err.message : "request failed"}`);
      },
    );
    const entry: SharedGet = { promise, controller, waiting: 0, pinned: false, abortTimer: null };
    const forget = () => {
      if (sharedGets.get(url) === entry) sharedGets.delete(url);
    };
    promise.then(forget, forget);
    sharedGets.set(url, entry);
    shared = entry;
  }
  const entry = shared;
  if (entry.abortTimer) {
    clearTimeout(entry.abortTimer);
    entry.abortTimer = null;
  }
  if (!signal) {
    entry.pinned = true;
    return entry.promise as Promise<T>;
  }
  entry.waiting++;
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const leave = () => {
      entry.waiting--;
      if (entry.waiting > 0 || entry.pinned || entry.abortTimer) return;
      entry.abortTimer = setTimeout(() => {
        entry.abortTimer = null;
        if (entry.waiting > 0 || entry.pinned) return;
        if (sharedGets.get(url) === entry) sharedGets.delete(url);
        entry.controller.abort();
      }, 0);
    };
    const onAbort = () => {
      if (done) return;
      done = true;
      leave();
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    entry.promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        if (done) return;
        done = true;
        entry.waiting--;
        resolve(value as T);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        if (done) return;
        done = true;
        entry.waiting--;
        reject(err);
      },
    );
  });
}

/** Test helper. */
export function sharedRequestCount(): number {
  return sharedGets.size;
}

export async function fetchCandles(params: {
  instrumentId: string;
  timeframe: string;
  limit?: number;
  mode: "live" | "demo";
  signal?: AbortSignal;
  provider?: string | null;
  endTime?: number;
  /** "low" for background work (screener): credit-metered providers serve charts first. */
  priority?: "low";
}): Promise<CandleSeries> {
  const q = new URLSearchParams({
    instrument: params.instrumentId,
    timeframe: params.timeframe,
    limit: String(params.limit ?? 500),
    mode: params.mode,
  });
  if (params.provider) q.set("provider", params.provider);
  if (params.endTime) q.set("endTime", String(Math.floor(params.endTime)));
  if (params.priority) q.set("priority", params.priority);
  return getJson<CandleSeries>(`${BASE}/market/candles?${q}`, params.signal);
}

export async function fetchQuotes(
  instrumentIds: string[],
  mode: "live" | "demo",
  signal?: AbortSignal,
  provider?: string | null,
): Promise<Quote[]> {
  if (!instrumentIds.length) return [];
  const q = new URLSearchParams({ instruments: instrumentIds.join(","), mode });
  if (provider && instrumentIds.length === 1) q.set("provider", provider);
  const data = await getJson<{ quotes: Quote[] }>(`${BASE}/market/quote?${q}`, signal);
  return data.quotes;
}

export async function fetchDepth(instrumentId: string, mode: "live" | "demo", limit = 20): Promise<OrderBook> {
  const q = new URLSearchParams({ instrument: instrumentId, mode, limit: String(limit) });
  return getJson<OrderBook>(`${BASE}/market/depth?${q}`);
}

export async function fetchInstruments(assetClass?: AssetClass): Promise<Instrument[]> {
  const q = assetClass ? `?assetClass=${assetClass}` : "";
  const data = await getJson<{ instruments: Instrument[] }>(`${BASE}/instruments${q}`);
  return data.instruments;
}

/** Request budget of one provider (server/usage.ts usageSummary). */
export interface ProviderUsage {
  provider: string;
  day: string;
  requestsToday: number;
  rateLimitedToday: number;
  perDay: number | null;
  perMinute: number | null;
  usedThisMinute: number;
  remainingToday: number | null;
  limited: boolean;
  cooldownUntil: number | null;
  cooldownReason: string | null;
  upstream: { creditsUsed: number | null; creditsLeft: number | null; at: number; current: boolean } | null;
  upstreamDaily: { used: number; limit: number | null; at: number } | null;
  headroom: number | null;
}

/** Twelve Data plan as recorded by Settings → Test connection (server: twelveDataPlan()). */
export interface TwelveDataPlanInfo {
  plan: string;
  source: "test" | "default" | "invalid";
  checkedAt: number | null;
  commodities?: boolean;
  note?: string;
}

/** Last REST success / failure seen by the server for a keyless provider (BiQuote). Times in ms. */
export interface ProviderHealth {
  lastOkAt: number | null;
  lastErrorAt: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  cooldownUntil: number | null;
}

export interface ProviderStatusResponse {
  serverTime: number;
  dataMode: "live" | "demo";
  forexOpen: boolean;
  sessions: string[];
  providers: Array<{
    provider: string;
    label: string;
    configured: boolean;
    missing: string[];
    requiresCredentials: boolean;
    realtime: string;
    historical: string[];
    assetClasses: string[];
    depth: boolean;
    redistributionVerified: boolean;
    docsUrl: string;
    usage?: ProviderUsage;
    plan?: TwelveDataPlanInfo;
    /** BiQuote: this server's last REST success / failure. */
    health?: ProviderHealth;
    /** Set when this provider's status could not be read on the server (the other providers are still listed). */
    error?: string;
  }>;
  redistribution: { verified: boolean; note: string };
  /** Secret-free: mode (sqlite / turso / invalid), engine and host or file path. */
  database?: { mode: "sqlite" | "turso" | "invalid"; engine: string; location: string; error?: string };
  deployment?: { vercel: boolean; environment: string };
}

export async function fetchStatus(): Promise<ProviderStatusResponse> {
  return getJson<ProviderStatusResponse>(`${BASE}/market/status`);
}

export interface ServerCheck {
  /** false only when the server did not answer at all. */
  reachable: boolean;
  /** The server's error message when it answered with an error, or why it could not be reached. */
  error: string | null;
}

/**
 * Server probe. Signed-in pages call the real status check (database, providers), so a server that runs but fails
 * shows "running but its status check failed: <reason>". The public pages (sign-in, offline) have no session and use
 * the public /api/health instead. A signed-out or not-configured answer is not a server failure: the sign-in redirect
 * or the setup notice handles it.
 */
export async function checkServer(): Promise<ServerCheck> {
  const publicPage = typeof window !== "undefined" && ["/login", "/offline"].includes(window.location.pathname);
  try {
    if (publicPage) {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (!res.ok) throw await apiErrorFrom(res, "/api/health");
    } else {
      await fetchStatus();
    }
    return { reachable: true, error: null };
  } catch (err) {
    if (err instanceof ApiError && (err.code === "UNAUTHENTICATED" || err.code === "AUTH_NOT_CONFIGURED")) return { reachable: true, error: null };
    if (err instanceof ApiError) return { reachable: true, error: err.message };
    return { reachable: false, error: err instanceof Error ? err.message : "No answer from the server" };
  }
}