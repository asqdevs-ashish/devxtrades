"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ProviderCatalogEntry, ProviderSection } from "@/lib/providers/catalog";
import { Btn, Toggle } from "@/components/ui";
import { Icon } from "@/components/icons";
import { ChartPreferences } from "../chart/ChartPreferences";
import { GlobalEmaEditor } from "../chart/GlobalEmaEditor";
import { toast } from "@/components/toast";
import { useAppStore } from "@/store/useAppStore";
import { flushStateSync, onSyncState, type SyncState } from "@/lib/client/serverStorage";
import type { ProviderHealth, ProviderUsage } from "@/lib/client/api";
import { LiveProviderUsage } from "@/components/ProviderUsage";
import { AppearanceSettings } from "@/components/theme/ThemeCards";
import { SecuritySettings } from "./SecuritySettings";

interface ProviderState {
  id: string;
  enabled: boolean;
  environment: string | null;
  configured: boolean;
  missing: string[];
  credentialSource: "settings" | "env" | "public" | "none";
  fieldSources: Record<string, "env" | "settings">;
  envVars: Record<string, string>;
  enabledVar: string | null;
  environmentVar: string | null;
  enabledSource: "env" | "settings" | "default";
  environmentSource: "env" | "settings" | "default";
  shadowed: string[];
  envIssues: string[];
  /** Masked hints of the encrypted copies saved in Settings. */
  storedFields: Record<string, string>;
  lastTestAt: number | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  lastTestStatus: string | null;
  lastSuccessAt: number | null;
}

interface KeyHealth {
  present: boolean;
  format: string;
  storedCount: number;
  decryptsStored: boolean | null;
  message: string;
}

const TEST_STATUS: Record<string, { label: string; color: string }> = {
  connected: { label: "CONNECTED", color: "var(--up)" },
  not_configured: { label: "NOT CONFIGURED", color: "var(--warn)" },
  disabled: { label: "DISABLED", color: "var(--text-muted)" },
  auth_failed: { label: "AUTHENTICATION FAILED", color: "var(--down)" },
  rate_limited: { label: "RATE LIMITED", color: "var(--down)" },
  data_unavailable: { label: "DATA UNAVAILABLE", color: "var(--warn)" },
  disconnected: { label: "DISCONNECTED", color: "var(--down)" },
};

const SOURCE_LABEL: Record<ProviderState["credentialSource"], string> = {
  env: "Configured through .env.local",
  settings: "Encrypted app settings",
  public: "Public API · no key",
  none: "Not configured",
};

type ProviderRow = ProviderCatalogEntry & { state?: ProviderState; usage?: ProviderUsage; health?: ProviderHealth };

const SECTIONS: Array<{ id: ProviderSection; label: string; hint: string }> = [
  { id: "crypto", label: "Crypto providers", hint: "Public exchange APIs. No account or key required." },
  { id: "forex", label: "Forex providers", hint: "ECB reference rates work without a key. Live bid/ask needs OANDA or Twelve Data." },
  { id: "commodity", label: "Commodity providers", hint: "No free exchange-futures feed exists. Free options are OANDA CFDs and Alpha Vantage end-of-day series." },
];

/** Modules with no working free provider (verified 2026-12-06), shown so nobody looks for a missing setting. */
const UNAVAILABLE: Array<{ id: string; label: string; text: string }> = [
  {
    id: "calendar",
    label: "Economic calendar",
    text: "Unavailable: Twelve Data removed /economic_calendar (HTTP 404) and Alpha Vantage has no calendar function. No events are invented; nothing to configure.",
  },
  {
    id: "news",
    label: "News",
    text: "Unavailable: no news integration is implemented. Alpha Vantage NEWS_SENTIMENT is a premium (paid) function. Nothing to configure.",
  },
];

type Tab = "providers" | "appearance" | "chart" | "notifications" | "data" | "security";
const TABS: Array<[Tab, string, string]> = [
  ["providers", "Data providers", "layers"],
  ["appearance", "Appearance", "palette"],
  ["chart", "Chart & drawing", "sliders"],
  ["notifications", "Notifications", "bell"],
  ["data", "Data & backup", "download"],
  ["security", "Security", "shield"],
];
const isTab = (v: string | null): v is Tab => TABS.some(([id]) => id === v);

function ago(ts: number | null): string {
  if (!ts) return "never";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(ts).toLocaleString();
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: { message?: string } }).error?.message ?? `HTTP ${res.status}`);
  return data as T;
}

