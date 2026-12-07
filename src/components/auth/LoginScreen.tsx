"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { BrandMark, Wordmark } from "@/components/brand";
import { Icon } from "@/components/icons";
// Store-free on purpose: the sign-in page must not load (and hydrate) the workspace store.
import { applyThemeToDocument, THEME_CACHE_KEY } from "@/lib/theme/applyTheme";
import { isThemePresetId, type ThemeMode } from "@/lib/theme/presets";

interface Props {
  next: string;
  configured: boolean;
  setupIssues: string[];
  serverError: string | null;
  rememberDays: number;
}

function cachedAppearance(): { preset: string; mode: ThemeMode } {
  try {
    const c = JSON.parse(window.localStorage.getItem(THEME_CACHE_KEY) ?? "null") as { preset?: string; mode?: string } | null;
    return { preset: isThemePresetId(c?.preset) ? c!.preset! : "midnight", mode: c?.mode === "light" ? "light" : "dark" };
  } catch {
    return { preset: "midnight", mode: "dark" };
  }
}

/**
 * Single-owner sign-in. Generic error for any wrong username/password, an accessible live region for errors, a
 * loading state, show/hide password, "Remember this device" (on by default). Credentials are POSTed to
 * /api/auth/login; the session lives only in an HttpOnly cookie.
 */
const modeListeners = new Set<() => void>();
function subscribeMode(cb: () => void): () => void {
  modeListeners.add(cb);
  return () => modeListeners.delete(cb);
}
function documentMode(): ThemeMode {
  return document.documentElement.classList.contains("light") ? "light" : "dark";
}

