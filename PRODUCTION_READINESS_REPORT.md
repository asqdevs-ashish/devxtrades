# Production readiness report

Date: **2026-12-07** · branch `master` · Next.js 16.4.6 · Node 24.22 · Windows 11.

## Verdict

| Target | Status |
|---|---|
| **Local production build** (`npm run build && npm start`, SQLite) | **Ready**: typecheck, lint, unit tests, production build and the full Playwright suite pass (numbers below). Sign-in is configured directly in `.env.local` (`AUTH_USERNAME`, `AUTH_PASSWORD`, `AUTH_SESSION_SECRET`). Your file has username + password (both OK in `env:check`) but `AUTH_SESSION_SECRET` is shorter than 32 characters, so the app shows the setup notice until you empty it and restart. |
| **Vercel + Turso** | **Code-ready, NOT deployed, NOT verified.** Everything that can be checked without your accounts was checked locally (below). Nobody has deployed this to Vercel or connected a real Turso database. Treat it as ready only after the checklist in [`VERCEL_DEPLOYMENT_HINGLISH.md`](./VERCEL_DEPLOYMENT_HINGLISH.md) §9 passes on the real deployment. A passing `npm run build` alone does not prove that. |

## What was verified, and how

| Area | Evidence | Result |
|---|---|---|
| Typecheck / lint | `npx tsc --noEmit`, `npx eslint .` | 0 errors, 0 warnings |
| Unit tests | `npx vitest run` | see [`TESTING_REPORT.md`](./TESTING_REPORT.md) §1 |
| Production build | `npx next build` | compiled; proxy (middleware) present |
| E2E, production build | `npx playwright test` (desktop 1440×900 + Pixel 7), isolated `data/e2e/` DB, test-only owner | see `TESTING_REPORT.md` §1 and §3.10 |
| Sign-in | `e2e/auth.spec.ts` (15 tests) + `src/server/auth/auth.test.ts` (27 tests) | every private API 401 without a session; public paths only login / health / cron (own secret) / static / PWA; generic error; cookie flags incl. `__Host-` + Secure behind HTTPS; safe `next`; open-redirect refused; remember device survives a **server restart**; another browser must sign in; non-remembered session; sign-out clears private caches; devices list + revoke + sign out all; expiry; CSRF; `AUTH_SESSION_VERSION`; lockout persisted across a restart |
| Direct `AUTH_PASSWORD` (2026-12-08) | `auth.test.ts` (constant-time compare, modes, redaction, real `@next/env` loading of an edited `.env.local`), `e2e/auth.spec.ts` (edit password + restart; optional hash mode; both set refused), `setup-env` / `env:check` on scratch env files | old password refused and every device signed out after a change; password / secret never in pages, API responses, logs or DB rows; empty `AUTH_SESSION_SECRET` filled in place (other lines byte-identical, CRLF kept, a set secret never changed); `env:check` never prints values |
| `npm run auth:setup` (now optional) | piped runs on a scratch env file | refuses while `AUTH_PASSWORD` is set (file unchanged); otherwise password and hash never printed; other lines byte-identical; existing secret kept |
| Database modes | `src/server/dbMode.test.ts`; server with `VERCEL=1` and no Turso; server in Turso mode against a local libSQL file | SQLite default; Turso by URL; `VERCEL=1` refuses (even with `DATABASE_MODE=sqlite`) with `503 DB_NOT_CONFIGURED` and **creates no file**; libSQL store refuses an unmigrated schema, batches are atomic, token never in errors; Turso mode: sign-in, workspace load/save, candles, journal row in libSQL, file backup refused (409) |
| `npm run db:turso` | verify / migrate / push / export / import against a local libSQL file | local DB opened read-only; `--replace` exports first; destructive migrations refused |
| Themes | `src/lib/theme/presets.test.ts` (WCAG contrast for every palette) + `e2e/themes.spec.ts` | all 24 theme × mode combinations on the workspace: CSS variables, canvas pixels, candle contrast, menus / dialogs readable (≥ 7:1 text), zoom + EMA + drawings unchanged after switching, persisted in the DB, first paint without flash, new browser profile gets the saved theme |
| Responsive | `e2e/responsive.spec.ts` at 1920×1080, 1600×900, 1366×768, 1280×720, 1024×768, 768×1024, 430×932, 390×844, 360×800 and 844×390 landscape | no horizontal scroll on sign-in, workspace, settings, markets, alerts, status; top bar fits; chart ≥ 35 % of the height everywhere; phone sheets (watchlist, drawing tools, indicators, menu with theme + sign-out); landscape bottom panel as overlay |
| Existing features | the earlier suites (chart interactions, EMA + refresh-to-live, workspace persistence, PWA + paper trading, settings + layout, provider errors, Twelve Data credits, BiQuote, env config) run signed in through the new fixtures | see `TESTING_REPORT.md` |
| WebSocket reconnect | `src/lib/client/binanceStream.test.ts` (fake socket) | exponential backoff + jitter (max ~30 s; a socket that opens and drops at once keeps backing off), no duplicate socket after rotation / restart, reconnect now on network back / tab visible; gap refetch after reconnect is wired, at most once per 10 s per chart (not observed against a real outage). BiQuote hub: SignalR automatic reconnect with backoff + jitter, subscriptions renewed, gap refetched (existing tests) |
| Service worker | `e2e/auth.spec.ts` | after sign-out only public files remain cached; private pages and redirects are never cached (`dx-v3`) |
| Cron | `auth.test.ts`, local server | no `CRON_SECRET` → 503; wrong → 401; right → runs one locked cycle |
| Secrets | `envSpec.test.ts`, `env:check`, code review | no secret in `NEXT_PUBLIC_*`; provider keys and Turso token server-side only; no tokens in localStorage / sessionStorage; password only as scrypt hash |