export function SettingsPage({ initialTab = "providers" }: { initialTab?: Tab }) {
  // The open section lives in the URL (?tab=security), so the account menu and bookmarks can link to it.
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requested = params.get("tab");
  const tab: Tab = isTab(requested) ? requested : initialTab;
  const setTab = (next: Tab) => router.replace(next === "providers" ? pathname : `${pathname}?tab=${next}`, { scroll: false });
  const [rows, setRows] = useState<ProviderRow[]>([]);
  const [keyPresent, setKeyPresent] = useState(true);
  const [keyHealth, setKeyHealth] = useState<KeyHealth | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const data = await api<{ providers: ProviderRow[]; encryptionKeyPresent: boolean; encryptionKey: KeyHealth }>("/api/v1/settings/providers");
      setRows(data.providers);
      setKeyPresent(data.encryptionKeyPresent);
      setKeyHealth(data.encryptionKey);
    } catch (err) {
      toast("Could not load providers", err instanceof Error ? err.message : "", "down");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    api<{ providers: ProviderRow[]; encryptionKeyPresent: boolean; encryptionKey: KeyHealth }>("/api/v1/settings/providers")
      .then((data) => {
        if (!alive) return;
        setRows(data.providers);
        setKeyPresent(data.encryptionKeyPresent);
        setKeyHealth(data.encryptionKey);
      })
      .catch((err) => toast("Could not load providers", err instanceof Error ? err.message : "", "down"))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="grid gap-3 lg:grid-cols-[200px_minmax(0,1fr)]">
      <nav className="panel flex gap-1 overflow-x-auto rounded-md p-1 lg:flex-col lg:self-start" aria-label="Settings sections">
        {TABS.map(([id, label, icon]) => (
          <button
            key={id}
            aria-current={tab === id ? "page" : undefined}
            data-testid={`settings-tab-${id}`}
            className={`flex items-center gap-2 whitespace-nowrap rounded px-2.5 py-1.5 text-left text-[12px] ${tab === id ? "bg-[var(--chip)] text-[var(--accent)]" : "text-[var(--text-dim)] hover:text-[var(--text)]"}`}
            onClick={() => setTab(id)}
          >
            <Icon name={icon} size={13} /> {label}
          </button>
        ))}
      </nav>

      <div className="min-w-0">
        {tab === "providers" ? (
          <div className="flex flex-col gap-4">
            {!keyPresent ? (
              <div className="panel rounded-md border-[var(--down)] p-3 text-[12px] text-[var(--down)]">
                APP_ENCRYPTION_KEY is missing. Stop the app and run <code>npm run setup</code>, then start it again. Keys cannot be saved
                without it.
              </div>
            ) : keyHealth && (keyHealth.decryptsStored === false || keyHealth.format === "passphrase" || keyHealth.format === "too-short") ? (
              <div
                className="panel rounded-md p-3 text-[12px]"
                data-testid="encryption-key-warning"
                style={{ color: keyHealth.decryptsStored === false ? "var(--down)" : "var(--warn)" }}
              >
                {keyHealth.message}
              </div>
            ) : null}
            <div className="panel rounded-md p-3 text-[11px] leading-relaxed text-[var(--text-muted)]" data-testid="provider-precedence">
              <b className="text-[var(--text-dim)]">Where keys come from</b> (per provider): 1) a value in{" "}
              <code className="text-[var(--text-dim)]">.env.local</code> (e.g. <code>OANDA_API_KEY</code>) always wins; 2) otherwise the key
              saved here, encrypted with AES-256-GCM in <code className="text-[var(--text-dim)]">data/devxtrades.db</code>; 3) public
              providers need no key. Keys are never sent back to the browser: you only see the last 4 characters of a saved key and the
              variable name of an .env.local key. <b className="text-[var(--text-dim)]">Test</b> uses the values you typed without saving
              them. Free-tier limits are enforced locally, so the app stops before your quota runs out. Check everything from PowerShell
              with <code>npm run env:check</code> and <code>npm run providers:check</code>.
            </div>
            {loading ? <p className="text-[12px] text-[var(--text-muted)]">Loading providers…</p> : null}
            {SECTIONS.map((section) => {
              const list = rows.filter((r) => r.sections.includes(section.id));
              if (!list.length) return null;
              return (
                <section key={section.id} aria-labelledby={`sec-${section.id}`}>
                  <div className="mb-1.5 flex flex-wrap items-baseline gap-x-3">
                    <h2 id={`sec-${section.id}`} className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
                      {section.label}
                    </h2>
                    <span className="text-[11px] text-[var(--text-muted)]">{section.hint}</span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {list.map((row) => (
                      <ProviderCard key={`${section.id}-${row.id}`} row={row} onChanged={load} />
                    ))}
                  </div>
                </section>
              );
            })}
            {UNAVAILABLE.map((u) => (
              <section key={u.id} aria-labelledby={`sec-${u.id}`} data-testid={`unavailable-${u.id}`}>
                <h2 id={`sec-${u.id}`} className="mb-1.5 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
                  {u.label}
                </h2>
                <p className="panel rounded-md px-3 py-2 text-[11px] text-[var(--text-muted)]">{u.text}</p>
              </section>
            ))}
          </div>
        ) : null}
        {tab === "chart" ? (
          <div className="panel rounded-md p-4" data-testid="chart-settings">
            <ChartPreferences />
            <div className="mt-5">
              <GlobalEmaEditor />
            </div>
          </div>
        ) : null}
        {tab === "appearance" ? <AppearanceSettings /> : null}
        {tab === "notifications" ? <NotificationSettings /> : null}
        {tab === "data" ? <DataSettings /> : null}
        {tab === "security" ? <SecuritySettings /> : null}
      </div>
    </div>
  );
}

