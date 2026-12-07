"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, fetchStatus, type ProviderStatusResponse } from "@/lib/client/api";

/** Fired by `refresh()`: every mounted status consumer (top bar, data panel, chart) re-validates at once. */
const STATUS_REFRESH_EVENT = "devx:status-refresh";

export function useStatus(refreshMs = 60_000) {
  const [status, setStatus] = useState<ProviderStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** "unreachable": no answer from the server; "server": it answered with an error (not a connection problem). */
  const [errorKind, setErrorKind] = useState<"unreachable" | "server" | null>(null);
  useEffect(() => {
    let cancelled = false;
    const pull = () => {
      fetchStatus()
        .then((s) => {
          if (!cancelled) {
            setStatus(s);
            setError(null);
            setErrorKind(null);
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : "Status unavailable");
          setErrorKind(err instanceof ApiError ? "server" : "unreachable");
        });
    };
    pull();
    const interval = setInterval(pull, refreshMs);
    window.addEventListener(STATUS_REFRESH_EVENT, pull);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener(STATUS_REFRESH_EVENT, pull);
    };
  }, [refreshMs]);
  const refresh = useCallback(() => {
    window.dispatchEvent(new Event(STATUS_REFRESH_EVENT));
  }, []);
  return { status, error, errorKind, refresh };
}
