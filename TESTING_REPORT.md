# Testing report

Run on **2026-12-07 → 08** (owner sign-in, 12 themes, responsive QA, Vercel compatibility, §3.10; BiQuote provider, §3.9; provider plan crash fix, §3.8; earlier: Twelve Data credit optimisation, §3.7), **2026-12-06** (environment & API configuration; earlier the same day: global EMA + refresh-to-live; 2026-12-04 final polish), Windows 11, Node 24.22.0, npm 11.19.1, from `E:\trade-a2`. All numbers below are from the
final run of this session; nothing was suppressed or skipped to get a green result (skips are per-device guards,
listed below).

## 1. Summary

| Check | Command | Result |
|---|---|---|
| TypeScript (strict) | `npm run typecheck` | ✅ 0 errors |
| ESLint | `npm run lint` | ✅ 0 errors, 0 warnings |
| Unit tests | `npm test` | ✅ **22 files, 255/255 passed** (2026-12-08 direct `AUTH_PASSWORD`: auth now 27 — §3.11; before that 251. 2026-12-07 sign-in / themes / Vercel round: auth 23, database modes 5, Binance stream 6, server probe 1, theme presets 5 — §3.10; earlier: 18 files, 211 passed. BiQuote: 34 new — §3.9; plan crash fix: 32 new — §3.8; Twelve Data credits: 18 new — Twelve Data gateway, budget, plan, client request sharing; 2026-12-06: 16 for `.env.local` precedence, auth-failure classification, Alpha Vantage error bodies, key scrubbing, key health, env spec) |
| Production build | `npm run build` | ✅ compiled, **0 warnings** (re-run 2026-12-07 after BiQuote) (an Edge-trace warning introduced mid-way by the new startup check was fixed by moving Node-only startup into `src/server/startup.ts`) |
| E2E (production build, isolated `data/e2e/e2e-test.db`) | `npm run test:e2e` | ✅ **99 passed, 0 failed, 95 skipped** in 9.9 min (2026-12-08, after direct `AUTH_PASSWORD`: 2 new sign-in tests — §3.11; `.env.local` not written). Before that: **97 passed, 0 failed, 93 skipped** in 10.0 min (night of 2026-12-07/08, desktop 1440×900 + Pixel 7; skipped = desktop-only tests on the phone project, phone-only tests on desktop, and the opt-in real-key specs). New this round: sign-in 13, themes 3, responsive 10 (§3.10). `.env.local` timestamp identical before and after the run. Runs before it that night, all explained and fixed in §3.10: 90 passed / 2 failed (`providers:check` 401, server-error banner), 95 / 2 (shared "Fit all data" chart view, test isolation), 96 / 1 (USD/INR served by a real Twelve Data key from `.env.local`), 91 / 2 + 4 not run (`OANDA_ENABLED=false` from `.env.local`). Earlier: **71 passed, 0 failed, 67 skipped** in 7.5 min (2026-12-07, after BiQuote): 64 earlier tests + 7 BiQuote tests (§3.9). Two earlier full runs that day each had 1 failure. (1) `workspace.spec.ts` "drawings persist": the rectangle click did not register (4 drawings expected, 3 saved). It passed alone (7/7) and in both later full runs, and BiQuote is not involved. (2) The first version of the BiQuote reconnect assertion, fixed as described in §3.9; the spec then passed 21/21 over `--repeat-each=3`. Previous: 64 passed after the plan crash fix: 57 earlier tests + 7 provider-error tests (§3.8); the 3 real-key tests are opt-in (skipped without `TD_REAL_DB`). Previous full run (credit optimisation): 57 passed in 7.7 min. The run before that had **2 failures**: Frankfurter (ECB) answered "fetch failed" for a minute (02:46 UTC; reachable again right after), and the USD/INR test then left its instrument in the shared workspace so a mobile chart test failed too. That test now restores the instrument in `finally`; re-run of both files: 20/20 |
| Twelve Data credits, Basic-plan simulator | `e2e/twelvedata-credits.spec.ts` (old vs new build) | ✅ duplicate burst 8 → **3** credits; 2-min session 8/min saturated + 104 refusals → **3–6/min, 0 refusals**; 429: 5 × 429 → **1**, then cooldown (§3.7) |
| Twelve Data credits, **real key** | `e2e/twelvedata-real-key.spec.ts` (opt-in, isolated server, DB copy) | ✅ 36 duplicate requests → **3 credits**; 2.5-min session **15 credits** (≤ 6/min), **0 × 429**, gold 0 requests; 18 real credits in total |
| Provider errors, real keys | `e2e/provider-errors-real.spec.ts` (opt-in, port 3226, DB copy deleted after) | ✅ Twelve Data Test: **connected, plan basic**; BTC/USDT Binance LIVE, EUR/USD Twelve Data LIVE, XAU/USD **Alpha Vantage** HISTORICAL (TD not used), XAU/USD 1h `UNSUPPORTED_TIMEFRAME` naming Alpha Vantage; **3** Twelve Data requests (api_usage, price, quote EUR/USD), **0** for gold (§3.8) |
| Environment validation | `npm run env:check` | ✅ real `.env.local`: "Environment OK" (exit 0); broken scratch env: 10 problems found (exit 1); no value printed (§3.6) |
| Provider check, real configuration | `npm run providers:check` against a production server on port 3220 with the real `.env.local` and a read-only snapshot of the real DB | ✅ Binance Spot / USDⓈ-M / COIN-M, Coinbase, Kraken, Frankfurter **CONNECTED** (live); OANDA, Twelve Data, Alpha Vantage **NOT CONFIGURED → NOT TESTED** (no keys supplied; no request made) |
| Manual browser check | production build, real server stop → start (§3.5); Settings → Data Providers with the real configuration (source chips, NOT CONFIGURED test naming `OANDA_API_KEY` / `OANDA_ACCOUNT_ID`, Calendar/News unavailable) | ✅ |
| Live provider probes | API + WebSocket probes (see §4) | ✅ keyless providers live; key providers BLOCKED on keys |

## 2. Unit tests (111)

