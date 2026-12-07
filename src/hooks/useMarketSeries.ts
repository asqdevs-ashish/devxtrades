"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Candle, CandleSeries, FeedStatus } from "@/lib/market/types";
import { liveStreamFor } from "@/lib/market/streams";
import { fetchCandles, fetchQuotes, isServerUnreachable } from "@/lib/client/api";
import { BinanceStream, type StreamState } from "@/lib/client/binanceStream";
import { useNow } from "@/hooks/useQuotes";
import { LiveBucketAggregator } from "@/lib/market/liveAggregator";
import { candlePollMs, isMetered, pageHidden, quotePollMs } from "@/lib/market/polling";
import { applyClosedCandle, applyTick, biquoteFeedStatus, biquoteLiveFor, closedCandle, tickPoint, type BiquoteStreamTick } from "@/lib/market/biquote";
import { reconnectBiquote, subscribeBiquote, type BiquoteHubState } from "@/lib/client/biquoteHub";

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
  /** Why `status` differs from the REST answer (BiQuote stream: market closed, no tick for 2 min …), else null. */
  statusNote: string | null;
  /** BiQuote charts: live stream details (subscription state from the hub, time of the last real tick). */
  live: { provider: "biquote"; subscription: string | null; lastTickAt: number | null } | null;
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
/** Minimum time between two REST resyncs after the live stream reopened. */
const RESYNC_MIN_INTERVAL_MS = 10_000;
/** While the BiQuote stream is connected, REST is only a reconciliation (gaps, drift) this often. */
const BIQUOTE_RECONCILE_MS = 300_000;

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
  /** BiQuote stream: ReceiveSubscriptionState for this symbol (open / closed / unknown) and the last real tick. */
  const [bqSubscription, setBqSubscription] = useState<string | null>(null);
  const [bqLastTickAt, setBqLastTickAt] = useState<number | null>(null);
  const seriesRef = useRef<CandleSeries | null>(null);
  const bqStreamingRef = useRef(false);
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
    setStream(null);
    setBqSubscription(null);
    setBqLastTickAt(null);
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
  useEffect(() => {
    seriesRef.current = series;
  }, [series]);

  const descriptor = useMemo(
    () => (mode === "live" ? liveStreamFor(instrumentId, timeframe) : null),
    [instrumentId, timeframe, mode],
  );
  // BiQuote streams only once the REST history of THIS key is on screen and BiQuote is the provider actually serving
  // it (the user may have picked another source, or BiQuote may not serve this timeframe).
  const bqSymbol =
    mode === "live" && dataKey === key && series && !series.noSource && series.provider === "biquote" && series.candles.length > 0
      ? series.providerSymbol
      : null;
  const bqDesc = useMemo(() => (bqSymbol ? biquoteLiveFor(bqSymbol, timeframe) : null), [bqSymbol, timeframe]);
  const bqStreaming = bqDesc !== null && stream?.status === "open";
  useEffect(() => {
    bqStreamingRef.current = bqStreaming;
  }, [bqStreaming]);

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
      // The BiQuote stream already updates the quote with every tick.
      if (bqStreamingRef.current) return schedule();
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

  /** Refetch the latest bars over REST (fills a gap after the live stream was down). Kept in a ref so the socket
   *  effect does not reconnect when only this function's identity changes. */
  const resyncRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    resyncRef.current = () => {
      const forKey = keyRef.current;
      fetchCandles({ instrumentId, timeframe, limit: 500, mode, provider })
        .then((data) => applySeries(data, forKey, false))
        .catch(() => undefined);
    };
  }, [instrumentId, timeframe, mode, provider, applySeries]);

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
    let lastStatus: StreamState["status"] | null = null;
    let openedBefore = false;
    // At most one REST resync per 10 s per chart, even if the socket keeps dropping right after it opens; a reopen
    // inside that window is still covered by one trailing resync.
    let lastResyncAt = 0;
    let resyncTimer: ReturnType<typeof setTimeout> | null = null;
    const requestResync = () => {
      if (resyncTimer) return;
      resyncTimer = setTimeout(() => {
        resyncTimer = null;
        lastResyncAt = Date.now();
        resyncRef.current();
      }, Math.max(0, lastResyncAt + RESYNC_MIN_INTERVAL_MS - Date.now()));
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
      (state) => {
        setStream(state);
        // Back to "open" after a drop: bars that closed while disconnected never come over the socket, so fetch them.
        if (state.status === "open" && lastStatus !== "open") {
          if (openedBefore) requestResync();
          openedBefore = true;
        }
        lastStatus = state.status;
      },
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
        // A silent socket is replaced (backoff + jitter); the resync above refills the chart once it is open again.
        lastMessageRef.current = Date.now();
        streamClient.restart("No data for 45s");
        bookClient?.restart("No data for 45s");
      }
    }, 15_000);
    const wake = () => {
      if (document.visibilityState === "hidden") return;
      streamClient.reconnectNow();
      bookClient?.reconnectNow();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);

    return () => {
      clearInterval(watchdog);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      if (flushTimer) clearTimeout(flushTimer);
      if (resyncTimer) clearTimeout(resyncTimer);
      streamClient.close();
      bookClient?.close();
    };
  }, [descriptor, streamToken]);

  // BiQuote live stream (SignalR, shared connection): starts after the REST history, ticks build the open bar of the
  // chart timeframe, ReceiveCandle replaces each closed bar with BiQuote's own. After a reconnect the gap is refetched.
  useEffect(() => {
    if (!bqDesc) return;
    const forKey = keyRef.current;
    // Ticks older than the REST snapshot are already in its bars (the seed tick after Subscribe usually is).
    const floor = seriesRef.current?.exchangeTs ?? 0;
    let newestTickTs = floor;
    type LiveEvent = { kind: "tick"; point: { price: number; ts: number }; newest: number } | { kind: "candle"; bar: Candle };
    let pending: LiveEvent[] = [];
    let quoteTick: { tick: BiquoteStreamTick; seed: boolean; price: number; ts: number } | null = null;
    let liveTickAt: number | null = null;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      flushTimer = null;
      if (keyRef.current !== forKey) {
        pending = [];
        quoteTick = null;
        return;
      }
      const batch = pending;
      pending = [];
      if (batch.length) {
        setCandles((prev) => {
          if (!prev.length) return prev;
          let next = prev;
          for (const ev of batch) next = ev.kind === "tick" ? applyTick(next, ev.point, bqDesc.bucketSeconds, ev.newest) : applyClosedCandle(next, ev.bar, bqDesc);
          return next.length > MAX_CANDLES ? next.slice(next.length - MAX_CANDLES) : next;
        });
        setLastUpdate(Date.now());
      }
      if (quoteTick) {
        const { tick, seed, price, ts } = quoteTick;
        quoteTick = null;
        setQuote((prev) =>
          prev
            ? {
                ...prev,
                price,
                bid: typeof tick.bid === "number" ? tick.bid : prev.bid,
                ask: typeof tick.ask === "number" ? tick.ask : prev.ask,
                high24h: typeof tick.high === "number" ? tick.high : prev.high24h,
                low24h: typeof tick.low === "number" ? tick.low : prev.low24h,
                changePct24h: !seed && typeof tick.dayDiffPercent === "number" ? tick.dayDiffPercent : prev.changePct24h,
                exchangeTs: ts,
                receivedAt: Date.now(),
                // A seed tick is the last known quote: it does not make a closed / stale quote live.
                ...(seed ? {} : { status: "live" as const, live: true, note: undefined }),
              }
            : prev,
        );
      }
      if (liveTickAt) setBqLastTickAt(liveTickAt);
    };
    const schedule = () => {
      if (!flushTimer) flushTimer = setTimeout(flush, TICK_BATCH_MS);
    };
    const unsubscribe = subscribeBiquote({
      symbol: bqDesc.symbol,
      candleInterval: bqDesc.baseInterval,
      onTick: (tick, { seed }) => {
        const point = tickPoint(tick);
        if (!point) return;
        if (!seed) liveTickAt = Date.now();
        quoteTick = { tick, seed, ...point };
        if (point.ts >= floor) {
          pending.push({ kind: "tick", point, newest: newestTickTs });
          newestTickTs = Math.max(newestTickTs, point.ts);
        }
        schedule();
      },
      onCandle: (candle) => {
        const bar = closedCandle(candle);
        if (!bar) return;
        pending.push({ kind: "candle", bar });
        schedule();
      },
      onSubscription: (state) => setBqSubscription(state.state),
      onConnection: (state) => setStream(state),
      onResubscribed: () => {
        fetchCandles({ instrumentId, timeframe, limit: 500, mode, provider })
          .then((data) => applySeries(data, forKey, false))
          .catch(() => undefined);
      },
    });
    return () => {
      if (flushTimer) clearTimeout(flushTimer);
      unsubscribe();
    };
  }, [bqDesc, instrumentId, timeframe, mode, provider, applySeries]);

  // Periodic refresh for providers without a browser-side stream: every 30 s, or once a minute (and not while the tab
  // is hidden) for credit-metered providers, whose server cache holds a bar for slightly less than that. A BiQuote
  // chart is polled like this whenever its stream is not connected, and reconciled every 5 min while it is.
  const seriesProvider = series?.provider ?? null;
  useEffect(() => {
    if (mode === "demo" || descriptor) return;
    const forKey = key;
    const interval = setInterval(
      () => {
        if (isMetered(seriesProvider) && pageHidden()) return;
        fetchCandles({ instrumentId, timeframe, limit: 500, mode, provider })
          .then((data) => applySeries(data, forKey, false))
          .catch(() => undefined);
      },
      bqStreaming ? BIQUOTE_RECONCILE_MS : candlePollMs(seriesProvider),
    );
    return () => clearInterval(interval);
  }, [instrumentId, timeframe, mode, descriptor, provider, key, applySeries, seriesProvider, bqStreaming]);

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
      if (bqDesc && st !== "open") reconnectBiquote();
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
      if (bqDesc && streamRef.current?.status !== "open") reconnectBiquote();
      return { ok: false, bars: 0, provider: null, status: unreachable ? "disconnected" : "error", error: message };
    } finally {
      setRefreshing(false);
    }
  }, [instrumentId, timeframe, mode, provider, descriptor, bqDesc, pullQuote, applySeries]);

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
  const baseStatus: FeedStatus = down
    ? failedUnreachable
      ? "disconnected"
      : "error"
    : series && passthrough.includes(series.status)
      ? series.status
      : stale
        ? "stale"
        : series?.status ?? "connecting";
  // BiQuote: while the stream is connected it decides (LIVE only with real ticks arriving; MARKET CLOSED / STALE
  // otherwise). Disconnected → the REST answer (BiQuote's own market state) applies and REST polling takes over.
  const bqFeed =
    bqDesc && !down && series && !passthrough.includes(series.status)
      ? biquoteFeedStatus({
          connection: stream?.status ?? null,
          subscription: bqSubscription,
          lastTickAt: bqLastTickAt,
          subscribedAt: (stream as BiquoteHubState | null)?.subscribedAt ?? null,
          now: Math.max(now, bqLastTickAt ?? 0),
          rest: { status: series.status, at: series.receivedAt },
        })
      : null;
  const status: FeedStatus = bqFeed ? bqFeed.status : baseStatus;
  // No tick for 2 min although the hub said "open": ask REST right away whether the market has closed meanwhile.
  const bqStale = bqFeed?.status === "stale";
  useEffect(() => {
    if (!bqStale) return;
    const forKey = keyRef.current;
    fetchCandles({ instrumentId, timeframe, limit: 500, mode, provider })
      .then((data) => applySeries(data, forKey, false))
      .catch(() => undefined);
  }, [bqStale, instrumentId, timeframe, mode, provider, applySeries]);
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
    stream: descriptor || bqDesc ? stream : null,
    status,
    statusNote: bqFeed && bqFeed.status !== "live" ? bqFeed.note : null,
    live: bqDesc ? { provider: "biquote", subscription: bqSubscription, lastTickAt: bqLastTickAt } : null,
    lastUpdate,
    syntheticNote: series?.note ?? null,
    reload,
    refresh,
    loadOlder,
  };
}
