# Implementation checklist

Status: **VERIFIED** = covered by an automated test or a live request on 2026-12-01 · **DONE** = implemented and
manually exercised · **PARTIAL** · **NOT DONE** · **BLOCKED** (external: key/plan/region).

## Infrastructure & branding

| Item | Status | Evidence |
|---|---|---|
| DEVXTRADES rebrand (title, wordmark, icon, favicon, manifest, PWA icons, SW, loading/offline screens, docs) | VERIFIED | E2E manifest/title test; icons regenerated (`scripts/build-icons.mjs`) |
| Docker / Compose / Caddy / Redis / Postgres removed | DONE | files deleted; `.env.example` cleaned |
| SQLite `data/devxtrades.db` via `node:sqlite`, migrations | VERIFIED | `server.test.ts`, `npm run db:migrate` |
| AES-256-GCM credential encryption, key in `.env.local` | VERIFIED | `server.test.ts` (round-trip, tamper, wrong key) |
| `npm install && npm run dev` only | VERIFIED | `predev` setup script creates env + data dir |
| `db:migrate`, `db:backup`, `vapid`, `typecheck`, `lint`, `test`, `test:e2e`, `build`, `start` | VERIFIED | all run in this session |
| PowerShell helper `devxtrades.ps1` | DONE | |
| Sectioned `.env.example` (A app · B crypto · C forex · D commodities · E calendar/news unavailable · F push/worker), no secrets | DONE | `.env.example`, `src/lib/config/envSpec.ts` (single source of truth) |
| `npm run setup` creates `.env.local` from the template, never overwrites a file or replaces a key | VERIFIED | fresh / existing / empty-key runs in a scratch folder |
| `.env.local` beats encrypted Settings per field; `X_ENABLED`, `OANDA_ENV` overrides; Settings copy = fallback | VERIFIED | `server.test.ts` precedence suite; `e2e/env-config.spec.ts` (separate server with env keys) |
| Startup validation of `APP_ENCRYPTION_KEY` (format + decrypts saved keys), provider sources logged without values | VERIFIED | `server.test.ts`; E2E asserts the startup log names sources and contains no key |
| `npm run env:check` (never prints secrets, exit 1 only on real problems) | VERIFIED | real `.env.local` (OK) + broken scratch env (10 problems found) + changed-key DB |
| `npm run providers:check` (CONNECTED / NOT CONFIGURED / AUTHENTICATION FAILED / RATE LIMITED / DATA UNAVAILABLE / PROVIDER DISCONNECTED) | VERIFIED | `e2e/env-config.spec.ts` runs it against a live test server |
| Settings shows the configuration source (.env.local / encrypted settings / public / not configured), Remove saved key with confirmation | VERIFIED | `e2e/env-config.spec.ts`, `settings-and-layout.spec.ts` |

## Data providers

| Item | Status | Evidence |
|---|---|---|
| Binance spot REST + WS (klines incl. 1s, book ticker, depth) | VERIFIED | live API + WS probes, E2E |
| Binance USDⓈ-M (split `/market` + `/public` WS routes, funding, OI, bid/ask) | VERIFIED | live probes; fix for Binance route change |
| Binance COIN-M (new) | VERIFIED | live REST + WS |
| Coinbase, Kraken REST | VERIFIED | live candles/quotes, aggregated 4h/6h |
| Frankfurter ECB (new, keyless FX daily) | VERIFIED | live candles/quotes (incl. USD/INR) |
| Alpha Vantage (new: FX EOD, gold/silver, EIA energy, monthly agri) | PARTIAL → BLOCKED | parsers unit-tested; live test needs your free key |
| OANDA practice (token + account ID + environment, test lists metals/commodities) | BLOCKED | needs account; 401 path verified |
| Twelve Data Basic (budget 8/min + 800/day, plan-aware errors) | VERIFIED | real saved key, isolated server (TESTING_REPORT §3.7); rejected-key path verified live |
| Twelve Data credit optimisation: in-flight sharing, candle cache (memory + SQLite, < 1 bar), 50 s quote cache, 1-min metered polling, StrictMode-safe client requests, no retries, 429 cooldown, api-credits headers, 2-credit headroom for charts, no commodities on Basic, usage in Data & health / Settings / Status | VERIFIED | 20 unit tests, 4 E2E with a Basic-plan simulator (before/after counts), real-key run (TESTING_REPORT §3.7) |
| Provider resolver: preferred source, fallback banner, alternatives, supported timeframes | VERIFIED | E2E (ECB timeframe gating), API |
| Status labels LIVE/DELAYED/HISTORICAL/STALE/DEMO/NOT CONFIGURED/RATE LIMITED/DISCONNECTED | DONE | status mapping + badges |
| Free-tier budgets persisted in SQLite | VERIFIED | `server.test.ts` |
| Settings → Data Providers (cards, masked inputs, test unsaved values, save, remove, freshness, usage) | VERIFIED | E2E settings spec |
| Credentials never returned to browser | VERIFIED | unit + E2E |
| Cross-site write protection | VERIFIED | E2E + live curl |