| File | Covers |
|---|---|
| `src/lib/indicators/math.test.ts` (17) | SMA, EMA, WMA, RMA, RSI bounds, ATR, Bollinger, ADX trend, Supertrend, VWAP, aggregation |
| `src/lib/indicators/reference.test.ts` (12) | **StockCharts EMA(10) worked example (±0.01)**; EMA 9/20/50/100/200 vs independent oracle on a fixed 600-bar series (1e-9); forming-bar update changes only the last value; EMA stack on uptrend; **StockCharts Wilder RSI(14): 70.53, 66.32, 66.55, 69.41, 66.36, 57.97 (±0.01)**; MACD = EMA12−EMA26, hist = MACD−signal; value area / HVN / LVN; zero-volume profile |
| `src/lib/market/market.test.ts` | timeframe planner (no fake 45m/3h, futures no 1s, exact divisors only, EOD sources), Monday/1st buckets, 45m aggregation OHLCV, live 5s aggregation without double-counted volume, stream descriptors (incl. USD-M split routes, COIN-M volume field), catalogue rules (3 markets only, exchange separation, labelled sources, unique ids) |
| `src/lib/chart/drawings.test.ts` | all mandatory tool types exist, click counts, position maths (EUR/USD 50/150 pips → 0.20 lots, ±100/300), crypto units, zero-stop guard, regression |
| `src/lib/alerts/alerts.test.ts` | crosses above/below fire only on the crossing bar, level conditions, EMA 9 × EMA 20 crossover, cooldown/expiry/disabled |
| `src/lib/providers/providers.test.ts` | Alpha Vantage FX_DAILY parser, single-value commodity series with missing `.`, price-keyed rows |
| `src/server/server.test.ts` | AES-GCM round-trip / fresh IV / wrong key / tamper detection / hints / missing key; credential store (ciphertext only, masked hints, keep-on-empty, environment validation, restart persistence, unsaved test values never written, disable keyless); Twelve Data 9th request/min refused; Alpha Vantage 26th/day refused; state slice diffing, alert table sync; backup → change → restore; export excludes credentials |
| `src/lib/chart/emaProfile.test.ts` (10) | defaults 9/20/50/100/200, normalize / dedupe (length + source), duplicate detection, `combineConfigs` (EMAs only from the global profile), style + display → plots, values from each chart's own candles, migration rule (active chart first, union, first wins, closed charts → legacy, single layout, `customEmas` folded, existing profile kept), **SQLite data step on a real `node:sqlite` DB, idempotent**, empty DB untouched |
| `src/store/emaStore.test.ts` (8) | add on chart A = every chart (no per-chart copy), duplicates refused on add and edit, colour / width / style / visibility global, hidden re-add shows, undo / redo restore everywhere, generic indicator actions route EMA ids, EMA vs indicator templates (unique template ids), Remove all indicators (undoable) |
| `src/lib/backtest/backtest.test.ts` (6), `src/lib/paper/paper.test.ts`, `src/lib/risk/risk.test.ts` | pre-existing suites, still green |

## 3. End-to-end tests (Playwright, production build)

| Spec | Test | Desktop | Mobile |
|---|---|---|---|
| workspace | live Binance chart paints, LIVE badge, source label, no console errors | ✅ | ✅ |
| workspace | timeframe change persisted to SQLite | ✅ | skip |
| workspace | ECB (USD/INR) disables intraday timeframes, shows HISTORICAL | ✅ | skip |
| workspace | H-line + rectangle + trendline + fib saved → **localStorage wiped → restored from SQLite** | ✅ | skip |
| workspace | Gann fan + pitchfork + long position, **undo removes one, redo restores** | ✅ | skip |
| workspace | indicator dialog adds EMA 200 to the **global** EMA profile exactly once (preset disabled while shown) | ✅ | ✅ |
| workspace | mobile watchlist sheet + drawing sheet (pitchfork listed) | skip | ✅ |
| workspace | screener EMA 9 > EMA 20 on live data | ✅ | skip |
| pwa-and-trading | manifest name DEVXTRADES, maskable icon, all icons 200, title, SW active | ✅ | ✅ |
| pwa-and-trading | offline banner, offline reload renders workspace, banner clears on reconnect | ✅ | ✅ |
| pwa-and-trading | paper order persisted in SQLite | ✅ | skip |
| pwa-and-trading | alert reaches SQLite, worker active, manual cycle evaluates it | ✅ | skip |
| settings-and-layout | Binance Test connection hits real API; OANDA shows NOT CONFIGURED | ✅ | skip |
| settings-and-layout | save fake Alpha Vantage key → masked `••••7777`, not in API output, survives reload, Remove works | ✅ | skip |
| settings-and-layout | cross-site PUT rejected (403) | ✅ | ✅ |
| settings-and-layout | backup created from Data tab | ✅ | skip |
| settings-and-layout | no horizontal overflow + screenshots for chart & settings at **1920×1080, 1366×768, 1280×720, 768×1024, 390×844, 360×800** | ✅ (6) | skip |
| env-config | separate server with fake `.env.local` keys: API shows sources (`env` / `public` / `none`), `KRAKEN_ENABLED=false` locks the toggle, no key in any response; startup log names sources, contains no key | ✅ | skip |
| env-config | Settings: "Configured through .env.local (TWELVEDATA_API_KEY)", OANDA environment selector locked by `OANDA_ENV`; **Test hits the real Twelve Data and OANDA practice APIs → AUTHENTICATION FAILED**; result survives reload; page HTML contains no key | ✅ | skip |
| env-config | `GET /calendar` → `unavailable`, no events | ✅ | skip |
| env-config | `npm run providers:check` against that server: Binance CONNECTED, Twelve Data + OANDA AUTHENTICATION FAILED, Alpha Vantage NOT CONFIGURED / NOT TESTED, Kraken DISABLED, exit code 1, no key in output | ✅ | skip |
| env-config | `providers:check` with the app not running explains how to start it (exit 1) | ✅ | skip |

Screenshots: `test-results/screens/*.png` (regenerated on every run).

### 3.1 Real-interaction chart tests (`e2e/chart-interactions.spec.ts`, added 2026-12-04)

Every step goes through the real mouse / keyboard / touch; results are read from the engine's debug state
(`window.__devx.charts[n].debugState()`), the store and the SQLite API.

