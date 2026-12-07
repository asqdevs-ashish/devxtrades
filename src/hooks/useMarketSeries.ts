"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Candle, CandleSeries, FeedStatus } from "@/lib/market/types";
import { liveStreamFor } from "@/lib/market/streams";
import { fetchCandles, fetchQuotes, isServerUnreachable } from "@/lib/client/api";
import { BinanceStream, type StreamState } from "@/lib/client/binanceStream";
import { useNow } from "@/hooks/useQuotes";
import { LiveBucketAggregator } from "@/lib/market/liveAggregator";
import { candlePollMs, isMetered, pageHidden, quotePollMs } from "@/lib/market/polling";

export interface RefreshResult {
  ok: boolean;
  bars: number;
  provider: string | null;
  status: FeedStatus | null;
  error: string | null;
}

export interface SeriesState {
  candles: Candle[];
  /** instrument|timeframe|mode|provider the candles belong to (lets the chart ignore data of a previous symbol). */
  dataKey: string | null;
  series: CandleSeries | null;
  quote: import("@/lib/market/types").Quote | null;
  loading: boolean;
  refreshing: boolean;
  loadingHistory: boolean;
  hasMoreHistory: boolean;
  error: string | null;
  stream: StreamState | null;
  status: FeedStatus;
  lastUpdate: number | null;
  syntheticNote: string | null;
  /** Fire-and-forget refetch (kept for older callers). */
  reload: () => void;
  /** Refetch candles + quote, reconnect a dropped stream; resolves with the outcome. Keeps loaded history. */
  refresh: () => Promise<RefreshResult>;
  /** Prepend older candles (when the provider supports paging by end time). */
  loadOlder: (beforeTime: number) => void;
}

/** Hard cap on bars kept in memory (live updates + loaded history). */
const MAX_CANDLES = 8000;
/** Live ticks are applied at most this often: indicators are recomputed once per batch, not once per trade. */
const TICK_BATCH_MS = 120;

function mergeCandle(candles: Candle[], update: Candle): Candle[] {
  const last = candles[candles.length - 1];
  if (last && update.t === last.t) {
    const next = candles.slice();
    next[next.length - 1] = update;
    return next;
  }
  if (!last || update.t > last.t) {
    const next = [...candles, update];
    return next.length > MAX_CANDLES ? next.slice(next.length - MAX_CANDLES) : next;
  }
  // Late/duplicate update for an older bar: patch in place.
  const idx = candles.findIndex((c) => c.t === update.t);
  if (idx >= 0) {
    const next = candles.slice();
    next[idx] = update;
    return next;
  }
  return candles;
}

/** Fresh latest window replaces the overlapping tail; older bars that were already loaded are kept. */
export function mergeLatest(prev: Candle[], fresh: Candle[]): Candle[] {
  if (!fresh.length) return prev;
  if (!prev.length) return fresh;
  const firstFresh = fresh[0].t;
  let cut = prev.length;
  while (cut > 0 && prev[cut - 1].t >= firstFresh) cut--;
  const merged = cut > 0 ? prev.slice(0, cut).concat(fresh) : fresh;
  return merged.length > MAX_CANDLES ? merged.slice(merged.length - MAX_CANDLES) : merged;
}

/** Older bars go in front; duplicates (same time) are dropped and the order stays strictly ascending. */
export function mergeOlder(prev: Candle[], older: Candle[]): Candle[] {
  if (!older.length) return prev;
  const first = prev[0]?.t ?? Infinity;
  const head = older.filter((c) => c.t < first).sort((a, b) => a.t - b.t);
  const unique: Candle[] = [];
  for (const c of head) if (!unique.length || unique[unique.length - 1].t !== c.t) unique.push(c);
  return unique.concat(prev).slice(0, MAX_CANDLES);
}

