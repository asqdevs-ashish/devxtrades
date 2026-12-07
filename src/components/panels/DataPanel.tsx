"use client";

import { useEffect, useState } from "react";
import { useStatus } from "@/hooks/useStatus";
import { useAppStore } from "@/store/useAppStore";
import { getInstrument } from "@/lib/market/instruments";
import { formatCompact } from "@/lib/market/sessions";
import { LiveProviderUsage } from "@/components/ProviderUsage";

interface SourcesResponse {
  instrumentId: string;
  provider: string;
  providerSymbol: string;
  exchange: string | null;
  exchangeTs: number | null;
  receivedAt: number;
  status: string;
  live: boolean;
  timeframe: string;
  sampleCount: number;
  lastCandle: { t: number; c: number } | null;
  note: string | null;
}

export function DataPanel({ instrumentId, timeframe }: { instrumentId: string; timeframe: string }) {
  const settings = useAppStore((s) => s.settings);
  const { status, error } = useStatus(30_000);
  const [sources, setSources] = useState<SourcesResponse | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const instrument = getInstrument(instrumentId);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/v1/market/sources?instrument=${encodeURIComponent(instrumentId)}&timeframe=${timeframe}`)
      .then((r) => r.json())
      .then((d: SourcesResponse) => {
        if (!cancelled) {
          setSources(d);
          setSourceError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setSourceError(e instanceof Error ? e.message : "Unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [instrumentId, timeframe]);

  return (
    <div className="grid min-h-0 gap-3 lg:grid-cols-[1.3fr_1fr]">
      <div className="flex min-h-0 flex-col rounded-md border border-[var(--border)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Providers</h3>
          <span className="text-[10px] text-[var(--text-muted)]">
            mode {settings.dataMode.toUpperCase()} · server {status?.dataMode ?? "?"}
          </span>
        </div>
        <div className="scroll-area min-h-0 flex-1">
          <table className="grid-table">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Status</th>
                <th>Realtime</th>
                <th>Assets</th>
                <th>Missing env</th>
              </tr>
            </thead>
            <tbody>
              {(status?.providers ?? []).map((p) => (
                <tr key={p.provider}>
                  <td>
                    <div className="font-medium">{p.label}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">{p.provider}</div>
                  </td>
                  <td>
                    <span
                      className="chip"
                      style={{
                        color: p.configured ? "var(--up)" : p.requiresCredentials ? "var(--warn)" : "var(--text-muted)",
                        background: p.configured
                          ? "color-mix(in srgb, var(--up) 14%, transparent)"
                          : "color-mix(in srgb, var(--warn) 14%, transparent)",
                      }}
                    >
                      {p.configured ? "CONNECTED" : "NOT CONFIGURED"}
                    </span>
                  </td>
                  <td className="text-[11px] text-[var(--text-dim)]">{p.realtime}</td>
                  <td className="text-[10px] text-[var(--text-muted)]">{p.assetClasses.join(", ")}</td>
                  <td className="text-[10px] text-[var(--text-muted)]">
                    {p.missing.length ? p.missing.join(", ") : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {error ? <p className="px-3 py-2 text-[10px] text-[var(--down)]">{error}</p> : null}
        </div>
        <div className="border-t border-[var(--border)] px-3 py-2 text-[10px] leading-relaxed text-[var(--text-muted)]">
          <p>
            <strong className="text-[var(--text-dim)]">Redistribution:</strong> no provider licence has been verified for
            public display. Treat this app as private analysis tooling until you confirm terms with each provider.
          </p>
          <p className="mt-1">
            Forex session: {status?.forexOpen ? "open" : "closed"} · active {status?.sessions.join(", ") || "none"} (UTC
            approximation)
          </p>
        </div>
      </div>

      <div className="scroll-area max-h-[62vh] space-y-2">
        {(status?.providers ?? [])
          .filter((p) => p.configured && p.usage && (p.usage.perMinute || p.usage.perDay))
          .map((p) => (
            <LiveProviderUsage key={p.provider} provider={p.provider} initial={p.usage} plan={p.plan} />
          ))}
        <div className="rounded-md border border-[var(--border)] p-3">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Data provenance — current chart
          </h3>
          <dl className="space-y-1 text-[11px]">
            <Row k="Instrument id" v={instrumentId} />
            <Row k="Display symbol" v={instrument?.symbol ?? "—"} />
            <Row k="Provider" v={sources?.provider ?? "…"} />
            <Row k="Provider symbol" v={sources?.providerSymbol ?? "—"} />
            <Row k="Exchange" v={sources?.exchange ?? "—"} />
            <Row k="Status" v={sources?.status ?? "…"} />
            <Row k="Live data" v={sources ? (sources.live ? "yes" : "no (demo/mock)") : "—"} />
            <Row k="Exchange timestamp" v={sources?.exchangeTs ? new Date(sources.exchangeTs).toISOString() : "—"} />
            <Row k="Server receive time" v={sources?.receivedAt ? new Date(sources.receivedAt).toISOString() : "—"} />
            <Row k="Samples" v={sources ? String(sources.sampleCount) : "—"} />
            <Row k="Last close" v={sources?.lastCandle ? formatCompact(sources.lastCandle.c) : "—"} />
          </dl>
          {sources?.note ? <p className="mt-2 text-[10px] text-[var(--warn)]">{sources.note}</p> : null}
          {sourceError ? <p className="mt-2 text-[10px] text-[var(--down)]">{sourceError}</p> : null}
        </div>

        <div className="rounded-md border border-[var(--border)] p-3 text-[11px] leading-relaxed text-[var(--text-dim)]">
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            How live data flows here
          </h3>
          <ul className="list-disc space-y-1 pl-4 text-[10px] text-[var(--text-muted)]">
            <li>Crypto: browser connects directly to Binance public kline/bookTicker WebSocket streams (keyless).</li>
            <li>Coinbase / Kraken: server-side REST polling; chart refreshes on a 30s cadence and is labelled accordingly.</li>
            <li>Forex &amp; commodities: only through a configured OANDA or Twelve Data key — otherwise NOT CONFIGURED. Twelve Data Basic serves forex only (no gold/silver).</li>
            <li>Twelve Data credits (8/min, 800/day on Basic): shared server cache, quotes at most once a minute, cooldown after a 429.</li>
            <li>DEMO mode uses a deterministic simulator and is always badged; it never fills gaps in live data.</li>
            <li>No synthetic price is ever returned while claiming to be live.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-[var(--border)]/50 py-0.5">
      <dt className="shrink-0 text-[var(--text-muted)]">{k}</dt>
      <dd className="num truncate text-right text-[var(--text-dim)]">{v}</dd>
    </div>
  );
}