| Test | Desktop | Mobile |
|---|---|---|
| **All 45 drawing tools**: select → create → (multi-point: still active, draft count) → Cursor restored + auto-follow resumed → drag on empty space pans → click selects → drag moves (coordinates change); Remove all drawings from the menu + one Undo | ✅ | skip |
| Esc and right-click cancel an unfinished drawing (no menu); "Keep Drawing Mode Active" via the chart settings dialog keeps the tool; setting survives reload; Settings → Chart & theme restores the default | ✅ | skip |
| Wheel on the price axis: range narrows / widens around the pointer price, bar width and visible bars unchanged, other panes stay auto; wheel on the chart: time zoom anchored at the pointer; page scroll 0, visual zoom 1, every wheel `defaultPrevented`; double-click axis → auto | ✅ | skip |
| Price-axis drag keeps the manual scale after 3 s of live ticks (no snap-back); time-axis drag zooms; double-click resets | ✅ | skip |
| Pan into history: auto-follow off, view unchanged for 3 s of ticks, Fit all data loads older bars, Go to real-time returns to the latest bar | ✅ | skip |
| Ray / extended line selectable far from their anchors; ray not selectable left of its origin | ✅ | skip |
| Moving an object (20 drag frames) = one history entry; history survives 15m → 1h → 15m; Undo restores the price | ✅ | skip |
| Pane separator, right panel (store unchanged mid-drag), bottom panel (per-tab height), SQLite copy, reload restores all; collapse/expand; 2-chart split persists | ✅ | skip |
| Context menu: all items, keyboard focus / arrows / End / Esc / type-ahead + Enter, outside click, clamping in a 1100×640 window, light-theme colours, no custom menu outside the chart | ✅ | skip |
| Refresh chart: candles + status + quote requests, toast, drawings / indicators / EMA profile / bar width unchanged, **now ends at the newest candle with auto-follow on**; header button | ✅ | skip |
| Reload application restores timeframe, zoom, visible range (history), drawings | ✅ | skip |
| Change kept when the tab is closed immediately (local pending copy → SQLite on next start) | ✅ | skip |
| Dark → Light (zoom unchanged) → `html.light` present before hydration after reload → System follows OS dark/light → Dark | ✅ | skip |
| Touch: long-press opens the menu and the release does **not** activate the item under the finger; tap runs an item; one-finger drag pans | skip | ✅ |

Reports of the latest full run: `test-results/ema-refresh/e2e-full-run.txt` (list) and
`test-results/ema-refresh/e2e-report.json` (Playwright JSON: expected 48, unexpected 0, flaky 0, skipped 38). The 2026-12-04 run is kept in
`test-results/final-polish/`.
Playwright's own output now goes to `test-results/playwright/` so a run never deletes `test-results/final-polish/`.

### 3.2 Bugs found by these tests (all fixed)

- `workspace` / `chartViews` were missing from the server state whitelist → panel sizes and zoom were only in the
  browser cache.
- A right-click within 700 ms of the previous menu was swallowed (dedupe meant for touch long-press only).
- Mobile: the long-press release clicked the first menu item ("Refresh chart") and closed the menu.
- Found in the manual browser check: auto-follow stayed off after finishing a drawing; two overlapping "no candles"
  messages in an empty chart.

### 3.3 Global EMA + Refresh-to-live tests (`e2e/ema-and-refresh.spec.ts`, added 2026-12-06)

Real clicks in the Indicators dialog / context menu; values read from every chart engine
(`window.__devx.charts[n].debugState()`), the store and `GET /api/v1/state` (SQLite).

| Test | Desktop | Mobile |
|---|---|---|
| 4-chart layout (BTCUSDT 15m, ETHUSDT 15m, EUR/USD 1D, XAU/USD 1D): EMA 34 added on chart A → same length / colour / width / style on all 4 panels; BTC, ETH and EUR/USD values differ (each from its own candles); exactly one EMA 34 in SQLite | ✅ | skip |
| On chart B: colour #ff00aa, length 34 → 35, width 3, dashed → all 4 panels updated; adding EMA 35 again on chart D is refused (no duplicate); hide → hidden everywhere; show → visible everywhere | ✅ | skip |
| On chart C (EUR/USD): Remove EMA 35 → gone from every panel and from SQLite | ✅ | skip |
| EMA 9/20/50 + custom 77 with a custom colour → timeframe switch, instrument switch, 2-chart layout, **Reload application**, **fresh browser context (no localStorage)**, **second server process on the same SQLite file (cold start)** → identical profile and plots everywhere | ✅ | skip |
| Refresh-to-live: pan into history (auto-follow off, Go to real-time visible) → right-click → Refresh chart → a fresh `/api/v1/market/candles` request is made and its newest candle becomes the chart's last bar; visible range ends at it with 0.5–15 bars of right margin; **bar width unchanged**; auto-follow on; button hidden; `data-realtime=1`; toast; **no new WebSocket opened** (no duplicate subscription); then a **new market update arrives without a page reload** and the chart keeps following | ✅ | skip |
| Refresh preserves: global EMA profile, RSI, horizontal line, light theme, 1h timeframe, chart type, bar width, panes, workspace slice + right/bottom panel DOM sizes | ✅ | skip |
| Feed down (service worker blocked, Binance WebSocket closed, `/api/v1/market/**` aborted): Refresh → "Refresh failed" toast, bar count unchanged (not blank), newest cached candle at the right edge, auto-follow on, chart badge and top-bar badge **DISCONNECTED** (never LIVE); in history the button reads "Go to latest · DISCONNECTED"; routes restored → Refresh recovers and DISCONNECTED clears | ✅ | skip |

Mobile skips: these flows need the desktop context menu / 4-chart layout; the touch long-press menu runs the same
`Refresh chart` code path and is covered by the existing touch test.

**Existing tests changed (requirement changed, assertions not weakened):**

- `chart-interactions` › *Refresh chart …*: it asserted that the scroll position was **kept** after Refresh chart.
  The new requirement is that Refresh returns to the newest candle, so it now asserts `autoFollow === true` and
  `visible.to === bars − 1`, plus the same drawings / indicators / bar width as before and an identical
  `emaProfile`.
- `workspace` › *indicator manager adds an EMA*: EMA 200 is now global and duplicates are refused, so the test removes
  EMA 200 if present, adds it via the preset, and asserts exactly one EMA 200 (close) in `emaProfile` and a disabled
  preset button.