export function useMarketSeries(
  instrumentId: string,
  timeframe: string,
  mode: "live" | "demo",
  provider: string | null = null,
): SeriesState {
  const key = `${instrumentId}|${timeframe}|${mode}|${provider ?? "auto"}`;
  const [candles, setCandles] = useState<Candle[]>([]);
  const [dataKey, setDataKey] = useState<string | null>(null);
  const [series, setSeries] = useState<CandleSeries | null>(null);
  const [quote, setQuote] = useState<import("@/lib/market/types").Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stream, setStream] = useState<StreamState | null>(null);
  const [lastUpdate, setLastUpdate] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [streamToken, setStreamToken] = useState(0);
  /**
   * Time of the last failed refresh. Until new data arrives after it the feed is reported as DISCONNECTED when the
   * server did not answer, or ERROR when it answered with an error (a server-side problem, not a lost connection).
   */
  const [failedAt, setFailedAt] = useState<number | null>(null);
  const [failedUnreachable, setFailedUnreachable] = useState(true);
  const lastMessageRef = useRef<number>(0);
  const keyRef = useRef(key);
  const historyRef = useRef<{ key: string; before: number } | null>(null);
  const streamRef = useRef<StreamState | null>(null);
  const now = useNow(15_000);
  // A new instrument/timeframe starts empty: reset during render (not in an effect) so the previous symbol's bars
  // are never drawn with the new symbol's labels, without a cascading re-render.
  const [seenKey, setSeenKey] = useState(key);
  if (seenKey !== key) {
    setSeenKey(key);
    setCandles([]);
    setSeries(null);
    setDataKey(null);
    setError(null);
    setHasMoreHistory(true);
    setFailedAt(null);
  }
  const quoteKey = `${instrumentId}|${mode}|${provider ?? "auto"}`;
  const [seenQuoteKey, setSeenQuoteKey] = useState(quoteKey);
  if (seenQuoteKey !== quoteKey) {
    setSeenQuoteKey(quoteKey);
    setQuote(null);
  }

  useEffect(() => {
    keyRef.current = key;
  }, [key]);
  useEffect(() => {
    streamRef.current = stream;
  }, [stream]);

  const descriptor = useMemo(
    () => (mode === "live" ? liveStreamFor(instrumentId, timeframe) : null),
    [instrumentId, timeframe, mode],
  );

  const applySeries = useCallback((data: CandleSeries, forKey: string, replace: boolean) => {
    if (keyRef.current !== forKey) return;
    setSeries(data);
    setCandles((prev) => (replace ? data.candles : mergeLatest(prev, data.candles)));
    setDataKey(forKey);
    setLastUpdate(Date.now());
    if (["not_configured", "unavailable", "error", "rate_limited", "disconnected"].includes(data.status)) setError(data.note ?? "Provider error");
    else setError(null);
  }, []);

  // Initial load for this instrument/timeframe: previous symbol's bars are cleared first so they are never drawn
  // with the new symbol's labels.
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const forKey = key;
    historyRef.current = null;
    fetchCandles({ instrumentId, timeframe, limit: 500, mode, signal: controller.signal, provider })
      .then((data) => {
        if (!cancelled) applySeries(data, forKey, true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load candles");
        setCandles([]);
        setSeries(null);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [instrumentId, timeframe, mode, provider, key, applySeries]);

  const pullQuote = useCallback(async () => {
    const quotes = await fetchQuotes([instrumentId], mode, undefined, provider);
    if (quotes[0]) setQuote(quotes[0]);
    return quotes[0] ?? null;
  }, [instrumentId, mode, provider]);

  // Quote (also required for non-Binance providers and demo mode). Every 10 s; once a minute for credit-metered
  // providers (learnt from the answer), which are also not polled while the tab is hidden. The request is shared
  // with any other caller asking for the same quote at the same moment (StrictMode double effects included).
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let quoteProvider: string | null = null;
    const controller = new AbortController();
    const schedule = () => {
      if (!cancelled) timer = setTimeout(tick, quotePollMs(quoteProvider, 10_000));
    };
    const tick = () => {
      if (isMetered(quoteProvider) && pageHidden()) return schedule();
      fetchQuotes([instrumentId], mode, controller.signal, provider)
        .then((quotes) => {
          if (cancelled || !quotes[0]) return;
          quoteProvider = quotes[0].provider;
          setQuote(quotes[0]);
        })
        .catch(() => {
          /* quote failures are surfaced through series status */
        })
        .finally(schedule);
    };
    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, [instrumentId, mode, provider]);

  // Live WebSocket (Binance spot/futures only; public keyless streams). One connection per chart; closed on cleanup.
  useEffect(() => {
    if (!descriptor) return;
    lastMessageRef.current = Date.now();
    const forKey = keyRef.current;
    const aggregator = descriptor.bucketSeconds ? new LiveBucketAggregator(descriptor.bucketSeconds) : null;
    let pending: Candle[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      flushTimer = null;
      if (!pending.length || keyRef.current !== forKey) {
        pending = [];
        return;
      }
      const batch = pending;
      pending = [];
      setCandles((prev) => {
        if (!prev.length) return prev; // history not loaded yet: the REST snapshot will include these bars
        let next = prev;
        for (const c of batch) next = mergeCandle(next, aggregator ? aggregator.apply(next[next.length - 1], c) : c);
        return next;
      });
      setLastUpdate(Date.now());
    };
    const streamClient = new BinanceStream(
      descriptor.url,
      (candle) => {
        pending.push(candle);
        lastMessageRef.current = Date.now();
        if (!flushTimer) flushTimer = setTimeout(flush, TICK_BATCH_MS);
      },
      (bid, ask) => {
        setQuote((prev) =>
          prev ? { ...prev, bid, ask, price: (bid + ask) / 2, receivedAt: Date.now(), status: "live" } : prev,
        );
        lastMessageRef.current = Date.now();
      },
      (state) => setStream(state),
      descriptor.volumeField,
    );
    streamClient.connect();
    // USD-M futures publish book tickers on a separate route.
    const bookClient = descriptor.bookUrl
      ? new BinanceStream(
          descriptor.bookUrl,
          () => undefined,
          (bid, ask) => {
            setQuote((prev) =>
              prev ? { ...prev, bid, ask, price: (bid + ask) / 2, receivedAt: Date.now(), status: "live" } : prev,
            );
            lastMessageRef.current = Date.now();
          },
        )
      : null;
    bookClient?.connect();

    const watchdog = setInterval(() => {
      const staleFor = Date.now() - lastMessageRef.current;
      if (staleFor > 45_000) {
        setStream((prev) => (prev ? { ...prev, status: "reconnecting", lastError: "No data for 45s" } : prev));
      }
    }, 15_000);

    return () => {
      clearInterval(watchdog);
      if (flushTimer) clearTimeout(flushTimer);
      streamClient.close();
      bookClient?.close();
    };
  }, [descriptor, streamToken]);

  // Periodic refresh for providers without a browser-side stream: every 30 s, or once a minute (and not while the tab
  // is hidden) for credit-metered providers, whose server cache holds a bar for slightly less than that.
  const seriesProvider = series?.provider ?? null;
  useEffect(() => {
    if (mode === "demo" || descriptor) return;
    const forKey = key;
    const interval = setInterval(() => {
      if (isMetered(seriesProvider) && pageHidden()) return;
      fetchCandles({ instrumentId, timeframe, limit: 500, mode, provider })
        .then((data) => applySeries(data, forKey, false))
        .catch(() => undefined);
    }, candlePollMs(seriesProvider));
    return () => clearInterval(interval);
  }, [instrumentId, timeframe, mode, descriptor, provider, key, applySeries, seriesProvider]);

  const refresh = useCallback(async (): Promise<RefreshResult> => {
    const forKey = keyRef.current;
    setRefreshing(true);
    try {
      const [data] = await Promise.all([
        fetchCandles({ instrumentId, timeframe, limit: 500, mode, provider }),
        pullQuote().catch(() => null),
      ]);
      applySeries(data, forKey, false);
      // Reconnect a dropped / stalled live stream.
      const st = streamRef.current?.status;
      if (descriptor && st !== "open") setStreamToken((n) => n + 1);
      const failed = ["not_configured", "unavailable", "error", "rate_limited", "disconnected"].includes(data.status);
      return { ok: !failed, bars: data.candles.length, provider: data.provider ?? null, status: data.status, error: failed ? data.note ?? data.status : null };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Refresh failed";
      const unreachable = isServerUnreachable(err);
      setError(message);
      // The candles already on screen stay; the badge must not keep saying LIVE. Try the live stream again too.
      setFailedAt(Date.now());
      setFailedUnreachable(unreachable);
      if (descriptor && streamRef.current?.status !== "open") setStreamToken((n) => n + 1);
      return { ok: false, bars: 0, provider: null, status: unreachable ? "disconnected" : "error", error: message };
    } finally {
      setRefreshing(false);
    }
  }, [instrumentId, timeframe, mode, provider, descriptor, pullQuote, applySeries]);

  const reload = useCallback(() => {
    void refresh();
  }, [refresh]);

  const loadOlder = useCallback(
    (beforeTime: number) => {
      const forKey = keyRef.current;
      if (!hasMoreHistory || mode === "demo") return;
      if (historyRef.current && historyRef.current.key === forKey && historyRef.current.before === beforeTime) return;
      historyRef.current = { key: forKey, before: beforeTime };
      setLoadingHistory(true);
      fetchCandles({ instrumentId, timeframe, limit: 1000, mode, provider, endTime: beforeTime - 1 })
        .then((data) => {
          if (keyRef.current !== forKey) return;
          const older = data.candles.filter((c) => c.t < beforeTime);
          // Providers without end-time paging return the latest window again: nothing older exists for us.
          if (!older.length) {
            setHasMoreHistory(false);
            return;
          }
          setCandles((prev) => mergeOlder(prev, older));
        })
        .catch(() => setHasMoreHistory(false))
        .finally(() => setLoadingHistory(false));
    },
    [instrumentId, timeframe, mode, provider, hasMoreHistory],
  );

  // A feed is stale when nothing new arrived for 2 minutes. Historical/end-of-day sources are never "live", so they
  // keep their HISTORICAL label; error-type statuses are passed through unchanged.
  const passthrough: FeedStatus[] = ["not_configured", "unavailable", "rate_limited", "error", "historical", "demo", "disconnected"];
  const stale = lastUpdate !== null && now - lastUpdate > 120_000;
  // A failed refresh with nothing received since (neither REST nor stream) means the feed is down right now.
  const down = failedAt !== null && (lastUpdate === null || lastUpdate <= failedAt);
  const status: FeedStatus = down
    ? failedUnreachable
      ? "disconnected"
      : "error"
    : series && passthrough.includes(series.status)
      ? series.status
      : stale
        ? "stale"
        : series?.status ?? "connecting";
  const loading = !series && !error;

  return {
    candles,
    dataKey: dataKey === key ? dataKey : null,
    series,
    quote,
    loading,
    refreshing,
    loadingHistory,
    hasMoreHistory,
    error,
    stream: descriptor ? stream : null,
    status,
    lastUpdate,
    syntheticNote: series?.note ?? null,
    reload,
    refresh,
    loadOlder,
  };
}
