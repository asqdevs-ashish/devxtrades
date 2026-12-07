"use client";

import { useEffect, useState } from "react";
import { fetchStatus, type ProviderUsage, type TwelveDataPlanInfo } from "@/lib/client/api";

type Plan = TwelveDataPlanInfo;

const LABEL: Record<string, string> = { twelvedata: "Twelve Data", alphavantage: "Alpha Vantage" };

function clock(ts: number): string {
  return `${new Date(ts).toISOString().slice(11, 19)} UTC`;
}

function Meter({ used, limit }: { used: number; limit: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, limit)) * 100));
  const color = pct >= 100 ? "var(--down)" : pct >= 75 ? "var(--warn)" : "var(--up)";
  return (
    <span className="ml-2 inline-block h-1.5 w-16 overflow-hidden rounded-full bg-[var(--panel-2)] align-middle" aria-hidden="true">
      <span className="block h-full" style={{ width: `${pct}%`, background: color }} />
    </span>
  );
}

/**
 * Credit budget of a metered provider (Twelve Data / Alpha Vantage): this minute and today, as counted by this
 * server, plus what the provider itself last reported (api-credits-used / api-credits-left; daily usage from the
 * connection test), any cooldown after a 429, and — for Twelve Data — the plan used to decide about commodities.
 */
export function ProviderUsageView({ usage, plan }: { usage: ProviderUsage; plan?: Plan }) {
  const name = LABEL[usage.provider] ?? usage.provider;
  // The server reports cooldownUntil only while a cooldown is active.
  const cooling = usage.cooldownUntil;
  const state = cooling
    ? { label: "COOLING DOWN", color: "var(--warn)" }
    : usage.limited
      ? { label: "LIMIT REACHED", color: "var(--down)" }
      : { label: "WITHIN BUDGET", color: "var(--up)" };
  const sameDay = usage.upstreamDaily && new Date(usage.upstreamDaily.at).toISOString().slice(0, 10) === usage.day;
  return (
    <div className="rounded-md border border-[var(--border)] p-3 text-[11px]" data-testid={`usage-${usage.provider}`}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{name} credits</h3>
        <span className="chip" style={{ color: state.color, background: `color-mix(in srgb, ${state.color} 14%, transparent)` }}>
          {state.label}
        </span>
      </div>
      <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-1">
        {usage.perMinute ? (
          <>
            <dt className="text-[var(--text-muted)]">This minute</dt>
            <dd className="num text-[var(--text-dim)]" title="Requests this server sent in the last 60 seconds">
              {usage.usedThisMinute} / {usage.perMinute}
              <Meter used={usage.usedThisMinute} limit={usage.perMinute} />
            </dd>
          </>
        ) : null}
        <dt className="text-[var(--text-muted)]">Today</dt>
        <dd className="num text-[var(--text-dim)]" title="Requests sent today (UTC day), persisted in SQLite">
          {usage.requestsToday}
          {usage.perDay ? ` / ${usage.perDay}` : ""}
          {usage.perDay ? <Meter used={usage.requestsToday} limit={usage.perDay} /> : null}
          {usage.perDay ? <span className="text-[var(--text-muted)]"> · resets 00:00 UTC</span> : null}
        </dd>
        {usage.upstream ? (
          <>
            <dt className="text-[var(--text-muted)]">Provider says</dt>
            <dd className="num text-[var(--text-dim)]" data-testid={`usage-upstream-${usage.provider}`}>
              {usage.upstream.creditsUsed ?? "?"} used · {usage.upstream.creditsLeft ?? "?"} left{" "}
              <span className="text-[var(--text-muted)]">
                {usage.upstream.current ? "this minute" : "in the minute"} of {clock(usage.upstream.at)} (api-credits headers)
              </span>
            </dd>
          </>
        ) : null}
        {usage.upstreamDaily && sameDay ? (
          <>
            <dt className="text-[var(--text-muted)]">Provider today</dt>
            <dd className="num text-[var(--text-dim)]">
              {usage.upstreamDaily.used}
              {usage.upstreamDaily.limit ? ` / ${usage.upstreamDaily.limit}` : ""}{" "}
              <span className="text-[var(--text-muted)]">at {clock(usage.upstreamDaily.at)} (connection test; includes other apps using this key)</span>
            </dd>
          </>
        ) : null}
        {usage.rateLimitedToday ? (
          <>
            <dt className="text-[var(--text-muted)]">Refused today</dt>
            <dd className="num text-[var(--text-dim)]">{usage.rateLimitedToday} (local limit or provider 429)</dd>
          </>
        ) : null}
        {cooling ? (
          <>
            <dt className="text-[var(--warn)]">Cooldown</dt>
            <dd className="text-[var(--warn)]" data-testid={`usage-cooldown-${usage.provider}`}>
              No requests until {clock(cooling)}. {usage.cooldownReason ?? ""}
            </dd>
          </>
        ) : null}
        {plan ? (
          <>
            <dt className="text-[var(--text-muted)]">Plan</dt>
            <dd className="text-[var(--text-dim)]">
              {plan.plan}
              {plan.source === "default"
                ? " (assumed until Settings → Test connection reports it)"
                : plan.source === "invalid"
                  ? " (not recognised)"
                  : plan.checkedAt
                    ? ` (from Test connection, ${new Date(plan.checkedAt).toISOString().slice(0, 10)})`
                    : " (from Test connection)"}
              {(plan.commodities ?? !(plan.plan === "basic" || plan.plan === "free")) ? "" : " · not used for gold/silver (not on this plan)"}
              {plan.note ? <span className="block text-[var(--warn)]">{plan.note}</span> : null}
            </dd>
          </>
        ) : null}
      </dl>
      {usage.headroom ? (
        <p className="mt-1.5 text-[10px] leading-relaxed text-[var(--text-muted)]">
          The last {usage.headroom} credits of every minute are kept for opening charts. Quotes are cached and refreshed at
          most once a minute, candles once per bar; identical requests share one credit; after a 429 nothing is sent until
          the provider&apos;s reset.
        </p>
      ) : null}
    </div>
  );
}

/** Same, refreshed every few seconds from /api/v1/market/status (no provider request is made for this). */
export function LiveProviderUsage({ provider, initial, plan, refreshMs = 5_000 }: { provider: string; initial?: ProviderUsage; plan?: Plan; refreshMs?: number }) {
  const [usage, setUsage] = useState<ProviderUsage | undefined>(initial);
  const [livePlan, setPlan] = useState<Plan | undefined>(plan);
  useEffect(() => {
    let cancelled = false;
    const pull = () =>
      fetchStatus()
        .then((s) => {
          const p = s.providers.find((x) => x.provider === provider);
          if (!cancelled && p?.usage) {
            setUsage(p.usage);
            if (p.plan) setPlan(p.plan);
          }
        })
        .catch(() => undefined);
    void pull();
    const id = setInterval(pull, refreshMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [provider, refreshMs]);
  if (!usage) return null;
  return <ProviderUsageView usage={usage} plan={livePlan} />;
}
