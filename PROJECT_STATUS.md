# Project status

Last updated: **2026-12-07** · Next.js 16.4.6 · React 19.2 · Node 24.22 · branch history in local git (`git log`).

## Phase summary

| Phase | Scope | Status |
|---|---|---|
| 0 | Audit of the MarketPulse codebase, baseline (tsc + 37 unit tests green), git baseline snapshot | COMPLETED |
| 1 | Free API research (official pages + live probes) → `FREE_API_RESEARCH.md` | COMPLETED |
| 2 | SQLite + migrations, AES-256-GCM credential store, free-tier budgets, candle cache | VERIFIED |
| 3 | Providers: Binance spot/USDⓈ-M/COIN-M, Coinbase, Kraken, Frankfurter (live); OANDA, Twelve Data, Alpha Vantage (key-gated) | VERIFIED / BLOCKED on keys |
| 4 | Settings → Data Providers, Notifications, Data & backup | VERIFIED |
| 5 | Workspace persistence in SQLite (offline cache, legacy MarketPulse migration) | VERIFIED |
| 6 | Charts: timeframe correctness, live aggregation, source selector, status banners, replay, CSV | VERIFIED |
| 7 | Indicators: Wilder fixes, references, templates, value area | VERIFIED |
| 8 | Drawings: 47 tools, magnet, object tree, undo/redo | VERIFIED |
| 9 | Server-side alert worker + Web Push | VERIFIED (push needs VAPID keys) |
| 10 | Rebrand DEVXTRADES, Docker removal, docs | COMPLETED |
| 11 | Tests: 93 unit, 27 E2E (production build) | VERIFIED |
| 12 | Final polish: drawing auto-exit, axis-aware wheel/drag, context menu, Refresh vs Reload, resizable workspace, themes (incl. System), persistence, real-interaction E2E (93 unit, 41 E2E passed) — see `FINAL_POLISH_REPORT.md` | VERIFIED |
| 13 | Global EMA profile (one EMA set synced to every chart, SQLite slice `emaProfile`, deterministic migration of per-chart EMAs, EMA templates), Refresh chart → live (latest data, newest candle, same zoom, auto-follow), labelled Go to real-time, honest DISCONNECTED state (111 unit, 48 E2E passed, real stop/start checked in the browser) — see `GLOBAL_EMA_REPORT.md`, `REFRESH_TO_LIVE_REPORT.md` | VERIFIED |
| 14 | Environment & API configuration: `.env.local` ↔ encrypted Settings precedence (per field, flags, `OANDA_ENV`), source shown in Settings, startup key validation, `npm run env:check`, `npm run providers:check`, sectioned `.env.example`, honest calendar/news, auth-failure status, provider facts re-verified 2026-12-06 — see `ENVIRONMENT_SETUP.md`, `ENV_SETUP_HINGLISH.md` | VERIFIED (keyed providers: NOT TESTED with real keys — none supplied) |
| 15 | Single-owner sign-in (env + scrypt, DB sessions, remember device, CSRF, lockout, Settings → Security), SQLite + Turso store, 12 themes × dark/light + System, responsive QA at 10 viewports, Vercel compatibility (no disk persistence, cron secret, SW, region) — see `AUTH_SETUP_HINGLISH.md`, `THEME_GUIDE.md`, `VERCEL_DEPLOYMENT_HINGLISH.md`, `PRODUCTION_READINESS_REPORT.md` | VERIFIED locally · Vercel/Turso cloud NOT DEPLOYED |

## Bugs found and fixed in the existing code

1. Binance spot listed `45m` / `3h` as native — Binance rejects them (`-1120`); charts on those timeframes failed.
2. 5s/15s/30s charts fetched **1-minute** bars and showed them as seconds bars (all crypto adapters); Kraken 6h was
   built from 4h bars that cross 6h boundaries; Twelve Data / OANDA silently fell back to 1h for unsupported
   timeframes.
3. Weekly aggregation buckets started on Thursday (epoch-aligned) instead of Monday.
4. Binance USD-M futures bid/ask were `NaN` (24h ticker has no bid/ask fields).
5. USD-M futures price precision was hard-coded to 3 decimals for every contract.
6. **Binance changed its USD-M WebSocket routing**: klines no longer stream on `fstream…/stream` → live futures
   candles froze. Now `/market/stream` (klines) + `/public/stream` (book ticker).
7. Alerts: `crosses above/below` behaved like `>`/`<` (fired on every check while above).
8. **RSI** and **ADX** seeded Wilder's average with a dummy zero for bar 0 (RSI differed from the published
   StockCharts values by ~0.3 points); ADX smoothing included zero DX values; historical volatility included a fake
   0 % return.
