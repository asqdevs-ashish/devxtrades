/**
 * Client polling cadence. Providers whose free tier is metered in credits (Twelve Data Basic: 8/min, 800/day;
 * Alpha Vantage: 25/day) are polled once a minute at most — the server caches their answers for slightly less
 * than that, so one browser tab costs at most one credit per symbol per minute however many panels show it.
 * Unmetered providers keep the caller's cadence.
 */
export const METERED_PROVIDERS: ReadonlySet<string> = new Set(["twelvedata", "alphavantage"]);
export const METERED_POLL_MS = 60_000;
export const DEFAULT_CANDLE_POLL_MS = 30_000;

export function isMetered(provider: string | null | undefined): boolean {
  return Boolean(provider && METERED_PROVIDERS.has(provider));
}

export function quotePollMs(provider: string | null | undefined, baseMs: number): number {
  return isMetered(provider) ? Math.max(baseMs, METERED_POLL_MS) : baseMs;
}

export function candlePollMs(provider: string | null | undefined): number {
  return isMetered(provider) ? METERED_POLL_MS : DEFAULT_CANDLE_POLL_MS;
}

/** Metered providers are not polled while the tab is hidden (nobody is looking; credits are kept). */
export function pageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}
