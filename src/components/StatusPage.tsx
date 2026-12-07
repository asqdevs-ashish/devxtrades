"use client";

import { useState } from "react";
import { useStatus } from "@/hooks/useStatus";
import { useAppStore } from "@/store/useAppStore";
import { StatusBadge } from "./ui";
import { Icon } from "./icons";
import { ProviderUsageView } from "./ProviderUsage";

interface ProbeResult {
  ok: boolean;
  label: string;
  detail: string;
}

export function StatusPage() {
  const { status, error } = useStatus(15_000);
  const settings = useAppStore((s) => s.settings);
  const [probes, setProbes] = useState<Record<string, ProbeResult>>({});
  const [probing, setProbing] = useState<string | null>(null);

  const probe = async (instrumentId: string) => {
    setProbing(instrumentId);
    try {
      // "id@provider" probes that provider (e.g. gold from BiQuote even when OANDA is configured and preferred).
      const [id, provider] = instrumentId.split("@");
      const res = await fetch(
        `/api/v1/market/sources?instrument=${encodeURIComponent(id)}&timeframe=1h${provider ? `&provider=${encodeURIComponent(provider)}` : ""}`,
      );
      const data = await res.json();
      setProbes((prev) => ({
        ...prev,
        [instrumentId]: {
          ok: data.status === "live" || data.status === "demo",
          label: `${data.provider} · ${data.status}`,
          detail: `${data.sampleCount} candles · last ${data.lastCandle ? new Date(data.lastCandle.t).toISOString() : "—"} · ${data.note ?? "ok"}`,
        },
      }));
    } catch (err) {
      setProbes((prev) => ({
        ...prev,
        [instrumentId]: {
          ok: false,
          label: "error",
          detail: err instanceof Error ? err.message : "probe failed",
        },
      }));
    } finally {
      setProbing(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-4">
        <Card label="Data mode (client)" value={settings.dataMode.toUpperCase()} />
        <Card label="Data mode (server)" value={(status?.dataMode ?? "—").toUpperCase()} />
        <Card label="Forex session" value={status?.forexOpen ? "OPEN" : "CLOSED"} />
        <Card label="Active sessions" value={status?.sessions.join(", ") || "none"} />
      </div>
      <div className="grid gap-2 sm:grid-cols-2" data-testid="status-database">
        <Card
          label="Database"
          value={
            status?.database
              ? status.database.mode === "invalid"
                ? "NOT CONFIGURED"
                : `${status.database.mode === "turso" ? "TURSO" : "SQLITE"} · ${status.database.location}`
              : "—"
          }
        />
        <Card
          label="Deployment"
          value={status?.deployment ? `${status.deployment.vercel ? "VERCEL" : "LOCAL"} · ${status.deployment.environment.toUpperCase()}` : "—"}
        />
      </div>

      {error ? <p className="text-[11px] text-[var(--down)]">{error}</p> : null}

      {(status?.providers ?? []).some((p) => p.configured && p.usage && (p.usage.perMinute || p.usage.perDay)) ? (
        <div className="grid gap-2 md:grid-cols-2">
          {(status?.providers ?? [])
            .filter((p) => p.configured && p.usage && (p.usage.perMinute || p.usage.perDay))
            .map((p) => (
              <ProviderUsageView key={p.provider} usage={p.usage!} plan={p.plan} />
            ))}
        </div>
      ) : null}

      <div className="overflow-auto rounded-md border border-[var(--border)]">
        <table className="grid-table">
          <thead>
            <tr>
              <th>Provider</th>
              <th>Configuration</th>
              <th>Realtime</th>
              <th>Depth</th>
              <th>Credential env</th>
              <th>Docs</th>
              <th>Probe</th>
            </tr>
          </thead>
          <tbody>
            {(status?.providers ?? []).map((p) => {
              const sample =
                p.provider === "binance"
                  ? "crypto:binance:BTCUSDT"
                  : p.provider === "binance-futures"
                    ? "crypto:binance-futures:BTCUSDT"
                    : p.provider === "coinbase"
                      ? "crypto:coinbase:BTC-USD"
                      : p.provider === "kraken"
                        ? "crypto:kraken:XBTUSD"
                        : p.provider === "biquote"
                          ? "commodity:XAU_USD@biquote"
                          : p.provider === "demo"
                          ? "crypto:binance:BTCUSDT"
                          : "forex:EUR_USD";
              const result = probes[sample];
              return (
                <tr key={p.provider}>
                  <td>
                    <div className="font-medium">{p.label}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">{p.provider}</div>
                  </td>
                  <td>
                    <span
                      className="chip"
                      style={{
                        color: p.configured ? "var(--up)" : "var(--warn)",
                        background: p.configured
                          ? "color-mix(in srgb, var(--up) 14%, transparent)"
                          : "color-mix(in srgb, var(--warn) 14%, transparent)",
                      }}
                    >
                      {p.configured ? "CONNECTED" : "NOT CONFIGURED"}
                    </span>
                  </td>
                  <td className="text-[11px]">{p.realtime}</td>
                  <td className="text-[11px]">{p.depth ? "yes" : "no"}</td>
                  <td className="text-[10px] text-[var(--text-muted)]">
                    {p.missing.length ? p.missing.join(", ") : p.requiresCredentials ? "configured" : "none"}
                  </td>
                  <td>
                    {p.docsUrl && p.docsUrl !== "#" ? (
                      <a className="underline" href={p.docsUrl} target="_blank" rel="noreferrer">
                        official docs
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <div className="flex flex-col gap-0.5">
                      <button
                        className="btn px-1.5 py-0.5 text-[10px]"
                        disabled={probing === sample}
                        onClick={() => probe(sample)}
                      >
                        <Icon name="refresh" size={10} /> {probing === sample ? "…" : "Test"}
                      </button>
                      {result ? (
                        <>
                          <StatusBadge status={result.ok ? "live" : "error"} />
                          <span className="text-[9px] text-[var(--text-muted)]">{result.label}</span>
                          <span className="max-w-[220px] text-[9px] text-[var(--text-muted)]">{result.detail}</span>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-2 lg:grid-cols-2">
        <div className="rounded-md border border-[var(--border)] p-3 text-[11px] leading-relaxed text-[var(--text-dim)]">
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Feed health & limitations
          </h3>
          <ul className="list-disc space-y-1 pl-4 text-[10px] text-[var(--text-muted)]">
            <li>No server-side market worker in this build: feed health is reported per request, not persisted.</li>
            <li>Coinbase and Kraken data is REST-polled (no browser stream implemented for them).</li>
            <li>Binance spot/futures use browser WebSockets with automatic reconnect and 21h rotation.</li>
            <li>Forex/commodity real-time requires OANDA or Twelve Data credentials.</li>
            <li>
              Alerts: on your PC the server checks them every 30 s while DEVXTRADES runs. On Vercel the open browser checks them,
              and /api/cron/alerts when a scheduler calls it. Web Push needs `npm run vapid`.
            </li>
          </ul>
        </div>
        <div className="rounded-md border border-[var(--border)] p-3 text-[11px] leading-relaxed">
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Licensing & redistribution
          </h3>
          <p className="text-[10px] text-[var(--warn)]">
            {status?.redistribution.note ??
              "No provider licence has been verified for public redistribution. Treat this deployment as private tooling."}
          </p>
          <p className="mt-2 text-[10px] text-[var(--text-muted)]">
            Binance, Coinbase and Kraken public endpoints are used for personal analysis. OANDA and Twelve Data terms
            depend on your own subscription. Verify before exposing data publicly.
          </p>
        </div>
      </div>
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--panel-2)] px-3 py-2">
      <div className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
      <div className="num text-[12px] [overflow-wrap:anywhere]">{value}</div>
    </div>
  );
}