9. Fib "fan" drew horizontal retracement lines; "extension" ignored point C.
10. Volume-profile value area was built from the largest buckets anywhere instead of expanding from the POC;
    profiles were drawn for zero-volume series.
11. Several catalogue commodities pointed at OANDA symbols that are not in OANDA's commonly listed CFD set
    (heating oil, coffee, cocoa, cotton — could not be confirmed without an account); they now show
    "DATA NOT AVAILABLE" or use a verified free reference series instead.
12. Service worker cached JS cache-first, pinning stale code after updates.

## Final polish (2026-12-04): bugs found and fixed

13. Every drawing tool stayed active after it was completed (e.g. Fibonacci kept drawing on the next click). Tools
    now return to the cursor (setting: **Settings → Chart & theme → Drawing behaviour**, or the chart's ⚙ dialog).
14. Wheel over the right price axis was ignored (the handler returned early for x > plot width). Wheel on the
    axis now zooms prices around the pointer price; wheel on the chart zooms time around the pointer.
15. Dragging the chart, a drawing or a pinch moved in the wrong direction in some paths; a left-pointing ray
    collapsed to a point; hit-testing did not match what was drawn for long rays / extended lines / channels.
16. Locked drawings could not be selected (so they could never be unlocked from the chart).
17. One drag of an object produced one undo step **per mouse-move frame**; now one step per gesture.
18. Switching symbol briefly drew the previous symbol's candles with the new symbol's labels.
19. Zoom / scroll / price scale were reset on every reload and every symbol switch; they are now stored per chart.
20. Closing the tab within the 800 ms sync debounce lost the last change; a pending flag now replays it from the
    local copy on the next start.
21. The bottom-panel splitter saved every intermediate height; the right panel had a fixed width.
22. Theme had no "System" option and the toggle could flash the wrong theme before hydration.
23. The server state whitelist did not include the new `workspace` / `chartViews` slices (found by the new
    persistence test) — they are now stored in SQLite too.
24. A right-click within 700 ms of the previous menu was ignored (a touch-only dedupe applied to the mouse).
25. Mobile: releasing a long-press clicked the menu item that opened under the finger ("Refresh chart").
26. Auto-follow stayed paused after a drawing was finished (a "Go to real-time" button appeared for no reason).
27. An empty chart drew two overlapping "no candles" messages (canvas + panel).
28. Playwright emptied `test-results/` on every run, deleting `test-results/final-polish/`; its output now goes to
    `test-results/playwright/`.

## Global EMA + refresh-to-live (2026-12-06): bugs found and fixed

29. EMAs were stored per chart (`indicators[chart]`, plus an unused `customEmas` slice): an EMA added on one chart
    never reached the others. Now one global `emaProfile` (SQLite slice, migration 2 `global_ema_profile`).
30. Every chart panel subscribed to the whole `indicators` map, so any indicator change on one chart re-rendered all
    charts; panels now subscribe to their own list + the EMA profile only.
31. A failed Refresh chart kept the green **LIVE** badge (chart and top bar) while nothing was updating; it now shows
    **DISCONNECTED** until fresh data actually arrives, and the live stream reconnects.
32. Refresh chart left the view where it was in history; it now fetches, jumps to the newest candle at the same zoom
    and resumes auto-follow (requirement change; the old E2E assertion was updated, see TESTING_REPORT §3.3).
33. 4-chart layout: a bottom-row chart with a provider banner overflowed onto the bottom panel tabs.
34. The "Refresh failed" toast used the success (check) icon.
35. Indicator / EMA / chart templates and watchlists saved in the same millisecond got the **same id**, so applying
    one template could apply the other (found by a new unit test).
36. Test infrastructure: the PWA service worker forwards `/api` requests itself, so Playwright `page.route` could
    not simulate an outage; outage tests now block the service worker.

## Environment & API configuration (2026-12-06): bugs found and fixed

37. Keys in `.env.local` were only a fallback "when nothing is saved in Settings", and a Settings row created by the
    first Test made the app ignore them. Now `.env.local` wins per field, Settings is the fallback, and the source is
    shown on every card.
38. The economic calendar called Twelve Data `/economic_calendar`, which now returns **404** (and was budgeted as a
    credit each time). The module now reports **unavailable** and makes no request.
39. Settings claimed "live WebSocket" for Coinbase/Kraken (they are polled REST here) and a free Alpha Vantage news
    feed (`NEWS_SENTIMENT` is premium). Corrected.
40. A Twelve Data Test spends 2 credits, but only 1 was counted against the local 8/min budget.
41. HTTP 401/403 were reported as a generic upstream error and retried. Now **AUTHENTICATION FAILED**, not retried.
42. `npm run setup`: an empty `APP_ENCRYPTION_KEY=` line counted as "key present" (the regex crossed the newline into
    the next line), so no key was generated.
43. `npm run vapid`: same regex bug — with an empty `WEB_PUSH_PUBLIC_KEY=` line (as in the new template) it said
    "keys already exist" and generated nothing.
44. Alpha Vantage's per-second and 25/day limit messages mention the premium plans, so they were classified as
    "not available on the free plan" instead of **RATE LIMITED**.
45. Alpha Vantage's daily-limit message contains "We have detected your API key as <KEY>", which flowed into the
    test result (API response, UI, SQLite). Redacted at the source, and every Test message is now scrubbed of the
    provider's keys.
46. The Alpha Vantage Test said "Key valid" — but its free endpoints return data for any key (live-tested). It now
    says the key cannot be verified.
47. OANDA with a wrong account ID produced "Upstream 400 … data unavailable". The Test now checks the token
    (`/v3/accounts`) first and names the wrong part (token / environment vs. `OANDA_ACCOUNT_ID`).

## Twelve Data credit optimisation (2026-12-07): bugs found and fixed

48. One chart on a Twelve Data symbol cost ~8 credits/min on its own: a quote poll every 10 s and a candle refresh
    every 30 s, each a new upstream request (only a 3–4 s route cache in front).
49. Identical requests arriving together (two panels on one symbol, React StrictMode's double effects, the Data &
    health provenance probe) each went upstream: 18 such requests cost 8 credits. Now one shared request.
50. Requests for the same data with different shapes (limit 500 / 400 / 5, quote batches in another order) had
    different cache keys → separate credits. Candles are now cached per symbol + native interval.
51. Scrolling back on a Twelve Data chart re-downloaded the latest window (`endTime` was ignored) — a credit for
    nothing. Older pages now use `end_date` and are fetched once.
52. No reaction to a provider 429: every following request still went out (5 × 429 in the simulator). Now a cooldown
    until the reset (next minute; 00:00 UTC for the daily limit), no retries.
53. `api-credits-used` / `api-credits-left` were ignored, so another app on the same key was invisible. They are
    recorded, shown, and "0 left" stops requests until the next minute.
54. Gold/silver resolved to Twelve Data Basic when OANDA/Alpha Vantage were not configured → "available starting
    with Grow" at a credit per poll. Basic is no longer selected for commodities (nor listed as a commodities
    provider); a paid plan is used only after Test connection recorded it.
