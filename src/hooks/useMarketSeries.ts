"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Candle, CandleSeries, FeedStatus } from "@/lib/market/types";
import { liveStreamFor } from "@/lib/market/streams";
import { fetchCandles, fetchQuotes } from "@/lib/client/api";
import { BinanceStream, type StreamState } from "@/lib/client/binanceStream";
import { useNow } from "@/hooks/useQuotes";
import { LiveBucketAggregator } from "@/lib/market/liveAggregator";

export interface SeriesState {
  candles: Candle[];
  series: CandleSeries | null;
  quote: import("@/lib/market/types").Quote | null;
  loading: boolean;
  error: string | null;
  stream: StreamState | null;
  status: FeedStatus;
  lastUpdate: number | null;
  syntheticNote: string | null;
  reload: () => void;
}

const MAX_CANDLES = 2000;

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

export function useMarketSeries(
  instrumentId: string,
  timeframe: string,
  mode: "live" | "demo",
  provider: string | null = null,
): SeriesState {
  const [candles, setCandles] = useState<Candle[]>([]);
  const [series, setSeries] = useState<CandleSeries | null>(null);
  const [quote, setQuote] = useState<import("@/lib/market/types").Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stream, setStream] = useState<StreamState | null>(null);
  const [lastUpdate, setLastUpdate] = useState<number | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const lastMessageRef = useRef<number>(0);
  const now = useNow(15_000);

  const reload = useCallback(() => setReloadToken((n) => n + 1), []);

  const descriptor = useMemo(
    () => (mode === "live" ? liveStreamFor(instrumentId, timeframe) : null),
    [instrumentId, timeframe, mode],
  );

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    fetchCandles({ instrumentId, timeframe, limit: 500, mode, signal: controller.signal, provider })
      .then((data) => {
        if (cancelled) return;
        setSeries(data);
        setCandles(data.candles);
        setLastUpdate(Date.now());
        if (["not_configured", "error", "rate_limited", "disconnected"].includes(data.status)) setError(data.note ?? "Provider error");
        else setError(null);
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
  }, [instrumentId, timeframe, mode, reloadToken, provider]);

  // Quote (also required for non-Binance providers and demo mode).
  useEffect(() => {
    let cancelled = false;
    const pull = () => {
      fetchQuotes([instrumentId], mode, undefined, provider)
        .then((quotes) => {
          if (!cancelled && quotes[0]) setQuote(quotes[0]);
        })
        .catch(() => {
          /* quote failures are surfaced through series status */
        });
    };
    pull();
    const interval = setInterval(pull, 10_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [instrumentId, mode, provider]);

  // Live WebSocket (Binance spot/futures only; public keyless streams).
  useEffect(() => {
    if (!descriptor) return;
    lastMessageRef.current = Date.now();
    const aggregator = descriptor.bucketSeconds ? new LiveBucketAggregator(descriptor.bucketSeconds) : null;
    const streamClient = new BinanceStream(
      descriptor.url,
      (candle) => {
        setCandles((prev) => mergeCandle(prev, aggregator ? aggregator.apply(prev[prev.length - 1], candle) : candle));
        lastMessageRef.current = Date.now();
        setLastUpdate(Date.now());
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
      streamClient.close();
      bookClient?.close();
    };
  }, [descriptor]);

  // Periodic refresh for providers without a browser-side stream.
  useEffect(() => {
    if (mode === "demo" || descriptor) return;
    const interval = setInterval(() => {
      fetchCandles({ instrumentId, timeframe, limit: 500, mode, provider })
        .then((data) => {
          setSeries(data);
          setCandles(data.candles);
          setLastUpdate(Date.now());
        })
        .catch(() => undefined);
    }, 30_000);
    return () => clearInterval(interval);
  }, [instrumentId, timeframe, mode, descriptor, provider]);

  // A feed is stale when nothing new arrived for 2 minutes. Historical/end-of-day sources are never "live", so they
  // keep their HISTORICAL label; error-type statuses are passed through unchanged.
  const passthrough: FeedStatus[] = ["not_configured", "rate_limited", "error", "historical", "demo", "disconnected"];
  const stale = lastUpdate !== null && now - lastUpdate > 120_000;
  const status: FeedStatus =
    series && passthrough.includes(series.status) ? series.status : stale ? "stale" : series?.status ?? "connecting";
  const loading = !series && !error;

  return {
    candles,
    series,
    quote,
    loading,
    error,
    stream: descriptor ? stream : null,
    status,
    lastUpdate,
    syntheticNote: series?.note ?? null,
    reload,
  };
}