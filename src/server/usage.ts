import { getDb, writeBehind } from "./db";
import { ProviderError, type ProviderId } from "@/lib/market/types";

/**
 * Free-tier request budgets. A request that would exceed the published free limit is refused locally
 * (status RATE LIMITED) instead of burning the user's quota or triggering an upstream ban.
 * Daily counters are persisted in SQLite so a restart does not reset them.
 *
 * On top of the local count, a provider can report its own view (Twelve Data: `api-credits-used` /
 * `api-credits-left` headers) and say "429, wait": both are respected, so a key shared with another app or another
 * DEVXTRADES window cannot be driven into a retry storm. Nothing here ever turns a refusal into a success.
 */
export interface Budget {
  perMinute?: number;
  perDay?: number;
  /** Day boundary used by the provider. */
  resetsAt: "utc-midnight";
  /**
   * Credits per minute kept free for high-priority requests (opening a chart). Low-priority requests (quote polls,
   * background alert checks) are deferred once fewer than this many credits are left in the current minute.
   */
  headroom?: number;
}

export const BUDGETS: Partial<Record<string, Budget>> = {
  // Twelve Data Basic: 8 credits/min, 800/day (https://twelvedata.com/pricing, 2026-12-01)
  twelvedata: { perMinute: 8, perDay: 800, resetsAt: "utc-midnight", headroom: 2 },
  // Alpha Vantage free key: 25 requests/day (https://www.alphavantage.co/support/#api-key, 2026-12-01)
  alphavantage: { perMinute: 5, perDay: 25, resetsAt: "utc-midnight" },
};

export type RequestPriority = "high" | "low";

/** What the provider itself last reported about its per-minute credits (Twelve Data response headers). */
export interface UpstreamCredits {
  creditsUsed: number | null;
  creditsLeft: number | null;
  /** When the response carrying these values arrived. */
  at: number;
}

interface ProviderRuntime {
  /** Times of local reservations in the last 60 s (rolling window). */
  window: number[];
  cooldownUntil: number | null;
  cooldownReason: string | null;
  upstream: UpstreamCredits | null;
  /** Daily usage as the provider reported it (Twelve Data /api_usage), with the time it was read. */
  upstreamDaily: { used: number; limit: number | null; at: number } | null;
}

// Kept on globalThis: every route bundle and every dev hot-reload shares one budget per server process.
const g = globalThis as unknown as { __devxUsage?: Map<string, ProviderRuntime> };
g.__devxUsage ??= new Map();
const runtimes = g.__devxUsage;

function runtime(provider: string): ProviderRuntime {
  let r = runtimes.get(provider);
  if (!r) {
    r = { window: [], cooldownUntil: null, cooldownReason: null, upstream: null, upstreamDaily: null };
    runtimes.set(provider, r);
  }
  return r;
}

