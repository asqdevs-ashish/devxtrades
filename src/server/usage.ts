import { getDb } from "./db";
import { ProviderError, type ProviderId } from "@/lib/market/types";

/**
 * Free-tier request budgets. A request that would exceed the published free limit is refused locally
 * (status RATE LIMITED) instead of burning the user's quota or triggering an upstream ban.
 * Daily counters are persisted in SQLite so a restart does not reset them.
 */
export interface Budget {
  perMinute?: number;
  perDay?: number;
  /** Day boundary used by the provider. */
  resetsAt: "utc-midnight";
}

export const BUDGETS: Partial<Record<string, Budget>> = {
  // Twelve Data Basic: 8 credits/min, 800/day (https://twelvedata.com/pricing, 2026-12-01)
  twelvedata: { perMinute: 8, perDay: 800, resetsAt: "utc-midnight" },
  // Alpha Vantage free key: 25 requests/day (https://www.alphavantage.co/support/#api-key, 2026-12-01)
  alphavantage: { perMinute: 5, perDay: 25, resetsAt: "utc-midnight" },
};

const minuteWindows = new Map<string, number[]>();

export function utcDay(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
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

function bump(provider: string, column: "requests" | "rate_limited"): void {
  try {
    getDb()
      .prepare(
        `INSERT INTO api_usage (provider, day, ${column}) VALUES (?, ?, 1)
         ON CONFLICT(provider, day) DO UPDATE SET ${column} = ${column} + 1`,
      )
      .run(provider, utcDay());
  } catch {
    /* usage tracking must never break a data request */
  }
}

/** Reserve one request against the provider's free budget or throw RATE_LIMITED. */
export function reserveRequest(provider: ProviderId | string, cost = 1): void {
  const budget = BUDGETS[provider];
  if (!budget) {
    bump(provider, "requests");
    return;
  }
  const now = Date.now();
  const window = (minuteWindows.get(provider) ?? []).filter((t) => now - t < 60_000);
  if (budget.perMinute && window.length + cost > budget.perMinute) {
    minuteWindows.set(provider, window);
    bump(provider, "rate_limited");
    const wait = Math.ceil((60_000 - (now - window[0])) / 1000);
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
  for (let i = 0; i < cost; i++) window.push(now);
  minuteWindows.set(provider, window);
  for (let i = 0; i < cost; i++) bump(provider, "requests");
}

export function noteUpstreamRateLimit(provider: string): void {
  bump(provider, "rate_limited");
}

export interface UsageSummary {
  provider: string;
  day: string;
  requestsToday: number;
  rateLimitedToday: number;
  perDay: number | null;
  perMinute: number | null;
  usedThisMinute: number;
  remainingToday: number | null;
  limited: boolean;
}

export function usageSummary(provider: string): UsageSummary {
  const budget = BUDGETS[provider];
  const { requests, rateLimited } = dailyCount(provider);
  const now = Date.now();
  const usedThisMinute = (minuteWindows.get(provider) ?? []).filter((t) => now - t < 60_000).length;
  const remainingToday = budget?.perDay ? Math.max(0, budget.perDay - requests) : null;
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
      (remainingToday !== null && remainingToday <= 0) ||
      Boolean(budget?.perMinute && usedThisMinute >= budget.perMinute),
  };
}