## Chart, indicators, drawings

| Item | Status | Evidence |
|---|---|---|
| Existing canvas engine preserved; all chart types | DONE | |
| Timeframe correctness (no fake 45m/3h/5s; exact aggregation; Monday weekly buckets) | VERIFIED | `market.test.ts`, live API |
| Live aggregation for non-native timeframes | VERIFIED | `market.test.ts` |
| Timeframes disabled when unsupported by source | VERIFIED | E2E |
| 1/2/4 layouts, sync crosshair/interval, fullscreen, PNG, CSV export | DONE | |
| Bar replay (no look-ahead) | DONE | browser check |
| EMA 9/20/50/100/200 defaults, custom length, templates | VERIFIED | reference tests, E2E add EMA |
| Global EMA profile: one EMA set synced to every chart / timeframe / layout, no duplicates, SQLite + migration | VERIFIED | unit `emaProfile`, `emaStore`; E2E `ema-and-refresh` (4 charts, restart) |
| Refresh chart → latest data + newest candle + auto-follow; Go to real-time; honest DISCONNECTED | VERIFIED | E2E `ema-and-refresh` (incl. feed down) + manual browser check |
| RSI / ADX / HV seeding bug fixed (Wilder) | VERIFIED | StockCharts RSI values to 0.01 |
| 41 indicators | DONE (EMA/RSI/MACD/ATR/BB/ADX/ST/VWAP unit-tested) | |
| Volume profile: standard value area, POC/VAH/VAL, HVN/LVN | VERIFIED | `valueArea` tests |
| 47 drawing tools (lines, shapes, channels, pitchfork, 7 fib, 3 gann, 4 patterns, annotations, measure, long/short) | VERIFIED (sample) | E2E: H-line, rectangle, trendline, fib, Gann fan, pitchfork, long position |
| Fib fan + trend-based extension geometry fixed | DONE | |
| Magnet, lock/hide, object tree, inspector, duplicate | DONE | |
| Undo/redo (per action) | VERIFIED | E2E |
| Drawings persist in SQLite across browser wipe | VERIFIED | E2E |
| Mobile drawing sheet / layout | VERIFIED | E2E mobile + screenshots |

## Workflow modules

| Item | Status | Evidence |
|---|---|---|
| Watchlists, screener (EMA conditions) | VERIFIED | E2E screener |
| Server-side alert worker (30 s, crossover fix, cooldown, expiry, edge trigger, history) | VERIFIED | unit + E2E worker cycle |
| Web Push (VAPID script, subscribe, test) | DONE | needs `npm run vapid` |
| Paper trading persisted | VERIFIED | E2E |
| Strategy tester + CSV export + saved reports | DONE | 6 backtest unit tests (existing) |
| Journal, status page | DONE | |
| Economic calendar / news | UNAVAILABLE | no free API (Twelve Data calendar 404, Alpha Vantage news premium); reported honestly, no events invented |
| Backup / restore / export / import / reset | VERIFIED | `server.test.ts` + E2E backup |
| PWA install primitives, offline shell, update prompt | VERIFIED | E2E (production build) |

## Owner sign-in, themes, responsive, deployment (2026-12-07)

