"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Quote } from "@/lib/market/types";
import { fetchQuotes } from "@/lib/client/api";
import { isMetered, pageHidden, quotePollMs } from "@/lib/market/polling";

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Polls quotes for a set of instruments. Batched (<=40 per request), aborts on unmount.
 * Cadence per instrument: `intervalMs` for unmetered providers; once a minute for credit-metered ones (Twelve Data,
 * Alpha Vantage — learnt from the first answer), and not at all for those while the tab is hidden.
 * A tick never cancels the previous request (that would throw away a credit already spent); it is skipped instead.
 */
export function useQuotes(instrumentIds: string[], mode: "live" | "demo", intervalMs = 10_000) {
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const key = instrumentIds.join(",");
  const ids = useMemo(() => key.split(",").filter(Boolean), [key]);

  useEffect(() => {
    if (!ids.length) {
      return;
    }
    let cancelled = false;
    let busy = false;
    const controller = new AbortController();
    const lastPulled = new Map<string, number>();
    const providerOf = new Map<string, string>();
    const due = (id: string, now: number) => {
      const last = lastPulled.get(id);
      if (last === undefined) return true;
      const provider = providerOf.get(id);
      if (isMetered(provider) && pageHidden()) return false;
      // Small tolerance: timers drift, and a metered quote is cached server-side for slightly under a minute.
      return now - last >= quotePollMs(provider, intervalMs) - 1_000;
    };
    const pull = async () => {
      if (busy || cancelled) return;
      const now = Date.now();
      const wanted = ids.filter((id) => due(id, now));
      if (!wanted.length) return;
      busy = true;
      for (const id of wanted) lastPulled.set(id, now);
      try {
        const lists = await Promise.all(chunk(wanted, 40).map((b) => fetchQuotes(b, mode, controller.signal)));
        if (cancelled) return;
        const map: Record<string, Quote> = {};
        for (const q of lists.flat()) {
          map[q.instrumentId] = q;
          providerOf.set(q.instrumentId, q.provider);
        }
        setQuotes((prev) => ({ ...prev, ...map }));
        setError(null);
      } catch (err) {
        if (!cancelled && !(err instanceof DOMException)) {
          setError(err instanceof Error ? err.message : "Quote request failed");
        }
      } finally {
        busy = false;
        if (!cancelled) setLoading(false);
      }
    };
    const onVisible = () => {
      if (!pageHidden()) void pull();
    };
    void pull();
    const interval = setInterval(pull, intervalMs);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      controller.abort();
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