55. Every Twelve Data quote showed **STALE**: `/quote`'s `timestamp` is the open of today's daily bar; the price's
    own time is `last_quote_at`.
56. Watchlist and background work could use the last credits of a minute, so opening a chart failed with RATE
    LIMITED. 2 credits per minute are now kept for chart loads.

## Provider plan crash (2026-12-07): bugs found and fixed

57. **`GET /api/v1/market/quote` → HTTP 500** after the Twelve Data key was saved: `TypeError: Cannot read
    properties of undefined (reading 'plan')` in `twelveDataPlan()`. The provider-config memo lives on `globalThis`
    (shared by every route bundle, survives `next dev` hot reloads); a config object built by the code from before
    `options` existed was still in it and was returned to the new code. Memo entries now carry a shape version and
    anything else is rebuilt; `options` is always an object (NULL / invalid JSON / arrays → `{}`).
58. The background alert worker's timer (started once at boot) kept running boot-time code after hot reloads — the
    code that kept writing those old-shape objects. The timer now runs the cycle installed by the newest build.
59. Plan detection could take the whole market API down. Missing, malformed or unrecognised plan info now means "no
    commodities" (fail closed, logged); `/market/status` reports a provider it cannot read with `error` and keeps the
    others; quotes and candles never throw (one instrument cannot fail a batch).
60. Gold/silver with only a Twelve Data Basic key said **NOT CONFIGURED** although the key was configured. Now
    **UNAVAILABLE** / `PROVIDER_NOT_SUPPORTED` with the providers that can serve it; instruments with no source say
    `DATA_UNAVAILABLE`. A provider "not in your plan" answer is `PROVIDER_NOT_SUPPORTED`, not a generic error.
61. Any failed `/market/status` check showed "Cannot reach the DEVXTRADES server" (and DISCONNECTED), even when the
    server answered with HTTP 500. The browser now tells "no answer" apart from "answered with an error" (banner, top
    bar badge, chart refresh status); the API returns JSON errors with the route name.
62. The chart's source picker said "auto (oanda)" and listed Twelve Data as "(not configured)" when no source was
    selected / Twelve Data was configured but not on the plan. Now "auto (none available)" and "(not on this plan)".

## BiQuote provider (2026-12-07): added, and bugs found on the way

BiQuote (keyless MT5 broker feed) now serves gold, silver, platinum, palladium, oil, natural gas, base metals and 19
forex pairs, 1m to 1D, with a live SignalR stream in the browser. Details: `BIQUOTE_INTEGRATION_REPORT.md`.