Screenshots of the run: `test-results/ema-refresh/01…10-*.png`. Reports: `test-results/ema-refresh/e2e-full-run.txt`
and `test-results/ema-refresh/e2e-report.json`.

### 3.4 Bugs found while building / testing this (all fixed)

- Indicator / EMA / chart templates and watchlists saved in the same millisecond shared one id → applying one could
  apply the other (unit test failed intermittently; ids now unique).
- A failed refresh kept the LIVE badge on the chart and in the top bar.
- 4-chart layout: a bottom-row chart with a provider banner overflowed onto the bottom panel tabs.
- The "Refresh failed" toast used the success icon.
- Test infrastructure: the PWA service worker forwards `/api` requests, so `page.route` could not simulate an outage
  (outage test now blocks the service worker); the Refresh-preservation test now clears objects that earlier specs
  left on BTCUSDT 1h in the shared E2E database (it failed once on a leftover vertical line); and every test of the
  new spec now ends by restoring one BTCUSDT 15m chart and waiting until SQLite has it. A closing Playwright context
  cannot finish the app's 800 ms debounced save, so a later spec once inherited the 2-chart layout (3 `workspace`
  tests failed on duplicate locators). In a real browser, closing the tab still saves: the save-on-close request uses
  keepalive, and the pending local copy is pushed again on the next start.

### 3.5 Manual verification in the real browser (2026-12-06, production build, port 3220)

Isolated database `data/e2e/manual-restart.db`; the user's dev server (port 3000) and `data/devxtrades.db` were not
touched. Every step below was done in the in-app browser with real clicks / drags; values were read from the engines.

1. Layout control → **2 charts** (BTC/USDT 15m + ETH/USDT 15m).
2. Chart **B** (ETH) → Indicators → custom length **33** + Enter; width **3 px**, style **dashed**, colour
   **#ff00aa**; **Remove EMA 100**. Result on **both** charts: EMA 9, 21, 50, 200, 33 (#ff00aa, w3, dashed);
   EMA 33 value 43809.40 on BTC and 1378.88 on ETH (own candles). `GET /api/v1/state` showed the same profile.
3. **Server process stopped** (port free). The chart kept updating, because its candles stream straight from
   Binance's WebSocket to the browser (data version 62 → 65, close moved), so its badge stayed LIVE, which is correct.
   The top-bar status switched to **DISCONNECTED** at its next status check (it checks every 60 s) because the
   local API was gone.
4. **Server started again** on the same database → SQLite still had the profile. The browser's local copy was
   wiped (from a static page of the same origin, so the save-on-close handler could not re-write it) and the app
   opened fresh: **2-chart layout and the same 5 EMAs with the same colours / widths / styles on both charts**, i.e.
   restored from SQLite after a real restart.
5. Mouse drag into history on chart A: visible bars 402–456 of 500, auto-follow off, "Go to real-time" pill.
   Right-click → **Refresh chart**: candles + quote + status requested; visible 453–499 (newest candle) with a
   7-bar right margin, **bar width 8.75 px before and after** (no Fit all), auto-follow on, pill hidden, toast
   "Chart refreshed · live"; EMAs, layout and 15m unchanged. Next 8 s: data version 24 → 28 while still following.
6. A second Refresh with the stream open created **0 new WebSocket connections** (constructor counted in the page);
   the same check is now automated in the refresh-to-live E2E test.

Screenshot: `test-results/ema-refresh/11-manual-after-restart-and-refresh.jpg`.

### 3.6 Environment & API configuration (2026-12-06)

Unit (`src/server/server.test.ts` "env precedence" suite, `src/lib/config/envSpec.test.ts`): `.env.local` beats the
Settings copy per field and the copy returns as fallback; mixed sources (token from env, account ID from Settings);
missing account ID names `OANDA_ACCOUNT_ID`; `X_ENABLED` and `OANDA_ENV` overrides incl. invalid values; typed
(unsaved) values win during Test; OANDA 401 → AUTHENTICATION FAILED, **not retried**, Bearer token from env, practice
vs live host; foreign account ID named; Alpha Vantage error bodies (per-second limit, daily limit **with key
redacted**, premium endpoint, invalid key, bad request) and an honest "key cannot be verified" success; any provider
message echoing the key is scrubbed; keyed provider without key makes **no request**; key health detects a changed
key without exposing it; every catalogue field maps to a documented variable; no `NEXT_PUBLIC_` secrets.

Scripts, run by hand (scratch folders, never the real files):

| Scenario | Result |
|---|---|
| `npm run env:check` on the real `.env.local` | ✅ "Environment OK", exit 0, no value printed |
| `env:check` on a deliberately broken env (short key, bad `DATA_MODE`/`APP_URL`/`OANDA_ENV`/flag, placeholder token, token without account ID, one VAPID key, bad subject, `NODE_ENV`/`PORT` set, `DHAN_API_KEY`, `NEXT_PUBLIC_SECRET_TOKEN`) | ✅ 10 problems + 4 warnings, each with the fix, exit 1, no value printed |
| `env:check` with a key that cannot decrypt a saved credential | ✅ "1 of 1 saved credential(s) cannot be decrypted…", exit 1 |
| `npm run setup`: no file → created from `.env.example` with key; second run → byte-identical; empty `APP_ENCRYPTION_KEY=` line → key appended (was a bug) | ✅ |
| `npm run vapid` on the new template (empty `WEB_PUSH_PUBLIC_KEY=`) → both keys written, other lines unchanged; second run → "already exist" (was a bug) | ✅ |
| PowerShell snippet from `ENV_SETUP_HINGLISH.md` → value replaced in place, no BOM, no duplicate | ✅ |
| Real `.env.local` and `data/devxtrades.db` timestamps after all runs | ✅ unchanged (2026-12-01) |

### 3.7 Twelve Data credit optimisation (2026-12-07)

**How credits were counted.** `e2e/support/twelvedata-mock.mjs` is a test-only `node --import` preload for a
separate `next start`. It answers `api.twelvedata.com` like the Basic plan (8 credits per calendar minute, 800/day,
`api-credits-used` / `api-credits-left` headers, `{"code":429,…}` over the limit, "available starting with Grow" for
XAU/XAG) and logs every upstream request. The assertions count those requests, i.e. the credits really spent, not
what the app says about itself. With `TD_MOCK_PASSTHROUGH=1` the same preload forwards to the **real** API and logs
only endpoint, symbol, status and the credit headers (never the key).

