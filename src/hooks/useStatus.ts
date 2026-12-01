"use client";

import { useEffect, useState } from "react";
import { fetchStatus, type ProviderStatusResponse } from "@/lib/client/api";

export function useStatus(refreshMs = 60_000) {
  const [status, setStatus] = useState<ProviderStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const pull = () => {
      fetchStatus()
        .then((s) => {
          if (!cancelled) {
            setStatus(s);
            setError(null);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : "Status unavailable");
        });
    };
    pull();
    const interval = setInterval(pull, refreshMs);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [refreshMs]);
  return { status, error };
}