function ProviderCard({ row, onChanged }: { row: ProviderRow; onChanged: () => void }) {
  const st = row.state;
  const [values, setValues] = useState<Record<string, string>>({});
  const [reveal, setReveal] = useState<Record<string, boolean>>({});
  const [envChoice, setEnv] = useState<string | null>(null);
  const env = envChoice ?? st?.environment ?? row.environments?.[0]?.id ?? null;
  const [busy, setBusy] = useState<null | "test" | "save" | "remove" | "toggle">(null);
  const [result, setResult] = useState<{ ok: boolean; status?: string; message: string; at: number; unsaved: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const keyless = row.fields.length === 0;
  const dirty = Object.values(values).some((v) => v.trim()) || (row.environments && env !== st?.environment);

  const envLocked = st?.enabledSource === "env";
  const envEnvironment = st?.environmentSource === "env";
  const status: { label: string; color: string } = !st?.enabled
    ? TEST_STATUS.disabled
    : !st.configured
      ? TEST_STATUS.not_configured
      : row.usage?.limited
        ? TEST_STATUS.rate_limited
        : st.lastTestStatus && TEST_STATUS[st.lastTestStatus]
          ? TEST_STATUS[st.lastTestStatus]
          : st.lastTestOk === false
            ? { label: "TEST FAILED", color: "var(--down)" }
            : st.lastTestOk
              ? TEST_STATUS.connected
              : { label: keyless ? "READY · UNTESTED" : "CONFIGURED · UNTESTED", color: "var(--accent)" };
  const source = st?.credentialSource ?? (keyless ? "public" : "none");

  const test = async () => {
    setBusy("test");
    try {
      const res = await api<{ ok: boolean; status: string; message: string; testedAt: number; testedUnsavedValues: boolean }>(
        `/api/v1/settings/providers/${row.id}/test`,
        { method: "POST", body: JSON.stringify({ credentials: values, environment: env }) },
      );
      setResult({ ok: res.ok, status: res.status, message: res.message, at: res.testedAt, unsaved: res.testedUnsavedValues });
      if (!res.testedUnsavedValues) onChanged();
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : "Test failed", at: Date.now(), unsaved: false });
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    const typed = row.fields.filter((f) => values[f.key]?.trim());
    const replacing = typed.filter((f) => st?.storedFields[f.key]);
    const overridden = typed.filter((f) => st?.fieldSources[f.key] === "env");
    const warnings = [
      replacing.length
        ? `This replaces the saved ${replacing.map((f) => `${f.label} (${st?.storedFields[f.key]})`).join(", ")}.`
        : "",
      overridden.length
        ? `${overridden.map((f) => st?.envVars[f.key]).join(", ")} in .env.local takes precedence, so the saved value is only a fallback until you remove it from .env.local.`
        : "",
    ].filter(Boolean);
    if (warnings.length && !window.confirm(`${warnings.join("\n\n")}\n\nSave ${row.label}?`)) return;
    setBusy("save");
    try {
      await api(`/api/v1/settings/providers/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({ credentials: values, environment: env, enabled: true }),
      });
      setValues({});
      toast(`${row.label} saved`, "Credentials encrypted and stored. Running a connection test…", "up");
      // Record a test against the stored values so the status reflects reality.
      const res = await api<{ ok: boolean; message: string; testedAt: number }>(`/api/v1/settings/providers/${row.id}/test`, {
        method: "POST",
        body: "{}",
      });
      setResult({ ok: res.ok, status: (res as { status?: string }).status, message: res.message, at: res.testedAt, unsaved: false });
      onChanged();
    } catch (err) {
      toast("Save failed", err instanceof Error ? err.message : "", "down");
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    const envNote =
      source === "env" ? " Values in .env.local are not touched: remove them from .env.local yourself if you want them gone." : "";
    if (!window.confirm(`Remove the encrypted keys and settings saved for ${row.label}? This cannot be undone.${envNote}`)) return;
    setBusy("remove");
    try {
      await api(`/api/v1/settings/providers/${row.id}`, { method: "DELETE" });
      setResult(null);
      setValues({});
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (enabled: boolean) => {
    setBusy("toggle");
    try {
      await api(`/api/v1/settings/providers/${row.id}`, { method: "PUT", body: JSON.stringify({ enabled }) });
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  return (
    <article className="panel rounded-md" data-testid={`provider-${row.id}`}>
      <button
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="min-w-[170px] text-[13px] font-semibold text-[var(--text)]">{row.label}</span>
        <span className="chip" style={{ color: status.color, background: `color-mix(in srgb, ${status.color} 14%, transparent)` }}>
          {status.label}
        </span>
        <span className="chip" data-testid={`provider-source-${row.id}`} title="Where this provider's configuration comes from">
          {SOURCE_LABEL[source]}
        </span>
        <span className="chip">{row.pricingLabel}</span>
        <span className="hidden min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)] md:inline">{row.assets}</span>
        <span className="ml-auto flex items-center gap-3 text-[10px] text-[var(--text-muted)]">
          {row.usage?.perDay ? (
            <span className="num" title="Requests used today against the free daily limit (resets 00:00 UTC)">
              {row.usage.requestsToday}/{row.usage.perDay} today
            </span>
          ) : null}
          <span title="Last successful data response from this provider">last update {ago(st?.lastSuccessAt ?? null)}</span>
          <Icon name="chevronDown" size={14} className={open ? "rotate-180" : ""} />
        </span>
      </button>

      {open ? (
        <div className="grid gap-3 border-t border-[var(--border)] px-3 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11px]">
            <dt className="text-[var(--text-muted)]">Supported</dt>
            <dd className="text-[var(--text-dim)]">{row.assets}</dd>
            <dt className="text-[var(--text-muted)]">Free tier</dt>
            <dd className="text-[var(--text-dim)]">{row.freeTier}</dd>
            <dt className="text-[var(--text-muted)]">Limits</dt>
            <dd className="text-[var(--text-dim)]">{row.limits}</dd>
            <dt className="text-[var(--text-muted)]">Real-time</dt>
            <dd className="text-[var(--text-dim)]">{row.realtime}</dd>
            {row.usage ? (
              <>
                <dt className="text-[var(--text-muted)]">Rate limit</dt>
                <dd className="num text-[var(--text-dim)]">
                  {row.usage.perMinute ? `${row.usage.usedThisMinute}/${row.usage.perMinute} this minute · ` : ""}
                  {row.usage.requestsToday} requests today
                  {row.usage.perDay ? ` of ${row.usage.perDay}` : ""}
                  {row.usage.rateLimitedToday ? ` · ${row.usage.rateLimitedToday} refused` : ""}
                </dd>
              </>
            ) : null}
            {row.health ? (
              <>
                <dt className="text-[var(--text-muted)]">Health</dt>
                <dd className="num text-[var(--text-dim)]" data-testid={`provider-health-${row.id}`}>
                  {row.health.lastOkAt ? `REST OK ${new Date(row.health.lastOkAt).toLocaleTimeString()}` : "No REST request yet"}
                  {row.health.lastError && row.health.lastErrorAt && (!row.health.lastOkAt || row.health.lastErrorAt > row.health.lastOkAt) ? (
                    <span style={{ color: "var(--warn)" }}>
                      {" "}
                      · last error {new Date(row.health.lastErrorAt).toLocaleTimeString()}: {row.health.lastError}
                    </span>
                  ) : null}
                  {row.health.cooldownUntil && row.health.cooldownUntil > (row.health.lastErrorAt ?? 0) ? (
                    <span style={{ color: "var(--warn)" }}> · paused until {new Date(row.health.cooldownUntil).toLocaleTimeString()}</span>
                  ) : null}
                  <span className="text-[var(--text-muted)]"> · live stream status is shown on each chart</span>
                </dd>
              </>
            ) : null}
            <dt className="text-[var(--text-muted)]">Configured via</dt>
            <dd className="text-[var(--text-dim)]">
              {SOURCE_LABEL[source]}
              {st?.enabledVar ? (
                <span className="text-[var(--text-muted)]">
                  {" "}
                  · on/off: {envLocked ? `${st.enabledVar} in .env.local` : `Settings toggle (or ${st.enabledVar})`}
                </span>
              ) : null}
            </dd>
            <dt className="text-[var(--text-muted)]">Last test</dt>
            <dd className="text-[var(--text-dim)]">
              {st?.lastTestAt
                ? `${st.lastTestStatus && TEST_STATUS[st.lastTestStatus] ? TEST_STATUS[st.lastTestStatus].label : st.lastTestOk ? "OK" : "Failed"} · ${ago(st.lastTestAt)}`
                : "never"}
            </dd>
            <dt className="text-[var(--text-muted)]">Last update</dt>
            <dd className="text-[var(--text-dim)]">{ago(st?.lastSuccessAt ?? null)}</dd>
            {row.caveat ? (
              <>
                <dt className="text-[var(--text-muted)]">Note</dt>
                <dd className="text-[var(--warn)]">{row.caveat}</dd>
              </>
            ) : null}
            <dt className="text-[var(--text-muted)]">Docs</dt>
            <dd className="flex flex-wrap gap-x-3">
              <a className="text-[var(--accent)] hover:underline" href={row.docsUrl} target="_blank" rel="noreferrer noopener">
                API docs
              </a>
              {row.pricingUrl ? (
                <a className="text-[var(--accent)] hover:underline" href={row.pricingUrl} target="_blank" rel="noreferrer noopener">
                  Pricing
                </a>
              ) : null}
              {row.signupUrl ? (
                <a className="text-[var(--accent)] hover:underline" href={row.signupUrl} target="_blank" rel="noreferrer noopener">
                  {row.id === "oanda" ? "Open a free practice account" : "Get a free key"}
                </a>
              ) : null}
              {row.keyUrl ? (
                <a className="text-[var(--accent)] hover:underline" href={row.keyUrl} target="_blank" rel="noreferrer noopener">
                  Find my API key
                </a>
              ) : null}
            </dd>
          </dl>

          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            autoComplete="off"
          >
            {keyless ? (
              <p className="rounded border border-[var(--border)] bg-[var(--bg-elev)] px-2 py-1.5 text-[11px] text-[var(--text-dim)]">
                Public API – No key required
              </p>
            ) : null}
            {source === "env" ? (
              <p
                className="rounded border px-2 py-1.5 text-[11px] text-[var(--up)]"
                style={{ borderColor: "color-mix(in srgb, var(--up) 40%, transparent)" }}
                data-testid={`provider-env-${row.id}`}
              >
                Configured through .env.local (
                {Object.entries(st?.fieldSources ?? {})
                  .filter(([, src]) => src === "env")
                  .map(([k]) => st?.envVars[k])
                  .join(", ")}
                ). Edit .env.local and restart DEVXTRADES to change it.
              </p>
            ) : null}
            {st?.envIssues.length ? <p className="text-[10px] text-[var(--warn)]">{st.envIssues.join(" · ")}</p> : null}
            {row.fields.map((f) => {
              const stored = st?.storedFields[f.key];
              const fromEnv = st?.fieldSources[f.key] === "env";
              return (
                <label key={f.key} className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                  <span>
                    {f.label}
                    {f.required ? " *" : ""}
                    {fromEnv ? (
                      <span className="ml-2 text-[var(--up)]">in use: {st?.envVars[f.key]} (.env.local)</span>
                    ) : stored ? (
                      <span className="ml-2 text-[var(--up)]">in use: stored {stored}</span>
                    ) : null}
                    {fromEnv && stored ? <span className="ml-2 text-[var(--text-muted)]">· fallback stored {stored}</span> : null}
                  </span>
                  <span className="flex gap-1">
                    <input
                      className="input num"
                      type={f.secret && !reveal[f.key] ? "password" : "text"}
                      autoComplete="off"
                      spellCheck={false}
                      name={`${row.id}-${f.key}`}
                      aria-label={`${row.label} ${f.label}`}
                      placeholder={
                        fromEnv
                          ? `Set by ${st?.envVars[f.key]} in .env.local (optional fallback)`
                          : stored
                            ? "Leave empty to keep the stored value"
                            : f.placeholder
                      }
                      value={values[f.key] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    />
                    {f.secret ? (
                      <button
                        type="button"
                        className="tool-grid-btn shrink-0"
                        aria-label={reveal[f.key] ? "Hide value" : "Show value"}
                        onClick={() => setReveal((r) => ({ ...r, [f.key]: !r[f.key] }))}
                      >
                        <Icon name="eye" size={14} />
                      </button>
                    ) : null}
                  </span>
                </label>
              );
            })}
            {row.environments ? (
              <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
                <span>
                  Environment{envEnvironment ? <span className="ml-2 text-[var(--up)]">set by {st?.environmentVar} in .env.local</span> : null}
                </span>
                <select className="input" value={env ?? ""} onChange={(e) => setEnv(e.target.value)} disabled={envEnvironment}>
                  {row.environments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Btn onClick={test} disabled={busy !== null}>
                <Icon name="activity" size={13} /> {busy === "test" ? "Testing…" : "Test connection"}
              </Btn>
              {!keyless ? (
                <Btn variant="primary" type="submit" disabled={busy !== null || !dirty}>
                  {busy === "save" ? "Saving…" : "Save"}
                </Btn>
              ) : null}
              {!keyless && Object.keys(st?.storedFields ?? {}).length ? (
                <Btn variant="danger" onClick={remove} disabled={busy !== null}>
                  <Icon name="trash" size={13} /> Remove saved key
                </Btn>
              ) : null}
              <span className="ml-auto" title={envLocked ? `Set by ${st?.enabledVar}=${st?.enabled ? "true" : "false"} in .env.local` : undefined}>
                <Toggle checked={Boolean(st?.enabled)} onChange={(v) => void toggle(v)} label="Enabled" disabled={envLocked || busy !== null} />
              </span>
            </div>
            {result ? (
              <p
                role="status"
                className="rounded border px-2 py-1.5 text-[11px]"
                style={{
                  color: result.ok ? "var(--up)" : "var(--down)",
                  borderColor: `color-mix(in srgb, ${result.ok ? "var(--up)" : "var(--down)"} 40%, transparent)`,
                }}
              >
                {result.ok ? "✓ " : "✗ "}
                {result.status && TEST_STATUS[result.status] ? <b>{TEST_STATUS[result.status].label}: </b> : null}
                {result.message}
                {result.unsaved ? <span className="text-[var(--text-muted)]"> (typed values, not saved yet)</span> : null}
              </p>
            ) : st?.lastTestMessage ? (
              <p className="text-[11px] text-[var(--text-muted)]">Last result: {st.lastTestMessage}</p>
            ) : null}
          </form>
          {row.usage && (row.usage.perMinute || row.usage.perDay) ? (
            <div className="md:col-span-2">
              <LiveProviderUsage provider={row.id} initial={row.usage} />
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function NotificationSettings() {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const [push, setPush] = useState<{ configured: boolean; publicKey: string | null; subscriptions: number } | null>(null);
  const [worker, setWorker] = useState<{
    active: boolean;
    mode?: "loop" | "cron";
    lastRunAt: number | null;
    evaluated: number;
    triggered: number;
    lastError: string | null;
    lastCycle?: { startedAt: number | null; finishedAt: number | null; status: string | null; message: string | null } | null;
    cronSecretSet?: boolean;
  } | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const permission = typeof Notification !== "undefined" ? Notification.permission : "unsupported";

  const refresh = useCallback(async () => {
    setPush(await api("/api/v1/push"));
    setWorker(await api("/api/v1/alerts/worker"));
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      setSubscribed(Boolean(sub));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all([api<typeof push>("/api/v1/push"), api<typeof worker>("/api/v1/alerts/worker")])
      .then(async ([p, w]) => {
        const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
        const sub = await reg?.pushManager?.getSubscription();
        if (!alive) return;
        setPush(p);
        setWorker(w);
        setSubscribed(Boolean(sub));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const enablePush = async () => {
    if (!push?.publicKey) return;
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notification permission was not granted");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(push.publicKey) });
      await api("/api/v1/push", { method: "POST", body: JSON.stringify({ subscription: sub.toJSON(), test: true }) });
      localStorage.setItem("devxtrades:push", "1");
      updateSettings({ notificationsEnabled: true });
      toast("Web Push enabled", "A test notification was sent.", "up");
      await refresh();
    } catch (err) {
      toast("Push setup failed", err instanceof Error ? err.message : "", "down");
    } finally {
      setBusy(false);
    }
  };

  const disablePush = async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      await api("/api/v1/push", { method: "DELETE", body: JSON.stringify({ endpoint: sub.endpoint }) });
      await sub.unsubscribe();
    }
    localStorage.removeItem("devxtrades:push");
    await refresh();
  };

  return (
    <div className="flex flex-col gap-3">
      <section className="panel rounded-md p-3">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">Background alert worker</h2>
        <dl className="grid grid-cols-[150px_minmax(0,1fr)] gap-y-1 text-[12px]">
          <dt className="text-[var(--text-muted)]">Status</dt>
          {worker?.mode === "cron" ? (
            <dd style={{ color: worker.cronSecretSet ? "var(--text-dim)" : "var(--warn)" }} data-testid="worker-mode">
              {worker.cronSecretSet ? "Scheduled (runs when /api/cron/alerts is called)" : "No schedule: CRON_SECRET is not set"}
            </dd>
          ) : (
            <dd style={{ color: worker?.active ? "var(--up)" : "var(--down)" }} data-testid="worker-mode">
              {worker?.active ? "Running (every 30s)" : "Not running"}
            </dd>
          )}
          <dt className="text-[var(--text-muted)]">Last cycle</dt>
          <dd className="text-[var(--text-dim)]">
            {ago(worker?.lastCycle?.finishedAt ?? worker?.lastRunAt ?? null)}
            {worker?.lastCycle?.status === "error" ? <span className="text-[var(--down)]"> · failed</span> : null}
          </dd>
          <dt className="text-[var(--text-muted)]">Since start</dt>
          <dd className="num text-[var(--text-dim)]">
            {worker?.evaluated ?? 0} evaluations · {worker?.triggered ?? 0} triggers
          </dd>
          {worker?.lastError ? (
            <>
              <dt className="text-[var(--text-muted)]">Last error</dt>
              <dd className="text-[var(--down)]">{worker.lastError}</dd>
            </>
          ) : null}
        </dl>
        {worker?.mode === "cron" ? (
          <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
            On Vercel there is no always-running server. While DEVXTRADES is open, alerts are checked in this browser. With the browser
            closed they are checked only when a scheduler calls <code>/api/cron/alerts</code> with <code>Authorization: Bearer CRON_SECRET</code>
            (Vercel Cron on Hobby runs at most once a day; an external free scheduler or Vercel Pro can run it every few minutes). See
            VERCEL_DEPLOYMENT_HINGLISH.md.
          </p>
        ) : (
          <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
            Alerts are checked by the DEVXTRADES server process, so they keep running with the browser closed. They pause when the
            Node process stops or Windows sleeps.
          </p>
        )}
      </section>

      <section className="panel rounded-md p-3">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">Web Push</h2>
        {!push?.configured ? (
          <p className="text-[12px] text-[var(--text-dim)]">
            Not set up. Run <code className="num">npm run vapid</code> in the project folder, restart DEVXTRADES, then return here.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="text-[var(--text-dim)]">
              Permission: <b>{permission}</b> · this browser {subscribed ? "is subscribed" : "is not subscribed"} · {push.subscriptions}{" "}
              device(s) total
            </span>
            {subscribed ? (
              <>
                <Btn onClick={() => api("/api/v1/push", { method: "POST", body: JSON.stringify({ test: true }) }).then(() => toast("Test sent", "", "up"))}>
                  Send test
                </Btn>
                <Btn variant="danger" onClick={disablePush}>
                  Disable on this device
                </Btn>
              </>
            ) : (
              <Btn variant="primary" onClick={enablePush} disabled={busy}>
                Enable push on this device
              </Btn>
            )}
          </div>
        )}
        <p className="mt-2 text-[11px] text-[var(--text-muted)]">
          Push needs a secure origin: the HTTPS address of a Vercel deployment works on every device; locally, http://localhost works
          on this PC only (phones on your Wi-Fi would need HTTPS).
        </p>
      </section>

      <section className="panel rounded-md p-3">
        <Toggle
          checked={settings.notificationsEnabled}
          onChange={async (v) => {
            if (v && typeof Notification !== "undefined" && Notification.permission !== "granted") await Notification.requestPermission();
            updateSettings({ notificationsEnabled: v });
          }}
          label="Show a desktop notification while DEVXTRADES is open (when Web Push is off)"
        />
      </section>
    </div>
  );
}

function DataSettings() {
  const [info, setInfo] = useState<{
    database: string;
    mode?: "sqlite" | "turso";
    available?: boolean;
    directory: string | null;
    backups: Array<{ file: string; bytes: number; createdAt: number }>;
  } | null>(null);
  const cloud = info?.mode === "turso";
  const [sync, setSync] = useState<{ state: SyncState; at: number | null }>({ state: "idle", at: null });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => setInfo(await api("/api/v1/data/backup")), []);
  useEffect(() => {
    let alive = true;
    api<NonNullable<typeof info>>("/api/v1/data/backup")
      .then((data) => alive && setInfo(data))
      .catch(() => undefined);
    const off = onSyncState((state, at) => setSync({ state, at }));
    return () => {
      alive = false;
      off();
    };
  }, []);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      toast(okMsg, "", "up");
      await refresh();
    } catch (err) {
      toast("Failed", err instanceof Error ? err.message : "", "down");
    } finally {
      setBusy(false);
    }
  };

  const total = useMemo(() => info?.backups.reduce((n, b) => n + b.bytes, 0) ?? 0, [info]);

  return (
    <div className="flex flex-col gap-3">
      <section className="panel rounded-md p-3 text-[12px]">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">{cloud ? "Cloud database" : "Local database"}</h2>
        <dl className="grid grid-cols-[130px_minmax(0,1fr)] gap-y-1">
          <dt className="text-[var(--text-muted)]">{cloud ? "Turso (libSQL)" : "SQLite file"}</dt>
          <dd className="num break-all text-[var(--text-dim)]">{info?.database ?? "…"}</dd>
          <dt className="text-[var(--text-muted)]">Workspace sync</dt>
          <dd className="text-[var(--text-dim)]">
            {sync.state === "saved" ? `Saved ${ago(sync.at)}` : sync.state}{" "}
            <button className="ml-2 text-[var(--accent)] hover:underline" onClick={() => flushStateSync()}>
              save now
            </button>
          </dd>
        </dl>
        <p className="mt-2 text-[11px] text-[var(--text-muted)]">
          Watchlists, drawings, indicator settings, templates, alerts, paper account, journal and strategies are saved to the{" "}
          {cloud ? "Turso database" : "SQLite file"}. The browser keeps a cache so the app works offline and syncs when the server is back.
        </p>
      </section>

      {cloud ? (
        <section className="panel rounded-md p-3 text-[12px]" data-testid="cloud-backups">
          <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">Backups</h2>
          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            File backups are not available on Vercel (no persistent disk). Use <b>Export JSON</b> below regularly, and from your PC{" "}
            <code>npm run db:turso -- export</code> for a full copy of the Turso database. Turso also keeps its own point-in-time
            restore window (see VERCEL_DEPLOYMENT_HINGLISH.md).
          </p>
        </section>
      ) : null}
      <section className="panel rounded-md p-3 text-[12px]" hidden={cloud}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">Backups</h2>
          <span className="text-[11px] text-[var(--text-muted)]">
            {info?.backups.length ?? 0} files · {(total / 1024).toFixed(0)} KB in {info?.directory}
          </span>
          <Btn className="ml-auto" variant="primary" disabled={busy} onClick={() => run(() => api("/api/v1/data/backup", { method: "POST" }), "Backup created")}>
            Create backup
          </Btn>
        </div>
        <table className="grid-table">
          <thead>
            <tr>
              <th>File</th>
              <th>Size</th>
              <th>Created</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {info?.backups.map((b) => (
              <tr key={b.file}>
                <td className="num">{b.file}</td>
                <td className="num">{(b.bytes / 1024).toFixed(0)} KB</td>
                <td>{new Date(b.createdAt).toLocaleString()}</td>
                <td className="text-right">
                  <Btn
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`Restore ${b.file}? The current database is backed up first, then replaced. The page reloads.`)) return;
                      void run(async () => {
                        await api("/api/v1/data/restore", { method: "POST", body: JSON.stringify({ file: b.file, confirm: "RESTORE" }) });
                        localStorage.removeItem("devxtrades-v1");
                        window.location.reload();
                      }, "Restored");
                    }}
                  >
                    Restore
                  </Btn>
                </td>
              </tr>
            ))}
            {!info?.backups.length ? (
              <tr>
                <td colSpan={4} className="text-[var(--text-muted)]">
                  No backups yet. Also available from PowerShell: npm run db:backup
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-[var(--warn)]">
          Back up .env.local as well. Without the same APP_ENCRYPTION_KEY, the API keys inside a backup cannot be decrypted (you would
          re-enter them).
        </p>
      </section>

      <section className="panel rounded-md p-3 text-[12px]">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">Export / import personal data</h2>
        <div className="flex flex-wrap items-center gap-2">
          <a className="btn" href="/api/v1/data/export" download>
            <Icon name="download" size={13} /> Export JSON
          </a>
          <label className="btn cursor-pointer">
            Import JSON
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (!window.confirm("Import replaces the current workspace (a safety backup is taken first). Continue?")) return;
                void run(async () => {
                  const text = await file.text();
                  await api("/api/v1/data/import", { method: "POST", body: text });
                  localStorage.removeItem("devxtrades-v1");
                  window.location.reload();
                }, "Imported");
              }}
            />
          </label>
          <span className="text-[11px] text-[var(--text-muted)]">Exports never include API keys.</span>
        </div>
      </section>

      <section className="panel rounded-md border-[color-mix(in_srgb,var(--down)_40%,transparent)] p-3 text-[12px]">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-[var(--down)]">Reset application</h2>
        <p className="mb-2 text-[11px] text-[var(--text-muted)]">
          Deletes the workspace, alerts, alert history and cached candles. A backup is created first. Provider keys are kept unless you
          choose otherwise.
        </p>
        <div className="flex flex-wrap gap-2">
          {[false, true].map((withKeys) => (
            <Btn
              key={String(withKeys)}
              variant="danger"
              disabled={busy}
              onClick={() => {
                const word = window.prompt(
                  `Type RESET to delete all workspace data${withKeys ? " AND saved API keys" : ""}. A backup is taken first.`,
                );
                if (word !== "RESET") return;
                void run(async () => {
                  await api("/api/v1/data/reset", { method: "POST", body: JSON.stringify({ confirm: "RESET", includeCredentials: withKeys }) });
                  localStorage.removeItem("devxtrades-v1");
                  localStorage.removeItem("marketpulse-v1");
                  window.location.assign(new URL("/", window.location.origin).toString());
                }, "Reset complete");
              }}
            >
              {withKeys ? "Reset everything incl. API keys" : "Reset workspace data"}
            </Btn>
          ))}
        </div>
      </section>
    </div>
  );
}
