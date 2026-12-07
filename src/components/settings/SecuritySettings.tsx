"use client";

import { useCallback, useEffect, useState } from "react";
import { Btn } from "@/components/ui";
import { Icon } from "@/components/icons";
import { toast } from "@/components/toast";
import { useOwner } from "@/lib/client/owner";
import { clearPrivateBrowserData, signOut } from "@/lib/client/signOut";

interface Device {
  id: string;
  label: string;
  remember: boolean;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  current: boolean;
}

interface SessionsResponse {
  devices: Device[];
  rememberDays: number;
  sessionVersion: string;
  lockout: { maxAttempts: number; minutes: number; failuresInWindow: number; lockedUntil: number | null };
}

function when(ts: number): string {
  return new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function relative(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

/** Settings → Security: signed-in owner, active devices (sign out one / all) and how "Remember this device" works. */
export function SecuritySettings() {
  const owner = useOwner();
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/sessions", { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      setData(body as SessionsResponse);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load devices");
    }
  }, []);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/sessions", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
        if (alive) setData(body as SessionsResponse);
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : "Could not load devices"));
    return () => {
      alive = false;
    };
  }, []);

  const runSignOut = async (scope: "this" | "all") => {
    if (scope === "all" && !window.confirm("Sign out every browser and device, including this one? Each will need the password again.")) return;
    setBusy(true);
    let res = await signOut(scope);
    if ("unsaved" in res) {
      if (!window.confirm("Some workspace changes could not be saved to the server yet. Sign out anyway and lose them?")) {
        setBusy(false);
        return;
      }
      res = await signOut(scope, true);
    }
    if ("error" in res) toast("Sign-out failed", res.error, "down");
    setBusy(false);
  };

  const revoke = async (d: Device) => {
    if (d.current) return runSignOut("this");
    if (!window.confirm(`Sign out "${d.label}"? That browser will need the password again.`)) return;
    setBusy(true);
    try {
      const res = await fetch("/api/auth/sessions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: d.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      if (body.current) {
        await clearPrivateBrowserData();
        window.location.replace("/login");
        return;
      }
      toast("Device signed out", d.label, "up");
      await load();
    } catch (err) {
      toast("Could not sign out the device", err instanceof Error ? err.message : "", "down");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3" data-testid="security-settings">
      <section className="panel rounded-md p-3 text-[12px]">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">Owner account</h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2">
            <Icon name="user" size={14} />
            Signed in as <b data-testid="security-owner">{owner ?? "…"}</b>
          </span>
          <span className="ml-auto flex flex-wrap gap-1.5">
            <Btn disabled={busy} onClick={() => runSignOut("this")} data-testid="logout-this">
              <Icon name="logout" size={13} /> Sign out
            </Btn>
            <Btn variant="danger" disabled={busy} onClick={() => runSignOut("all")} data-testid="logout-all">
              Sign out all devices
            </Btn>
          </span>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
          DEVXTRADES has one owner account: <code>AUTH_USERNAME</code> and <code>AUTH_PASSWORD</code> live in .env.local or the
          Vercel environment variables, never in the database or the browser. To change the password, edit AUTH_PASSWORD and
          restart (on Vercel: update the variable and redeploy): every device is signed out automatically.
        </p>
      </section>

      <section className="panel rounded-md p-3 text-[12px]" aria-labelledby="devices-title">
        <div className="mb-2 flex flex-wrap items-baseline gap-2">
          <h2 id="devices-title" className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            Active devices
          </h2>
          <span className="text-[11px] text-[var(--text-muted)]">{data ? `${data.devices.length} signed in` : ""}</span>
          <button className="ml-auto text-[11px] text-[var(--accent)] hover:underline" onClick={() => void load()}>
            refresh
          </button>
        </div>
        {error ? <p className="text-[var(--down)]">{error}</p> : null}
        {!data && !error ? <p className="text-[var(--text-muted)]">Loading…</p> : null}
        <ul className="flex flex-col divide-y divide-[var(--border)] rounded border border-[var(--border)]" data-testid="device-list">
          {data?.devices.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid="device-row" data-current={d.current || undefined}>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-1.5 font-medium">
                  {d.label}
                  {d.current ? (
                    <span className="chip text-[9px]" style={{ color: "var(--up)" }}>
                      THIS BROWSER
                    </span>
                  ) : null}
                  <span className="chip text-[9px]">{d.remember ? "REMEMBERED" : "UNTIL BROWSER CLOSES"}</span>
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Signed in {when(d.createdAt)} · last active {relative(d.lastSeenAt)} · expires {when(d.expiresAt)}
                </span>
              </span>
              <Btn disabled={busy} onClick={() => void revoke(d)} data-testid="device-logout">
                {d.current ? "Sign out" : "Sign out device"}
              </Btn>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel rounded-md p-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
        <h2 className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">How “Remember this device” works</h2>
        <ul className="list-disc space-y-1 pl-4">
          <li>
            A remembered browser stays signed in for {data?.rememberDays ?? 30} days, renewed while you use it, across refreshes, browser
            restarts and new deployments. Without it, the sign-in ends when the browser closes (at most 12 hours).
          </li>
          <li>
            It is a secure HttpOnly cookie in this browser profile only. Another browser, another profile, another device, a private /
            incognito window, or clearing this site&apos;s cookies needs the password again. No device fingerprinting is used.
          </li>
          <li>
            Every device is signed out when the password, the username, AUTH_SESSION_SECRET or AUTH_SESSION_VERSION
            {data ? ` (now ${data.sessionVersion})` : ""} changes.
          </li>
          <li>
            Failed sign-ins: after {data?.lockout.maxAttempts ?? 5} wrong attempts sign-in is locked for {data?.lockout.minutes ?? 15} minutes.
            {data ? ` Failed attempts in the current window: ${data.lockout.failuresInWindow}.` : ""}
            {data?.lockout.lockedUntil ? ` Locked until ${when(data.lockout.lockedUntil)}.` : ""}
          </li>
          <li>Signing out removes this browser&apos;s offline copy of the workspace; your data stays safe in the database.</li>
        </ul>
      </section>
    </div>
  );
}
