# Known limitations

Everything listed here is either an external constraint (free-tier data, regional eligibility, licensing) or a
feature that is not implemented in this build. Nothing below is presented as working in the app.

## 1. Market data (free-tier reality)

| Area | Limitation |
|---|---|
| Commodity **futures** (COMEX/NYMEX/ICE/CBOT) | No free licensed feed exists → no futures contracts, no expiry/rollover/OI for commodities. Spot, CFD and reference series are offered instead and labelled. |
| Real-time gold/silver/oil/gas/agri | Gold, silver, platinum, palladium, WTI/Brent/natural gas and base metals: **BiQuote** (keyless, live broker CFD) or **OANDA practice CFDs** (if OANDA serves your country/division). Agriculture: OANDA only. Without both: Alpha Vantage end-of-day (HISTORICAL). |
| Twelve Data Basic | Commodities market data is **not** on the free plan, so gold/silver are never requested with a Basic key (a paid Grow+ plan is used only after Settings → Test connection reported it). They then show **UNAVAILABLE** (`PROVIDER_NOT_SUPPORTED`) with the providers that can serve them (OANDA practice, or Alpha Vantage end-of-day). An unknown or unreadable recorded plan is treated as Basic. 8 credits/min and 800/day: the app shares one request per symbol, caches candles for just under one bar and quotes for 50 s, polls TD quotes once a minute, keeps 2 credits/min for opening charts and stops until the reset after a 429. With many TD symbols open (e.g. the Markets page's whole forex list) quotes refresh in turns and show **DELAYED** in between. A key shared with another app splits the same 8/min: the app reads `api-credits-left` and stops when the provider says 0, but the other app's requests still use credits. WebSocket is an 8-symbol trial and is not used. |
| Alpha Vantage free | 25 requests/day; FX intraday is premium; energy/agri series are single daily or monthly values (no OHLC, no volume). |
| Frankfurter (ECB) | One fixing per business day; no bid/ask, no intraday. |
| Heating oil, cocoa | DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS. |
| Platinum, palladium | OANDA or BiQuote CFDs. |
| BiQuote | Public MT5 **broker CFD** quotes from one feed, not exchange or futures prices. There is no key and no SLA, so availability depends on BiQuote. Volume is **tick volume**. History is limited to BiQuote's rolling windows (300×1m ≈ 5 h, 288×5m, 192×15m/30m, 168×1h, 180×4h, 500×1d). The live hub needs WebSockets to biquote.io: behind a proxy or firewall that blocks them, charts poll REST every 30 s and show "stream connecting…". USD/INR is not taken from BiQuote (unreliable `hasData`, ~1.5 % spread). Base-metal units (USD per tonne) are inferred, because BiQuote does not state them. |
| OANDA eligibility | Depends on country of residence; India eligibility could not be verified from official pages. Not bypassed. |
| Provider keys verified? | **Twelve Data: tested with the real key saved in Settings** (2026-12-07, Basic plan, see TESTING_REPORT §3.7). OANDA and Alpha Vantage are **NOT TESTED with a real key/account** (none was supplied). What *was* verified live (2026-12-06): each provider's rejection of a fake key reaches the app as AUTHENTICATION FAILED (Twelve Data HTTP 401, OANDA practice HTTP 401), through `.env.local` and through Settings. Run `npm run providers:check` after adding your key. |
| Alpha Vantage keys | The free endpoints return data for **any** non-empty key (live test 2026-12-06), so no free call can prove a key is genuine. Test reports CONNECTED with "key cannot be verified"; a mistyped key only shows up as a different daily quota. |
| Coinbase / Kraken | REST polling (≈10 s), not WebSocket streaming in this build (both offer public WebSockets; not integrated). |
| FX volume | Tick volume (OANDA, BiQuote) or none; labelled — never shown as centralised volume. |
| Volume profile | Visible-range profile only; needs real volume (hidden for reference series). No fixed-range or session profile. |
| Redistribution | Personal use only. No provider licence permits public redistribution on the free tiers. |
| Binance access | Works from this PC (2026-12-01). Binance is geo-blocked in some countries; its public REST API is commonly reported to refuse US addresses (HTTP 451). Candles are fetched by the server, so on Vercel the Functions region matters: `vercel.json` pins it to Mumbai (`bom1`). Not verified on a real Vercel deployment. |

## 2. Charting & drawings

- Kagi / Point & Figure, footprint / order-flow: not implemented.
- Chart **comparison** (overlaying a second symbol): not implemented.
- **Candlestick pattern detection** (auto-labelled hammer/engulfing…): not implemented. Manual pattern drawing
  tools (Elliott, ABCD, H&S) are available.
- Multi-timeframe EMA inside one chart (e.g. 4H EMA on a 15m chart): not implemented — use a second chart slot.
- Drawing-based alerts (alert when price crosses a trendline): not implemented.
- Timezone selection: chart uses the browser's local timezone; `settings.timezone` exists but no UI to change it.
- Renko/range/line-break are derived (flagged non-executable).
- Touch: drawing works with tap-points; brush/highlighter need drag; tested in Playwright Pixel 7 emulation, not
  on a physical phone. Long-press menu and one-finger pan are covered by E2E; two-finger pinch is implemented but
  only checked by hand (Playwright cannot synthesise a reliable two-finger gesture).
- The toolbar has **45 drawing tools + cursor + crosshair (47 entries)** — not 55. Every one of the 45 is covered by
  the auto-exit E2E test (create → cursor → pan → select → move).
- **Global EMA profile**: only EMAs are global (as requested); RSI, MACD and the other studies stay per chart. A
  per-chart EMA exception (e.g. a different EMA set on one chart) is not possible by design. EMA values on gold and
  forex intraday charts could not be checked against real data here (no free key / OANDA account on this PC); the
  settings sync to those charts is tested.
- **EMA migration**: per-chart EMAs of charts that were not open in the saved layout are not merged automatically;
  they are recorded in `emaProfile.migration.legacy` (shown as a note in the EMA editor) and can be re-added by hand.
- **Refresh chart → live**: only as live as the source. HISTORICAL / end-of-day sources (ECB, Alpha Vantage daily)
  jump to the newest available candle and say so ("Go to latest · HISTORICAL"); they never show LIVE. A real
  provider outage was simulated in E2E (WebSocket closed + market API aborted), not observed.
- Undo/redo history lives in memory for the session (per chart, kept across symbol/timeframe switches); it is not
  stored in SQLite, so a reload starts with an empty history (the drawings themselves are stored).
- Zoom / scroll / price-scale state is remembered for the 60 most recently used charts (instrument × timeframe).
- Zooming out with the wheel is anchored at the pointer, so it can leave empty space to the right of the latest bar
  (as in TradingView); "Go to real-time" / End or "Reset chart view" puts the latest bar back at the right edge.
- Loading older candles while panning depends on the provider's history depth (Binance: deep; ECB / Alpha Vantage
  daily series: what the free endpoint returns). At most 8,000 bars are kept per chart.