## Screenshots (`test-results/production-readiness/`)

| # | File |
|---|---|
| 1 | `01-login-dark.png` (+ `01b-login-phone-dark.png`) |
| 2 | `02-login-light.png` |
| 3 | `03-signed-in-workspace.png` |
| 4 | `04-remembered-browser-reopened.png` (after a server restart) |
| 5 | `05-other-browser-needs-sign-in.png` |
| 6 | `06a-theme-previews-dark.png`, `06b-theme-previews-light.png` (all 12 previews) |
| 7 | `07a-workspace-graphite-dark.png`, `07b-workspace-nord-light.png`, `07c-workspace-solarized-dark.png`, `07d-workspace-emerald-light.png`; all 24 combinations in `themes/` |
| 8 | `08-mobile-portrait.png` (390×844) |
| 9 | `09-mobile-landscape.png` (844×390); overlay: `responsive/844x390-landscape-bottom-panel-overlay.png` |
| 10 | `10-desktop-workspace.png` (1920×1080); every viewport in `responsive/` |

`test-results/` is git-ignored: the screenshots stay on this PC.

## Vercel compatibility review

| Item | Status |
|---|---|
| No filesystem persistence on Vercel | SQLite refused on Vercel; Turso for all data; file backups disabled in Turso mode; `npm run setup` skipped on Vercel builds |
| No hard-coded localhost in production logic | checked (`APP_URL` default only for `providers:check`; push subject default documented to change) |
| WebSockets | browser-side (Binance, BiQuote) — not through Vercel Functions; reconnect with backoff, jitter and resync |
| Background work | no long-running loop on Vercel; browser-open alerts + `/api/cron/alerts` (CRON_SECRET, DB lock, idempotent firing) |
| Cron frequency | Hobby: once a day only → not configured in `vercel.json`; free external scheduler documented; **Pro not required** |
| Function region | `vercel.json` → `bom1` (Mumbai), close to Turso Mumbai; avoids Binance refusing US addresses (commonly reported HTTP 451; not verified on Vercel) |
| Background writes | `after(flushBackgroundWrites)` keeps the Function alive until throttled writes reach Turso |
| Migrations | never automatic on Turso; app answers `DB_SCHEMA_OUTDATED` until `npm run db:turso -- migrate` |
| Native packages | `@libsql/client` Linux binaries are in `package-lock.json`; Node 24.x recommended in Vercel settings |

## Not verified / open risks

1. **No real Vercel deployment and no real Turso cloud database** were used. Network latency to Turso, Vercel's
   runtime, cold starts, environment variable handling and the region setting are untested.
2. Binance from Vercel's region: expected to work from `bom1`, not observed.
3. Alerts with the browser closed on Vercel need a scheduler you set up (none is configured).
4. A physical phone was not used (Playwright device emulation only); two-finger pinch checked by hand earlier.
5. OANDA / Alpha Vantage with real keys: still not tested (no keys supplied); Twelve Data was tested earlier.

## What you need to do

1. In `.env.local` empty `AUTH_SESSION_SECRET` (leave `AUTH_SESSION_SECRET=`), then restart your dev server
   (`Ctrl+C`, `npm run dev` — it generates the secret). Username and password are already there.
2. Review and commit when you are happy (nothing was committed or pushed in this round).
3. For the cloud: follow [`VERCEL_DEPLOYMENT_HINGLISH.md`](./VERCEL_DEPLOYMENT_HINGLISH.md) and run its §9 checklist.