63. BiQuote's `time` field ("2026.12.07 06:44:26", MetaTrader format) is accepted by `Date.parse` as **local** time,
    which is hours off in India. Only ISO timestamps with an explicit Z/offset are accepted now (`parseUtcIso`).
64. The SignalR negotiate request was blocked by the browser ("Failed to fetch"): the client sends credentials by
    default, and BiQuote's CORS allows every origin only without credentials. The fix is `withCredentials: false`.
    While this was broken, the REST fallback kept the charts updating every 30 s.
65. The stream indicator lived in the chart legend, which is hidden on multi-chart layouts. It is now in the chart
    header.
66. Registering the BiQuote debug hook replaced `window.__devx`, so ChartPanel's chart registry pointed at the old
    object. It now extends the existing object.
67. USD/INR on BiQuote: `hasData` flapped to false and the spread was about 1.5 %. It is not taken from BiQuote.
68. With a keyless gold source, the "no free gold source" tests no longer reproduced that case. Those test servers now
    switch BiQuote off explicitly (`BIQUOTE_ENABLED=false`), and their assertions are unchanged.
69. The gap after a dropped stream was refetched only when SignalR's own automatic reconnect succeeded, not when
    DEVXTRADES had to start a fresh connection after a failed start. Both paths now refetch.

## Sign-in, themes, responsive, Vercel (2026-12-07): bugs found and fixed

70. `.gitignore` had `data/`, which also ignored `src/app/api/v1/data/*` (backup / export / import routes): they were
    **never committed**. Now `/data/` (root only); the routes show up in `git status`.
71. Component classes (`.btn`, `.chip`, `.input`, `.tool-grid-btn`) are unlayered CSS, so their `display` beat
    Tailwind's layered `hidden` / `sm:inline-flex`: controls meant to be hidden on phones were shown and the top bar was
    445 px wide on a 390 px phone. Explicit responsive rules for those classes fix it.
72. The sign-in page loaded the workspace store, which hydrated defaults and marked them "pending" for the server:
    signing in from that state could have overwritten the saved workspace. The sign-in page is now store-free, and the
    sync layer suspends itself on 401 / not-configured.
73. The service worker cached the `/` navigation: after sign-out it could show a cached private page. Only successful,
    non-redirected navigations other than `/login` are cached now (cache `dx-v3`), and sign-out clears caches.
74. Phone landscape (844×390): the sign-in button was below the fold, and the docked bottom panel left the chart
    almost no height. Compact sign-in layout; the bottom panel opens as an overlay there (closed by default, not saved).
75. Binance stream: a rotated socket's late `close` scheduled a second connection (duplicate socket every 21 h); a
    silent half-open socket was only flagged, never replaced; bars missed while disconnected were not refetched.
76. `npm run setup` ran during `npm run build` on Vercel and would create `.env.local` there; skipped on Vercel now.
77. Migrations marked destructive ran automatically; they now need an explicit flag.
78. The Status page did not show which database is in use; it now shows mode + host/path and the deployment.
79. Binance stream: the reconnect backoff restarted as soon as a socket opened, so a server that accepts and drops at
    once was retried about every second, each time with a REST resync. The backoff now restarts only after data or 10 s
    open, and the resync runs at most once per 10 s per chart.
80. E2E isolation: test servers loaded the owner's real `.env.local` (provider keys and toggles: real credits used,
    results depended on the plan) and the main one ran `setup-env` against it. Test servers now start with every
    `.env.example` variable empty and a test-only encryption key, and a test run never writes `.env.local`.
81. Sign-in is now configured directly in `.env.local` / Vercel: `AUTH_USERNAME` + `AUTH_PASSWORD` +
    `AUTH_SESSION_SECRET` (an empty secret is generated by `npm run dev` / `npm start`). `npm run auth:setup` is
    optional (hash instead of the password) and refuses while `AUTH_PASSWORD` is set; setting both is refused.
    Changing `AUTH_PASSWORD` and restarting signs every device out.

## Open external dependencies

- Nothing for live gold, silver, oil and forex: BiQuote needs no key (only network access to biquote.io, including
  WebSockets for the live stream).
- Optional: your free keys (Alpha Vantage, Twelve Data) and/or an OANDA practice account as additional forex and
  commodity sources. See `FREE_PROVIDER_SETUP.md`.
- `npm run vapid` if you want Web Push.
- **`AUTH_SESSION_SECRET`** (required): your `.env.local` has username + password, but the secret is shorter than 32
  characters, so the app shows the setup notice. Empty it (`AUTH_SESSION_SECRET=`) and restart with `npm run dev`.
- For the cloud: GitHub, Turso and Vercel accounts (free plans) — see `VERCEL_DEPLOYMENT_HINGLISH.md`.