- Tablets (768–1023 px): the right panel opens as an overlay drawer; its width is resizable only on desktop
  (≥ 1024 px). The bottom panel is resizable from 768 px.
- The context-menu **Fullscreen** item is present and keyboard reachable, but entering fullscreen is not asserted in
  E2E (headless Chromium does not change the window).

## 3. Alerts & notifications

- The worker runs inside the DEVXTRADES Node process: **paused** when the process stops or Windows sleeps; nothing
  runs while the PC is off.
- **On Vercel** there is no long-running process: alerts are checked by the open browser, and by
  `/api/cron/alerts` only when a scheduler calls it. Vercel Cron on Hobby runs at most **once a day**, so frequent
  checks with the browser closed need an external free scheduler (or Vercel Pro, which is paid and not configured).
  No scheduler is set up by this project.
- Web Push requires `npm run vapid` and a secure origin (`localhost` works; phones on LAN need HTTPS, which a
  Vercel deployment provides).
- Email / webhook / Telegram delivery: not implemented.
- Alert timeframes on end-of-day sources evaluate on daily bars only.

## 4. Paper trading & backtesting

- Paper: no leverage/margin enforcement, liquidation, funding/swap accrual, partial closes or OCO.
- Backtest P&L is in quote-currency units: no forex pip-value conversion into the account currency, no lot-size
  rounding, no swap, no perpetual funding, no futures contract multipliers/rollover, no partial fills,
  no multi-symbol portfolio, no walk-forward optimisation. (The **long/short drawing tool** and risk calculator do
  show pips and lots.)