| Item | Status | Evidence |
|---|---|---|
| Direct `.env.local` sign-in (2026-12-08): `AUTH_USERNAME` + `AUTH_PASSWORD` (≥ 10 chars) + `AUTH_SESSION_SECRET` (≥ 32) + 4 tunables; no command required; server-only, constant-time compare (HMAC-SHA256 + `timingSafeEqual`), never in responses / logs / DB / browser | VERIFIED | `src/server/auth/auth.test.ts` (compare, modes, redaction, `@next/env` reload after editing `.env.local`), `e2e/auth.spec.ts` (correct / wrong / remembered / logout / expiry / 401 / password edit + restart) |
| Empty `AUTH_SESSION_SECRET` generated by `npm run dev` / `npm start` (setup-env; skipped on Vercel), set secret never changed | VERIFIED | scratch env files: in-place fill, CRLF kept, other lines identical, second run no change |
| `env:check` owner section: presence, length, `#` / `$` pitfalls, example passwords, both-modes FAIL, no values printed | VERIFIED | scratch env files + the real `.env.local` (username / password OK, secret too short → FAIL) |
| `npm run auth:setup` now **optional** (writes `AUTH_PASSWORD_HASH`); refuses while `AUTH_PASSWORD` is set; both set → setup notice | VERIFIED | piped-stdin runs on scratch env files; `e2e/auth.spec.ts` hash-mode test |
| Sign-in page: show/hide password, Remember this device (default on), one generic error, safe `next` redirect, dark + light, phone + landscape | VERIFIED | `e2e/auth.spec.ts`, `e2e/responsive.spec.ts`, screenshots 01–05 |
| Cookies HttpOnly, SameSite=Lax, Path=/, no Domain; `__Host-` + Secure on HTTPS; nothing in localStorage/sessionStorage | VERIFIED | `auth.test.ts` (Set-Cookie), `e2e/auth.spec.ts` (x-forwarded-proto https, storage scan) |
| DB sessions (hash of id only), remember 30 d across restarts, revoke one / all, expiry, AUTH_SESSION_VERSION, password change signs out | VERIFIED | `auth.test.ts`, `e2e/auth.spec.ts` (server restart, second browser, DB-edited expiry) |
| Lockout in the database (per address HMAC + global), survives restart | VERIFIED | `auth.test.ts`, `e2e/auth.spec.ts` |
| CSRF double submit on every mutating route + same-origin check | VERIFIED | `e2e/auth.spec.ts` (missing / wrong token → 403) |
| Every private API → 401 without a session; only login, health, cron (own secret), static + PWA files public | VERIFIED | `e2e/auth.spec.ts` (full route list) |
| Settings → Security: owner, devices (this browser marked), sign out this / one / all | VERIFIED | `e2e/auth.spec.ts`, screenshot |
| Sign-out clears the private browser cache (workspace cache, SW caches) and keeps unsaved changes safe | VERIFIED | `e2e/auth.spec.ts` |
| Database abstraction: SQLite (`node:sqlite`) + Turso (`@libsql/client`), explicit `DATABASE_MODE`, Vercel without Turso refused (no temp file) | VERIFIED | `src/server/dbMode.test.ts`, server run with `VERCEL=1` (503 DB_NOT_CONFIGURED, no file), Turso mode run against a `file:` libSQL DB |
| `npm run db:turso` verify / migrate / push / export / import (local DB read-only, `--replace` exports first, destructive migrations refused) | VERIFIED | runs against a local libSQL file; NOT run against a real Turso cloud DB |
| 12 themes × dark/light + System, no reload, previews + Apply/Cancel, top-bar quick menu, chart engine adapter, EMA/drawing colours + zoom kept, stored in DB | VERIFIED | `src/lib/theme/presets.test.ts` (WCAG contrast), `e2e/themes.spec.ts` (24 combinations), screenshots 06–07 |
| Responsive at 1920×1080 … 360×800 + 844×390 landscape: no horizontal scroll, header fits, phone sheets, landscape bottom-panel overlay | VERIFIED | `e2e/responsive.spec.ts` (10 viewports), screenshots 08–10 |
| Service worker never caches private pages / redirects; private caches dropped on sign-out | VERIFIED | `e2e/auth.spec.ts` |
| Binance WebSocket: backoff + jitter (reset only after data or 10 s open), stale-socket restart, reconnect on network back / tab visible, gap refetch after reconnect (max 1 per 10 s per chart), no duplicate socket on rotation | VERIFIED | `src/lib/client/binanceStream.test.ts` (fake socket); gap refetch not observed against a real outage |
| Cron endpoint `/api/cron/alerts` (Bearer CRON_SECRET, DB lock) | VERIFIED | `auth.test.ts`, local server (no secret → 503, wrong → 401) |
| `vercel.json` (Functions region `bom1`), `.env.example` + `envSpec.ts` with AUTH_*, DATABASE_MODE, TURSO_*, CRON_SECRET | DONE | not deployed |
| Real Vercel deployment + real Turso database | NOT DONE | needs your accounts; checklist in `VERCEL_DEPLOYMENT_HINGLISH.md` §9 |

## Not done (see KNOWN_LIMITATIONS.md)

Chart comparison overlay · candlestick pattern detection · multi-timeframe EMA in one chart · drawing-based alerts
· news feed · timezone picker UI · forex pip-aware backtest P&L · paper leverage/margin · commodity futures data.