export function utcDay(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/** Start of the next calendar minute (when Twelve Data resets per-minute credits), plus a small safety margin. */
export function nextMinuteBoundary(now = Date.now()): number {
  return Math.floor(now / 60_000) * 60_000 + 60_000 + 1_000;
}

export function nextUtcMidnight(now = Date.now()): number {
  return Math.floor(now / 86_400_000) * 86_400_000 + 86_400_000 + 5_000;
}

function clock(ts: number): string {
  return new Date(ts).toISOString().slice(11, 19);
}

function dailyCount(provider: string, day = utcDay()): { requests: number; rateLimited: number } {
  try {
    const row = getDb()
      .prepare("SELECT requests, rate_limited FROM api_usage WHERE provider = ? AND day = ?")
      .get(provider, day) as { requests: number; rate_limited: number } | undefined;
    return { requests: row?.requests ?? 0, rateLimited: row?.rate_limited ?? 0 };
  } catch {
    return { requests: 0, rateLimited: 0 };
  }
}

function bump(provider: string, column: "requests" | "rate_limited", by = 1): void {
  // writeBehind never throws: usage tracking must never break a data request. In turso mode the daily count is also
  // persisted so every Function instance (and a redeploy) sees the same free-tier budget.
  writeBehind([
    {
      sql: `INSERT INTO api_usage (provider, day, ${column}) VALUES (?, ?, ?)
         ON CONFLICT(provider, day) DO UPDATE SET ${column} = ${column} + excluded.${column}`,
      args: [provider, utcDay(), by],
    },
  ]);
}

/**
 * Thrown when a low-priority request is postponed to keep credits free for charts. It is still a RATE_LIMITED
 * provider error (never a success); callers may show an earlier real value, labelled DELAYED.
 */
export class DeferredRequestError extends ProviderError {
  readonly deferred = true;
  constructor(provider: ProviderId, message: string) {
    super(provider, message, "RATE_LIMITED");
    this.name = "DeferredRequestError";
  }
}

export function isDeferred(err: unknown): err is DeferredRequestError {
  return err instanceof DeferredRequestError;
}

/** Credits the provider says are left this minute, minus what this process has sent since it said so. */
function upstreamAvailable(r: ProviderRuntime, now: number): number | null {
  const u = r.upstream;
  if (!u || u.creditsLeft === null) return null;
  if (Math.floor(u.at / 60_000) !== Math.floor(now / 60_000)) return null; // a new minute: the provider reset
  // Only requests sent AFTER the report are certainly missing from it (in-flight ones may already be counted):
  // counting them too could invent a "0 left" and a needless cooldown during a burst.
  const sentSince = r.window.filter((t) => t > u.at).length;
  return u.creditsLeft - sentSince;
}

/**
 * Reserve `cost` credits against the provider's budget, or throw RATE_LIMITED without touching the network:
 *  - during a cooldown (provider answered 429, or reported 0 credits left) until its reset time;
 *  - when the provider's own credits-left (this minute) or the local rolling 60 s window would be exceeded;
 *  - when the local daily count would be exceeded;
 *  - low priority only: when fewer than `headroom` credits would remain this minute (DeferredRequestError).
 */
export function reserveRequest(provider: ProviderId | string, cost = 1, opts: { priority?: RequestPriority } = {}): void {
  const budget = BUDGETS[provider];
  if (!budget) {
    bump(provider, "requests", cost);
    return;
  }
  const now = Date.now();
  const r = runtime(provider);
  r.window = r.window.filter((t) => now - t < 60_000);

  if (r.cooldownUntil && r.cooldownUntil > now) {
    throw new ProviderError(
      provider as ProviderId,
      `${r.cooldownReason ?? "Rate limit reached."} Waiting until ${clock(r.cooldownUntil)} UTC (~${Math.ceil((r.cooldownUntil - now) / 1000)}s) before the next request.`,
      "RATE_LIMITED",
    );
  }

  const upstream = upstreamAvailable(r, now);
  if (upstream !== null && upstream - cost < 0) {
    startCooldown(provider, nextMinuteBoundary(now), `The provider reports 0 credits left this minute (another app may be using the same key).`);
    bump(provider, "rate_limited");
    throw new ProviderError(
      provider as ProviderId,
      `The provider reports 0 credits left this minute (another app may be using the same key). Retry after ${clock(r.cooldownUntil!)} UTC.`,
      "RATE_LIMITED",
    );
  }

  if (budget.perMinute && r.window.length + cost > budget.perMinute) {
    bump(provider, "rate_limited");
    const wait = Math.ceil((60_000 - (now - r.window[0])) / 1000);
    throw new ProviderError(
      provider as ProviderId,
      `Free-tier limit: ${budget.perMinute} requests/min reached. Retry in ~${wait}s.`,
      "RATE_LIMITED",
    );
  }
  if (budget.perDay && dailyCount(provider).requests + cost > budget.perDay) {
    bump(provider, "rate_limited");
    throw new ProviderError(
      provider as ProviderId,
      `Free-tier daily limit of ${budget.perDay} requests used. Resets at 00:00 UTC.`,
      "RATE_LIMITED",
    );
  }

  if (opts.priority === "low" && budget.perMinute && budget.headroom) {
    const localLeft = budget.perMinute - r.window.length;
    const left = upstream === null ? localLeft : Math.min(localLeft, upstream);
    if (left - cost < budget.headroom) {
      throw new DeferredRequestError(
        provider as ProviderId,
        `Refresh deferred: ${budget.perMinute - left}/${budget.perMinute} credits used this minute; the last ${budget.headroom} are kept for opening charts.`,
      );
    }
  }

  for (let i = 0; i < cost; i++) r.window.push(now);
  bump(provider, "requests", cost);
}

/** Record the provider's own per-minute credit report (e.g. Twelve Data `api-credits-used` / `api-credits-left`). */
export function noteUpstreamCredits(provider: string, creditsUsed: number | null, creditsLeft: number | null, at = Date.now()): void {
  if (creditsUsed === null && creditsLeft === null) return;
  const r = runtime(provider);
  const prev = r.upstream;
  // Concurrent responses can arrive out of order: within one minute the report with the most credits used is newest.
  if (
    prev &&
    Math.floor(prev.at / 60_000) === Math.floor(at / 60_000) &&
    prev.creditsUsed !== null &&
    creditsUsed !== null &&
    creditsUsed < prev.creditsUsed
  ) {
    return;
  }
  r.upstream = { creditsUsed, creditsLeft, at };
}

export function noteUpstreamDailyUsage(provider: string, used: number, limit: number | null, at = Date.now()): void {
  runtime(provider).upstreamDaily = { used, limit, at };
}

/** Stop sending requests to this provider until `until` (epoch ms). Never shortens an existing cooldown. */
export function startCooldown(provider: string, until: number, reason: string): void {
  const r = runtime(provider);
  if (!r.cooldownUntil || r.cooldownUntil < until) {
    r.cooldownUntil = until;
    r.cooldownReason = reason;
  }
}

export function cooldownUntil(provider: string): number | null {
  const r = runtimes.get(provider);
  return r?.cooldownUntil && r.cooldownUntil > Date.now() ? r.cooldownUntil : null;
}

export function noteUpstreamRateLimit(provider: string): void {
  bump(provider, "rate_limited");
}

/** Test helper: forget in-memory windows, cooldowns and provider reports (daily SQLite counts are kept). */
export function resetUsageRuntime(provider?: string): void {
  if (provider) runtimes.delete(provider);
  else runtimes.clear();
}

export interface UsageSummary {
  provider: string;
  day: string;
  requestsToday: number;
  rateLimitedToday: number;
  perDay: number | null;
  perMinute: number | null;
  /** Requests this server sent in the last 60 s. */
  usedThisMinute: number;
  remainingToday: number | null;
  limited: boolean;
  /** Epoch ms until which no request is sent (after a 429 / 0 credits left), or null. */
  cooldownUntil: number | null;
  cooldownReason: string | null;
  /** Last per-minute credit report from the provider, and whether it is from the current minute. */
  upstream: (UpstreamCredits & { current: boolean }) | null;
  /** Daily usage as reported by the provider at its last check (Twelve Data: Settings → Test connection). */
  upstreamDaily: { used: number; limit: number | null; at: number } | null;
  headroom: number | null;
}

export function usageSummary(provider: string): UsageSummary {
  const budget = BUDGETS[provider];
  const { requests, rateLimited } = dailyCount(provider);
  const now = Date.now();
  const r = runtimes.get(provider);
  const usedThisMinute = (r?.window ?? []).filter((t) => now - t < 60_000).length;
  const remainingToday = budget?.perDay ? Math.max(0, budget.perDay - requests) : null;
  const cooling = r?.cooldownUntil && r.cooldownUntil > now ? r.cooldownUntil : null;
  const upstreamLeft = r ? upstreamAvailable(r, now) : null;
  return {
    provider,
    day: utcDay(),
    requestsToday: requests,
    rateLimitedToday: rateLimited,
    perDay: budget?.perDay ?? null,
    perMinute: budget?.perMinute ?? null,
    usedThisMinute,
    remainingToday,
    limited:
      Boolean(cooling) ||
      (remainingToday !== null && remainingToday <= 0) ||
      (upstreamLeft !== null && upstreamLeft <= 0) ||
      Boolean(budget?.perMinute && usedThisMinute >= budget.perMinute),
    cooldownUntil: cooling,
    cooldownReason: cooling ? (r?.cooldownReason ?? null) : null,
    upstream: r?.upstream ? { ...r.upstream, current: Math.floor(r.upstream.at / 60_000) === Math.floor(now / 60_000) } : null,
    upstreamDaily: r?.upstreamDaily ?? null,
    headroom: budget?.headroom ?? null,
  };
}