export function LoginScreen({ next, configured, setupIssues, serverError, rememberDays }: Props) {
  const ids = { user: useId(), pass: useId(), remember: useId(), error: useId() };
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(serverError);
  const mode = useSyncExternalStore(subscribeMode, documentMode, () => "dark" as ThemeMode);
  const userRef = useRef<HTMLInputElement>(null);
  const passRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    userRef.current?.focus();
  }, []);

  const toggleMode = () => {
    const current = cachedAppearance();
    const nextMode: ThemeMode = current.mode === "dark" ? "light" : "dark";
    applyThemeToDocument(isThemePresetId(current.preset) ? current.preset : "midnight", nextMode);
    for (const l of modeListeners) l();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) {
      setError("Enter your username and password.");
      (username.trim() ? passRef : userRef).current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, remember, standalone, next }),
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as { redirect?: string; error?: { message?: string } };
      if (!res.ok) {
        setError(body.error?.message ?? `Sign-in failed (HTTP ${res.status}).`);
        setPassword("");
        setBusy(false);
        passRef.current?.focus();
        return;
      }
      // Full navigation: the private layout re-verifies the new session on the server.
      window.location.replace(body.redirect ?? "/");
    } catch {
      setError("DEVXTRADES server is not reachable. Check your connection and try again.");
      setBusy(false);
    }
  };

  return (
    <main className="login-shell login-main relative flex min-h-dvh items-center justify-center overflow-x-hidden px-4 py-10" data-testid="login-screen">
      <button
        type="button"
        className="tool-grid-btn absolute right-3 top-3 h-11 w-11"
        style={{ top: "max(0.75rem, env(safe-area-inset-top))" }}
        onClick={toggleMode}
        aria-label={mode === "dark" ? "Switch to light appearance" : "Switch to dark appearance"}
        title={mode === "dark" ? "Light appearance" : "Dark appearance"}
      >
        <Icon name={mode === "dark" ? "sun" : "moon"} size={18} />
      </button>
      <div className="login-layout w-full max-w-[400px]">
        <div className="login-brand mb-6 flex flex-col items-center gap-3 text-center">
          <BrandMark size={44} />
          <Wordmark className="text-[20px]" />
          <p className="text-[12px] text-[var(--text-muted)]">Private trading workspace · owner access only</p>
        </div>
        <form
          className="login-form rounded-2xl border border-[var(--border-strong)] bg-[var(--panel)] p-5 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.6)] sm:p-6"
          onSubmit={submit}
          noValidate
          aria-describedby={error ? ids.error : undefined}
        >
          <h1 className="text-[17px] font-semibold text-[var(--text)]">Sign in</h1>
          <p className="login-desc mt-1 text-[12px] text-[var(--text-dim)]">Use the username and password configured for this DEVXTRADES server.</p>

          {!configured ? (
            <div className="mt-4 rounded-lg border border-[color-mix(in_srgb,var(--warn)_45%,transparent)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] p-3 text-[12px] leading-relaxed text-[var(--text)]" role="status" data-testid="auth-not-configured">
              <strong className="block text-[var(--warn)]">Sign-in is not set up yet</strong>
              {setupIssues.map((m) => (
                <span key={m} className="mt-1 block text-[var(--text-dim)]">
                  {m}
                </span>
              ))}
              <span className="mt-1 block text-[var(--text-dim)]">
                Locally: write <code className="num">AUTH_USERNAME</code> and <code className="num">AUTH_PASSWORD</code> in .env.local and restart (<code className="num">npm run dev</code> fills an empty <code className="num">AUTH_SESSION_SECRET</code>). On Vercel: add the AUTH_ variables and redeploy.
              </span>
            </div>
          ) : null}

          <div className="login-fields mt-5 space-y-4">
            <div>
              <label htmlFor={ids.user} className="mb-1.5 block text-[12px] font-medium text-[var(--text-dim)]">
                Username
              </label>
              <input
                ref={userRef}
                id={ids.user}
                name="username"
                className="input login-input"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                enterKeyHint="next"
                maxLength={200}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                aria-invalid={Boolean(error) || undefined}
                disabled={busy || !configured}
                required
              />
            </div>
            <div>
              <label htmlFor={ids.pass} className="mb-1.5 block text-[12px] font-medium text-[var(--text-dim)]">
                Password
              </label>
              <div className="relative">
                <input
                  ref={passRef}
                  id={ids.pass}
                  name="password"
                  type={show ? "text" : "password"}
                  className="input login-input pr-12"
                  autoComplete="current-password"
                  enterKeyHint="go"
                  maxLength={1024}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(error) || undefined}
                  disabled={busy || !configured}
                  required
                />
                <button
                  type="button"
                  className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text)]"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? "Hide password" : "Show password"}
                  aria-pressed={show}
                  aria-controls={ids.pass}
                  disabled={busy || !configured}
                  data-testid="toggle-password"
                >
                  <Icon name={show ? "eyeOff" : "eye"} size={18} />
                </button>
              </div>
            </div>
            <label htmlFor={ids.remember} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg py-1">
              <input
                id={ids.remember}
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent-strong)]"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                disabled={busy || !configured}
              />
              <span className="text-[12px] leading-snug">
                <span className="block font-medium text-[var(--text)]">Remember this device</span>
                <span className="block text-[var(--text-muted)]">
                  {remember
                    ? `Stay signed in on this browser for ${rememberDays} days. Clearing cookies or a private window will ask again.`
                    : "Sign out when this browser is closed."}
                </span>
              </span>
            </label>
          </div>

          <div id={ids.error} role="alert" aria-live="assertive" className="min-h-[1.25rem]">
            {error ? (
              <p className="mt-3 rounded-md border border-[color-mix(in_srgb,var(--down)_45%,transparent)] bg-[color-mix(in_srgb,var(--down)_10%,transparent)] px-3 py-2 text-[12px] text-[var(--text)]" data-testid="login-error">
                {error}
              </p>
            ) : null}
          </div>

          <button type="submit" className="btn btn-primary mt-3 h-11 w-full text-[13px]" disabled={busy || !configured} data-testid="login-submit" aria-busy={busy}>
            {busy ? (
              <>
                <span className="login-spinner" aria-hidden="true" /> Signing in…
              </>
            ) : (
              "Sign in"
            )}
          </button>
        </form>
        <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-[11px] text-[var(--text-muted)]">
          <Icon name="shield" size={13} /> Secure session · HttpOnly cookie · no public sign-up
        </p>
      </div>
    </main>
  );
}
