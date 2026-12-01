"use client";

import { useEffect, useState } from "react";

interface CalendarEvent {
  date: string;
  country: string;
  event: string;
  importance: string;
  actual: string;
  forecast: string;
  previous: string;
}

interface CalendarResponse {
  status: string;
  from: string;
  to: string;
  events: CalendarEvent[];
  note?: string;
  missing?: string[];
}

const IMPORTANCE_COLOR: Record<string, string> = {
  high: "var(--down)",
  medium: "var(--warn)",
  low: "var(--text-muted)",
};

export function CalendarPanel() {
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    fetch(`/api/v1/calendar?from=${from}&to=${to}`)
      .then((r) => r.json())
      .then((d: CalendarResponse) => {
        if (!cancelled) setData(d);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Calendar unavailable");
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) return <p className="p-4 text-[11px] text-[var(--text-muted)]">Loading calendar…</p>;
  if (error) return <p className="p-4 text-[11px] text-[var(--down)]">{error}</p>;

  return (
    <div className="space-y-3">
      <div className="rounded-md border border-[var(--border)] bg-[var(--panel-2)] px-3 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="chip"
            style={{
              color: data?.status === "ok" ? "var(--up)" : "var(--warn)",
              background: data?.status === "ok" ? "color-mix(in srgb, var(--up) 14%, transparent)" : "color-mix(in srgb, var(--warn) 14%, transparent)",
            }}
          >
            {data?.status ?? "unknown"}
          </span>
          <span className="text-[var(--text-muted)]">
            {data?.from} → {data?.to}
          </span>
        </div>
        {data?.note ? <p className="mt-1 text-[10px] text-[var(--text-muted)]">{data.note}</p> : null}
        {data?.missing?.length ? (
          <p className="mt-1 text-[10px] text-[var(--warn)]">Missing configuration: {data.missing.join(", ")}</p>
        ) : null}
      </div>

      {data?.events.length ? (
        <div className="overflow-auto rounded-md border border-[var(--border)]">
          <table className="grid-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Country</th>
                <th>Event</th>
                <th>Importance</th>
                <th className="text-right">Actual</th>
                <th className="text-right">Forecast</th>
                <th className="text-right">Previous</th>
              </tr>
            </thead>
            <tbody>
              {data.events.map((e, i) => (
                <tr key={`${e.date}-${e.event}-${i}`}>
                  <td className="num">{e.date}</td>
                  <td>{e.country}</td>
                  <td>{e.event}</td>
                  <td style={{ color: IMPORTANCE_COLOR[e.importance.toLowerCase()] ?? "var(--text-muted)" }}>
                    {e.importance}
                  </td>
                  <td className="num text-right">{e.actual || "—"}</td>
                  <td className="num text-right">{e.forecast || "—"}</td>
                  <td className="num text-right">{e.previous || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-md border border-[var(--border)] p-4 text-[11px] leading-relaxed text-[var(--text-muted)]">
          <p className="font-medium text-[var(--text-dim)]">No events shown</p>
          <p className="mt-1">
            MarketPulse does not invent economic releases. To populate this calendar, enable Twelve Data with a plan that
            includes the economic calendar endpoint:
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-4">
            <li>
              Create a key at <span className="num">twelvedata.com</span>.
            </li>
            <li>
              Add <span className="num">TWELVEDATA_ENABLED=true</span> and{" "}
              <span className="num">TWELVEDATA_API_KEY=…</span> to <span className="num">.env.local</span>.
            </li>
            <li>Restart the dev server and reload this page.</li>
          </ol>
          <p className="mt-2">
            News feeds follow the same rule: no verified provider configured means no headlines are displayed.
          </p>
        </div>
      )}
    </div>
  );
}