## 5. Other modules

- Economic calendar: **unavailable**. Twelve Data's `/economic_calendar` returns 404 (checked 2026-12-06) and no other free,
  documented calendar API was found; the panel says so and shows no events (none are invented).
- News: not implemented (Alpha Vantage `NEWS_SENTIMENT` is premium).
- Pine-like scripting: not implemented.

## 6. Configuration (`.env.local`)

- `.env.local` is read when the server **starts**: after editing it, restart (Ctrl+C, `npm run dev`). Settings changes
  apply immediately.
- `PORT` and `NODE_ENV` are not read from `.env.local`: the npm scripts use port 3000 and set `NODE_ENV` themselves.
  Another port needs `npx next dev|start -H 127.0.0.1 -p <port>` (and `APP_URL` for `providers:check`).
- A value in `.env.local` cannot be edited or removed from the Settings page (it says "Configured through .env.local");
  **Remove saved key** only deletes the encrypted Settings copy.
- `npm run providers:check` needs the app running (it tests through the app, so it sees exactly the app's
  configuration and free-tier budgets); `npm run env:check` works offline but does not contact providers.
- Changing `APP_ENCRYPTION_KEY` makes keys saved in Settings unreadable (detected and reported at startup and by
  `env:check`; nothing is deleted). Keys in `.env.local` are unaffected.
- No email notifications, so no SMTP variables.

## 7. Platform

- iPhone "Add to Home Screen" and Android install need HTTPS from the phone's point of view; this local setup
  serves plain HTTP on 127.0.0.1 (a Vercel deployment serves HTTPS). Windows desktop install (Chrome/Edge) works on
  `http://localhost`.
- **Single owner** by design: one username + password, no sign-up, no roles, no second user, no password-reset email
  (edit `AUTH_PASSWORD` in `.env.local` / Vercel and restart). No two-factor authentication.
- `AUTH_PASSWORD` sits in plain text in `.env.local` (git-ignored, server-only) and in Vercel's encrypted env vars; it
  is never sent to the browser, logged or stored in the database. Anyone who can read that file can sign in — keep
  the PC account private. To keep only a hash on disk, use the optional `npm run auth:setup` (`AUTH_PASSWORD_HASH`).
- The sign-in lockout has a global counter (4× the per-address limit): an attacker using many addresses can keep
  the owner out for the lockout period (default 15 min); they still cannot guess the password.
- Browsers tested: **Chromium only** (Playwright desktop Chrome 1440×900, Pixel 7 emulation and the 10 responsive
  viewports). Microsoft Edge uses the same engine but was not run separately; Safari / iPhone Home-Screen PWA, Firefox
  and installed Android / desktop PWAs were not tested on real devices.
- Sessions are per host: signing in on `<project>.vercel.app` and on a custom domain are separate sessions.
- "Remember this device" is a cookie in one browser profile. Another browser, profile, private window or clearing
  cookies needs a new sign-in (no device fingerprinting by design).

## 8. Vercel / Turso deployment

- **No real Vercel deployment has been made or tested.** What was verified locally: production build, Turso mode
  against a local libSQL file (`file:` URL, the same `@libsql/client` code path), `VERCEL=1` without Turso refusing
  with a clear error and no file, cron secret handling, service worker never caching private pages. A real
  `libsql://` Turso database, Vercel's runtime, region and environment variables are **not tested**.
- File backups (Settings → Data & backup → Create backup / Restore) are unavailable in Turso mode (no disk); use
  `npm run db:turso -- export`, Settings → Export JSON or Turso's point-in-time restore (Free: 1 day).
- Turso Free blocks the database (no overage billing) when a monthly quota is exceeded (500 M rows read, 10 M rows
  written, 5 GB) until the next month or an upgrade. Normal personal use stays far below.
- Vercel Hobby runtime logs are kept 1 hour.
- Migrations are never applied automatically to Turso: after an update with a new migration the app answers
  `DB_SCHEMA_OUTDATED` until `npm run db:turso -- migrate` has run.
- Preview deployments get no database unless you configure a separate Turso database for them.
- The Next.js dev server's offline mode is not representative; offline behaviour is tested against the
  production build (`npm run build && npm start`).
