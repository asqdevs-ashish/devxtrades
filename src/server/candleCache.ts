import { getDb } from "./db";
import type { Candle } from "@/lib/market/types";

/**
 * Persistent candle cache for slow-moving, quota-limited sources (Alpha Vantage, Frankfurter).
 * It is a quota saver, not a source of truth: every cached response keeps its original fetch time and
 * provider timestamp so the UI can show HISTORICAL / STALE correctly.
 */
export interface CachedCandles {
  candles: Candle[];
  exchangeTs: number | null;
  fetchedAt: number;
}

export function readCandleCache(provider: string, symbol: string, timeframe: string): CachedCandles | null {
  try {
    const row = getDb()
      .prepare(
        "SELECT candles_json, exchange_ts, fetched_at FROM candle_cache WHERE provider = ? AND provider_symbol = ? AND timeframe = ?",
      )
      .get(provider, symbol, timeframe) as { candles_json: string; exchange_ts: number | null; fetched_at: number } | undefined;
    if (!row) return null;
    return { candles: JSON.parse(row.candles_json) as Candle[], exchangeTs: row.exchange_ts, fetchedAt: row.fetched_at };
  } catch {
    return null;
  }
}

export function writeCandleCache(
  provider: string,
  symbol: string,
  timeframe: string,
  candles: Candle[],
  exchangeTs: number | null,
): void {
  try {
    getDb()
      .prepare(
        `INSERT INTO candle_cache (provider, provider_symbol, timeframe, fetched_at, exchange_ts, candles_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider, provider_symbol, timeframe) DO UPDATE SET fetched_at = excluded.fetched_at,
           exchange_ts = excluded.exchange_ts, candles_json = excluded.candles_json`,
      )
      .run(provider, symbol, timeframe, Date.now(), exchangeTs, JSON.stringify(candles));
  } catch {
    /* cache is best-effort */
  }
}

/** Load through the cache: fresh entries (< ttl) are returned without touching the network. */
export async function cachedCandles(
  provider: string,
  symbol: string,
  timeframe: string,
  ttlMs: number,
  loader: () => Promise<{ candles: Candle[]; exchangeTs: number | null }>,
): Promise<CachedCandles & { fromCache: boolean }> {
  const hit = readCandleCache(provider, symbol, timeframe);
  if (hit && Date.now() - hit.fetchedAt < ttlMs) return { ...hit, fromCache: true };
  try {
    const fresh = await loader();
    if (fresh.candles.length) writeCandleCache(provider, symbol, timeframe, fresh.candles, fresh.exchangeTs);
    return { ...fresh, fetchedAt: Date.now(), fromCache: false };
  } catch (err) {
    // Serve an older cached copy rather than nothing, but the caller marks it stale.
    if (hit) return { ...hit, fromCache: true };
    throw err;
  }
}