**Same scenarios, old build (before) vs new build (after)** — `e2e/twelvedata-credits.spec.ts`, reports in
`test-results/td-credits/{before,before-ui,before-429,after}.json`:

| Scenario | Before | After |
|---|---|---|
| 18 concurrent requests for one chart: 6× EUR/USD 1m candles (limit 500), limit 400, provider=twelvedata, provenance probe, 6× quote, 2 batch quotes (EUR+GBP, GBP+EUR) | **8** upstream `time_series` calls (the whole minute's budget); every quote then refused locally | **3** (1 `time_series`, 1 quote per symbol); identical second burst: **0** |
| ~2-minute workspace session: EUR/USD 1m, GBP/USD 15m, XAU/USD 1D, EUR/USD 1h + "Forex majors" watchlist (5 pairs) | 18 calls, **8 / 8 / 2 per minute** (budget saturated), **104** requests refused locally, **2** calls for XAU/USD (403 on Basic), every TD quote **STALE** | **12** calls, **3 / 6 / 3 per minute**, **0** refused, **0** for XAU/USD, quotes **LIVE**, every watchlist pair quoted |
| Provider answers 429 (simulated: 3/min while the headers count to 8, i.e. another app used the key) | 8 calls incl. **5 × 429** (kept calling), no cooldown | **4** calls (3 OK + **1 × 429**), cooldown to next minute + 1 s, 20 more requests (charts + watchlist batches) sent **nothing**; rejected symbols **RATE LIMITED** with the provider's message and **no price**; after the reset **1** call → LIVE |
| Data & health / Settings / Status show usage | — | "This minute 3 / 8", "Today N / 800", "Provider says x used · y left", plan, cooldown; Twelve Data listed only under Forex in Settings |

**Real key, real credits** (`e2e/twelvedata-real-key.spec.ts`, opt-in; isolated production server on port 3222 with a
read-only `VACUUM INTO` copy of `data/devxtrades.db` holding the encrypted key saved in Settings; alert worker off;
report `test-results/td-credits/real-key.json`):

| Scenario | Result |
|---|---|
| 2 × 18 duplicate requests (as above) + XAU/USD candles and quote | **3 credits** (headers: used 1 → 3, left 7 → 5); 2nd burst 0; XAU/USD **0 requests**, NOT CONFIGURED with the reason "Twelve Data Basic does not include commodities…"; chart LIVE 500 bars, quote LIVE |
| 2.5-minute session, same layout + forex watchlist | **15 credits**: 3 / 6 / 6 per minute from this server; max **7** per minute account-wide in the headers (the app on port 3000 shares the key and made 3 requests in that window: its counter 84 → 87); **0 × 429**; quotes LIVE (`last_quote_at`); chart 502 bars |
| Total spent by this verification | **18 real credits** of 800/day |

Unit: `src/lib/providers/twelvedata.test.ts` (15: in-flight sharing across limits, 50 s quote cache + `last_quote_at`,
header tracking, 429 as HTTP 200 JSON and as HTTP 429 → cooldown + no retry + nothing sent, daily 429 → 00:00 UTC,
cached real quote shown RATE LIMITED never LIVE, provider "0 left" stops requests, burst does not invent "0 left",
2-credit headroom → DELAYED, `end_date` paging cached, SQLite cache across restart, network error not retried →
DISCONNECTED, gold/silver never on Basic but allowed after a recorded Grow plan, Test records plan + daily usage) and
`src/lib/client/api.test.ts` (3: StrictMode mount → cleanup → mount = one HTTP request; abort only when every caller
left; concurrent identical GETs share one fetch).

Not automated: a `next dev` StrictMode run — a second dev server cannot run in this folder while yours runs on port
3000. Covered instead by the client sharing test above and by the server's in-flight sharing (measured above).

### 3.8 Provider plan crash fix (2026-12-07)

**Bug.** `GET /api/v1/market/quote` → HTTP 500 after the Twelve Data key was saved; the dev log repeated
`TypeError: Cannot read properties of undefined (reading 'plan')` at `twelveDataPlan (twelvedata.ts:130:25)`. Root cause
and fix: `PROVIDER_PLAN_CRASH_REPORT.md` (a provider-config object built by older module code, without `options`, was
returned from the `globalThis` memo after a hot reload; selection was not guarded, so one instrument failed the batch).

**Reproduced first.** `src/lib/providers/provider-errors.test.ts` plants such an object in the memo; before the fix it
failed with the identical TypeError and stack (twelvedata.ts:130:25 → :138 → index.ts:106 → :113 → :196 → :410).

Unit (`provider-errors.test.ts`, 28 + `api.test.ts`, 4 new):

| Area | Checked |
|---|---|
| Root cause | old-shape memo entry is rebuilt; XAU/USD quote → `unavailable` / `PROVIDER_NOT_SUPPORTED`; quote route 200 for a mixed batch; `/market/status` 200 |
| `options` | invalid JSON, array, number, `null`, empty → `{}`, Basic assumed |
| Plan info | missing → Basic; non-text → `invalid`; unknown name → no commodities + note; Basic/free vs Grow/Pro/Ultra/Enterprise (any case) |
| Plan read throws | fail closed + logged; batch of BTC/EUR/XAU still 200 with per-instrument status; status lists all 9 providers, only TD with `error` |
| Crypto | Binance selected with no keys / TD configured / TD plan unreadable; network failure = DISCONNECTED, never live |
| Forex | no key: 1m `UNSUPPORTED_TIMEFRAME` naming Frankfurter, 1D → Frankfurter, Test = not configured; Basic key: TD LIVE; invalid key (HTTP 200 + 401 body, and HTTP 401): `AUTH_FAILED`, key never in messages, Test = auth_failed |
| Commodities | no keys → `NOT_CONFIGURED` naming OANDA / Alpha Vantage / Twelve Data; Basic → `PROVIDER_NOT_SUPPORTED` even when TD is preferred, 0 requests; Basic + OANDA → OANDA (switch reported); Basic + Alpha Vantage → AV for 1D, 1m refused; Grow recorded but provider says "starting with Grow" → `PROVIDER_NOT_SUPPORTED`, not data; heating oil → `DATA_UNAVAILABLE`; unknown id → `DATA_UNAVAILABLE` without failing the batch |
| Client | HTTP 500 JSON → `ApiError` with the server message, `checkServer` = reachable; HTML 500 → server error without HTML; refused connection → `ServerUnreachableError`; aborts stay AbortError |

E2E `e2e/provider-errors.spec.ts` (7, desktop; three separate production servers with the Basic-plan simulator, which
now also answers a wrong key exactly like the real API — HTTP 401 JSON, no credit headers, checked 2026-12-07 with a
made-up key):

| Server | Checked |
|---|---|
| Basic key (3223) | crypto / forex / commodities each separately and in one batch (200); XAU/XAG `PROVIDER_NOT_SUPPORTED`, heating oil `DATA_UNAVAILABLE`; status: TD plan basic, asset classes forex only; **0** gold/silver requests. UI: gold chart UNAVAILABLE with the reason + OANDA, source picker "auto (none available)", TD "(not on this plan)", no server banner; EUR/USD LIVE on the same key. Browser: HTTP 500 → "server is running but its status check failed: …" + ERROR badge; refused connection → "Cannot reach the DEVXTRADES server" + DISCONNECTED |
| Invalid key (3224) | EUR/USD quote and candles `AUTH_FAILED` with the provider's message, no key in it; Settings Test = auth_failed; gold still not requested; crypto unaffected; status 200. UI: ERROR badge + reason, no server banner |
| No key (3225) | EUR/USD 1m `UNSUPPORTED_TIMEFRAME` (Frankfurter), gold `NOT_CONFIGURED` naming the three providers, Test = not configured, **0** Twelve Data requests. UI: NOT CONFIGURED + Settings link |

Screenshots: `test-results/provider-errors/`. Real keys: see the summary table (3 Twelve Data credits, at most 1 Alpha Vantage
request). The running `npm run dev` on port 3000 picked the fix up by hot reload: `/market/status` answers 200 and
no `reading 'plan'` error was logged after the fix.

### 3.9 BiQuote provider (2026-12-07)

Unit tests (34 new):
- `src/lib/providers/biquote.test.ts` (19): source selection with and without keys; candles on 1m/5m/15m/30m/1h/4h/1D
  (newest-first → ascending, `tickVolume` as volume); 3m aggregated from 1m; one batched `/api/latest` for parallel
  requests; closed / stale / unknown market state; malformed and duplicate bars; `to` paging; 429 cooldown from
  `Retry-After`; 503; quotes; the connection test.
- `src/lib/market/biquote.test.ts` (15): the interval subscribed per timeframe; tick parsing (MetaTrader `time`
  rejected); open-bar updates by the tick's own UTC minute; new bar; out-of-order ticks; ReceiveCandle replace and
  fill (native) and widen (aggregated); the LIVE / STALE / CLOSED / UNAVAILABLE rules.

E2E `e2e/biquote.spec.ts` (7, desktop, port 3228, hermetic). REST is mocked in the server process; the SignalR hub is
mocked in the browser with the real JSON hub protocol over a routed WebSocket.

| Test | Checked |
|---|---|
| API | XAU and XAG on 1m, 5m, 15m, 30m, 1h, 4h, 1D, 3m, 2h, 1W: provider `biquote`, status live, ascending, valid OHLC, newest bar = current window; only BiQuote intervals requested. Live quotes for XAU, XAG, EURUSD, GBPUSD, USOIL, UKOIL |
| Settings | Test connection ok without a key; provider `health.lastOkAt` set |
| XAU/USD 1m | The REST history request comes before `Subscribe`; then `Subscribe(["XAUUSD"])` and `SubscribeCandles(["XAUUSD"], "1m")`, plus "● stream". Same-minute ticks set high, low and close (open and bar count unchanged). A next-minute tick opens a bar (+1). ReceiveCandle replaces the closed bar exactly (OHLC, tick volume 321). The EMA has a value on every bar, the drawing is kept, LIVE is shown, and the page was not reloaded |
| XAG/USD, 7 native timeframes | The matching interval is subscribed (`1D` → `"1d"`), a tick moves the close and the badge shows LIVE; leaving a timeframe unsubscribes it; one hub connection throughout |
| Reconnect | Hub drops the connection → "stream reconnecting…" → new connection re-subscribes both, and the browser refetches the chart history; ticks update the chart again; no reload. (A first version checked the upstream BiQuote request and failed once: a reconnect within 4 s of the first load is answered by the server's 4 s route cache, which is correct. The test now checks the browser's request) |
| Market closed | API quote `closed`, `live: false`, no 24h change; candles end at the last quote. In the UI, every badge state from the first paint on was recorded: **never LIVE**, and it ends on CLOSED with "stream · market closed" |
| Outage (HTTP 503) | Candles not live and the note names 503; quote `live: false`; `health.lastError` set |

Real BiQuote (manual, isolated production server on port 3227, OANDA/TD/AV off, DB deleted afterwards):
- Gold and silver on 1m…1W were live from BiQuote, ascending, with gaps only at market breaks (1m = 301 bars, 1D = 500).
- Two 1m charts (XAU and XAG) in the browser: hub open, LIVE, ticks flowing. At 07:04 UTC the charts went from 301 to
  302 bars without a reload, after two ReceiveCandle messages. The closed bars 07:00–07:03 matched BiQuote REST
  exactly (OHLC and tickVolume).
- EMAs recomputed live, RSI added, the drawing persisted.
- Before the `withCredentials` fix the stream could not connect, and REST polling kept both charts updating meanwhile.
- The connection test found USD/INR unreliable (it was then removed from BiQuote). All other symbols were carried.

### 3.10 Owner sign-in, themes, responsive, Vercel compatibility (2026-12-07)

Every existing E2E spec now runs **signed in** as a test-only owner (`e2e/support/testAuth.ts`: username `e2e-owner`,
a password that exists only in the test code, hashed at startup; your `.env.local` AUTH_* / TURSO_* values are never
used by tests). `e2e/fixtures.ts` signs each browser context and Node `fetch` in per origin and adds the CSRF header.

New suites:

| Suite | Tests | What it proves |
|---|---|---|
| `src/server/auth/auth.test.ts` | 23 | scrypt hash/verify (salt, no `$`, malformed hashes), signed tokens (secret / version / tamper), CSRF binding, safe redirects (`//`, `/\`, encoded, `javascript:`, `/login`, `/api/`), device labels, config validation without echoing values, DB sessions (remember 30 d vs 12 h, nothing secret stored, revoke / expiry / version / password change, device list, logout all), lockout (per address, expiry, global counter, no raw IP), cookie flags (`__Host-`, Secure, HttpOnly, SameSite=Lax, Path=/, no Domain, Max-Age), HTTPS detection behind a proxy, cron secret |
| `src/server/dbMode.test.ts` | 5 | mode selection; `VERCEL=1` refuses SQLite (even explicit) and creates no file; libSQL store via `file:` URL: unmigrated schema refused, atomic batch, token scrubbed from errors |
| `src/lib/client/binanceStream.test.ts` | 6 | backoff + jitter, ~30 s cap, a socket that opens and drops at once keeps backing off (reset only after data or 10 s open), no duplicate socket from a late close, reconnect-now, replaced socket ignored |
| `src/lib/client/api.test.ts` (+1) | 1 | signed-out / not-configured is not a "server error"; the sign-in page probes `/api/health` |
| `src/lib/config/envSpec.test.ts` (updated) | — | AUTH_* required, no secret in `NEXT_PUBLIC_*` |
| `e2e/auth.spec.ts` | 13 | own server (port 3230, `data/e2e/auth.db`, 4 attempts / 1 min lockout): full private-API 401 list and public paths; login dark / light / phone screenshots; generic errors; cookie flags incl. `__Host-` via `x-forwarded-proto`; `next` redirect and open-redirect refusal; remembered browser after a **server restart** vs a second browser; non-remembered session; sign-out clears private caches (SW cache: only public files left); devices / revoke / sign out all; expiry via DB edit; CSRF missing / wrong → 403; `AUTH_SESSION_VERSION` change; lockout persists across a restart |
| `e2e/themes.spec.ts` | 3 | all 24 theme × mode combinations on the workspace (CSS variables, header / panel / text colours, chart engine theme, canvas pixel, candle contrast, zoom + EMA + drawing unchanged, context menu / dropdown / modal contrast ≥ 7); persistence in the DB, first paint, fresh profile; Appearance hover preview / Cancel / Apply and the EMA palette button |
| `e2e/responsive.spec.ts` | 10 | 1920×1080 … 360×800 + 844×390 landscape: sign-in in view, no horizontal scroll (sign-in, workspace, settings, markets, alerts, status), top bar fits, chart ≥ 35 % of the height, phone sheets, landscape bottom-panel overlay |

Bugs found by these tests and fixed: see `PROJECT_STATUS.md` items 70–81 (CSS `hidden` overridden by component
classes on phones, sign-in page loading the workspace store, service worker caching `/`, phone-landscape sign-in and
chart height, Binance stream duplicate socket / stale socket / gap, …). The first full run after the sign-in work also
caught two regressions of this round, both fixed and re-run: `npm run providers:check` got 401 from the protected API
(it now signs in — hidden password prompt, or `DEVX_USERNAME` / `DEVX_PASSWORD` — and signs out at the end), and the
"server running but status check failed" banner had silently moved to the shallow `/api/health` probe (signed-in pages
use the real status check again).

The final full run (2026-12-07, fresh production build) then had 2 failures, both in `e2e/ema-and-refresh.spec.ts`
("Refresh chart returns to live candles … from history": right margin 29 bars, expected < 15; "market feed down":
1500 bars after the failed refresh, expected the cached 500). Cause: test isolation, not the app. chart-interactions
ends one test on **Fit all data** for BTCUSDT 15m (≈2.08 px per bar), and that saved view is shared through the E2E
database. Restored as is, the normal right padding (60 px) is 29 bars, and the first pan loads 1000 older bars in
the background. The earlier runs passed only because a later save happened to overwrite that view first. Reproduced
deterministically with a temporary setup spec that saves the fitted view first: the old helper failed with exactly
"Received: 29". `singleChart()` now starts from the default zoom through the real menu (**Reset chart view**) and
waits until no older-bars request is running; no assertion was changed. With the same forced state: 4/4 passed.

The same analysis found a real weakness in this round's Binance reconnect code. The backoff was reset as soon as a socket
opened, so a server that accepts and immediately drops the connection (what the "feed down" test simulates) was
retried about once a second, and each reopen triggered a REST resync. The backoff now starts over only after a
message arrives or the socket stays open for 10 s, and the resync runs at most once per 10 s per chart (one trailing
resync covers a reopen inside that window). Unit test added (above).

A later full run had 1 failure: `workspace.spec.ts` "unsupported timeframes are disabled for end-of-day sources"
(3/3 on repeat). USD/INR showed **LIVE** from Twelve Data instead of ECB **HISTORICAL**, because a real
`TWELVEDATA_API_KEY` had meanwhile been added to the owner's `.env.local`, and the main E2E server loaded it. That
was a test-isolation gap (the suite would also spend real Twelve Data credits), not an app bug: with a key the app
rightly prefers the live source (the next run also showed `OANDA_ENABLED=false` from the same file turning "NOT
CONFIGURED" into "DISABLED" in two tests). Fixed in `playwright.config.ts`. Test servers now take **nothing** from
`.env.local`: every variable documented in `.env.example` starts empty ("not set" for the app; Next.js never overrides
an existing variable). Specs that need a key or toggle pass their own fake values, a variable set in your own shell is
kept, and the encryption key is test-only (unless the opt-in `TD_REAL_DB` specs run). The main web server
no longer runs `scripts/setup-env.mjs`, so a test run never creates or edits `.env.local` (that script appends a new
encryption key when the line is missing or empty).

Vercel-like checks (manual, local):
- `VERCEL=1` without Turso (port 3242): `/api/health` 200; sign-in → `503 DB_NOT_CONFIGURED` with the Vercel
  instructions; the configured SQLite path was **not created**; the startup log names the problem.
- Turso mode against a local libSQL file (`DATABASE_MODE=turso`, `TURSO_DATABASE_URL=file:…`, port 3241): sign-in 200,
  Status `database.mode = turso`, 19 state slices loaded, PUT 200, candles OK, file backup 409, no SQLite file created,
  journal row and session row present in the libSQL file, cron without secret 503.
- `npm run db:turso` verify / migrate / push / export / import against a local libSQL file.
- `npm run auth:setup` piped runs on a scratch env file: password / hash never printed, other lines byte-identical
  (CRLF kept), secret kept on re-run, invalid username / short password change nothing.

### 3.11 Direct `AUTH_PASSWORD` in `.env.local` (2026-12-08)

Sign-in now reads `AUTH_USERNAME` + `AUTH_PASSWORD` + `AUTH_SESSION_SECRET` straight from `.env.local` / Vercel; no
command is required (`npm run auth:setup` became an optional hash mode).

- Unit (`src/server/auth/auth.test.ts`, 8 new / changed): constant-time password compare (wrong case, prefix, suffix,
  empty, NFKC-equivalent forms match); password vs hash mode, both set refused, short password refused without
  echoing it; `JSON.stringify` / `util.inspect` of the config contain neither password nor secret; a real
  `@next/env` load of a temp `.env.local` (CRLF, a quoted `#` password) and a second load after editing it: the new
  password verifies, the old one fails, the credential fingerprint changes; DB rows never contain the password.
- E2E (`e2e/auth.spec.ts`, 2 new, desktop + phone): edit `AUTH_PASSWORD` + restart → the remembered device is signed
  out, the old password gets 401, the new one signs in, the page HTML contains no password or secret; optional hash
  mode signs in, and `AUTH_PASSWORD` + `AUTH_PASSWORD_HASH` together → `503 AUTH_NOT_CONFIGURED` + "not both" notice.
  The existing sign-in tests (correct login, wrong username / password with one generic answer, remembered device across
  a browser AND server restart, other browser must sign in, logout, revoke / sign out all, expiry, every private API
  401, CSRF, lockout persisted across a restart) now run in password mode. Auth + env-config specs: **20 passed**.
- `scripts/setup-env.mjs` on scratch env files: empty `AUTH_SESSION_SECRET` filled in place (CRLF kept, every other
  line identical), a missing line appended only when `AUTH_USERNAME` / `AUTH_PASSWORD` exist, a set secret (even a
  short one) never changed, second run no change. `APP_ENCRYPTION_KEY` untouched.
- `npm run env:check` on scratch env files (missing, short, `#` unquoted, `$` unescaped, example password, both modes,
  short secret) and on the real `.env.local`: no value printed in any case. Real file: username OK, password OK,
  secret shorter than 32 → FAIL (the owner empties it and restarts).
- `npm run auth:setup` with `AUTH_PASSWORD` set: exit 1, file unchanged.

## 4. Live provider verification (2026-12-01, this PC)

| Provider | Result |
|---|---|
| Binance spot | REST 1s/1m/45m(agg)/3h(agg); WS kline_1s + bookTicker ✅ |
| Binance USD-M | REST klines, 45m (agg), funding, OI, bid/ask ✅; WS `/market` klines + `/public` book ticker ✅; legacy `/stream` no longer sends klines (fixed) |
| Binance COIN-M | REST 1h, quote with funding/OI ✅; WS `dstream` ✅ |
| Coinbase | candles 4h (agg from 1h) ✅, quote bid/ask ✅, 1s correctly refused |
| Kraken | 1h/4h/6h(agg)/1D ✅ (one transient network error on first try, succeeded on retry) |
| Frankfurter | EUR/USD, GBP/JPY weekly, USD/INR ✅ (HISTORICAL) |
| Twelve Data | fake key → "Provider rejected the credentials" ✅ (real key not available) |
| OANDA | host reachable, 401 without token ✅ (practice account not available) |
| Alpha Vantage | demo key limitation confirmed; real key not available — **not live-verified** |

Re-check 2026-12-06 (invalid keys on purpose — see `FREE_API_RESEARCH.md` §1):

| Provider | Result |
|---|---|
| Twelve Data, fake key | HTTP 401 "apikey parameter is incorrect" → **AUTHENTICATION FAILED** (via `.env.local`, E2E) |
| Twelve Data `/economic_calendar` | **404** → calendar module now "unavailable" |
| OANDA practice, fake token | `/v3/accounts` HTTP 401 → **AUTHENTICATION FAILED** (E2E); malformed account ID → HTTP 400 (now diagnosed) |
| Alpha Vantage, fake key | **HTTP 200 with real data** on `CURRENCY_EXCHANGE_RATE`, `FX_DAILY`, `GOLD_SILVER_SPOT` → keys are not verifiable; burst → "1 request per second" → RATE LIMITED |
| Keyed providers with a **real** key | **NOT TESTED** — no real key / OANDA account was supplied |

## 5. Not covered by automation

- Real OANDA / Alpha Vantage accounts (no keys supplied) — **NOT TESTED**. After adding a key: `npm run providers:check`.
- The real BiQuote feed is verified by hand (§3.9), not in CI: the automated BiQuote tests use the REST and hub mocks.
- A real market close on the BiQuote stream (weekend / gold's daily break) was not watched live; it is covered by the
  mock (closed state) and unit tests.
- Web Push delivery to a real notification centre (needs `npm run vapid` + permission prompt).
- Physical phones/tablets (emulated only). Only the Chromium engine is automated: Edge (same engine), Safari / iOS
  Home-Screen PWA and Firefox were not run.
- Gold / forex intraday EMA **values** on real data (no free key / OANDA account here; settings sync is tested).
- A real provider outage (simulated in E2E by closing the WebSocket and aborting the market API).
- Refresh-to-live through the touch long-press menu (same code path; the long-press menu itself is tested).
- Two-finger pinch (implemented; Playwright cannot synthesise a reliable two-finger gesture) and entering
  fullscreen (headless Chromium).
- **A real Vercel deployment and a real Turso cloud database** (no accounts used; Turso mode tested against a local
  libSQL file with the same client). Run `VERCEL_DEPLOYMENT_HINGLISH.md` §9 after deploying.
- The **interactive hidden password prompts** of `npm run auth:setup` and `npm run providers:check`: only the
  non-interactive paths (piped stdin / `DEVX_USERNAME` + `DEVX_PASSWORD`) were run; this session has no interactive
  terminal. (`auth:setup` is optional now; normal sign-in needs no prompt.)
- Your real `.env.local` sign-in end to end: not signed in with your real password (it is never read by the tests);
  the same code path is tested with the test-only owner.
- Binance reconnect gap refetch against a real network outage (unit-tested with a fake socket).
