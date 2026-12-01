"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Quote } from "@/lib/market/types";
import { fetchQuotes } from "@/lib/client/api";

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Polls quotes for a set of instruments. Batched (<=40 per request), 10s cadence, aborts on unmount. */
export function useQuotes(instrumentIds: string[], mode: "live" | "demo", intervalMs = 10_000) {
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const key = instrumentIds.join(",");
  const ids = useMemo(() => key.split(",").filter(Boolean), [key]);

  useEffect(() => {
    let cancelled = false;
    let controller: AbortController | null = null;
    const pull = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const batches = chunk(ids, 40);
        const lists = await Promise.all(
          batches.map((b) => fetchQuotes(b, mode, controller?.signal)),
        );
        if (cancelled) return;
        const map: Record<string, Quote> = {};
        for (const q of lists.flat()) map[q.instrumentId] = q;
        setQuotes((prev) => ({ ...prev, ...map }));
        setError(null);
      } catch (err) {
        if (!cancelled && !(err instanceof DOMException)) {
          setError(err instanceof Error ? err.message : "Quote request failed");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    if (!ids.length) {
      return;
    }
    pull();
    const interval = setInterval(pull, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(interval);
      controller?.abort();
    };
  }, [ids, mode, intervalMs]);

  return { quotes, error, loading };
}

function subscribeOnline(callback: () => void): () => void {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

/** Tracks browser connectivity without setState-in-effect. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

/** A coarse clock for staleness UI, updated on an interval (never during render). */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}