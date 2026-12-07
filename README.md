# DEVXTRADES

Personal, free-first trading-analysis terminal for **Forex, Crypto and Commodities** — a TradingView-style
workspace (left drawing toolbar, top chart toolbar, right watchlist, bottom panels) running locally on Windows as
a PWA, or on Vercel with a free Turso database. One owner account (`AUTH_USERNAME` + `AUTH_PASSWORD` written in `.env.local`),
**no Docker, no Redis, no PostgreSQL, no self-hosted database server**.

> Analysis + paper trading only. No real-money order execution. No stocks/ETFs/options. Prices are never faked:
> every quote and chart shows its provider, price type and status (LIVE · DELAYED · HISTORICAL · STALE · DEMO ·
> NOT CONFIGURED · RATE LIMITED · DISCONNECTED).

## Quick start (Windows 11 · PowerShell)

```powershell
cd E:\trade-a2
npm install
npm run dev
```

Then put your sign-in in `.env.local` and restart (`Ctrl+C`, `npm run dev`) — no command needed:

```
AUTH_USERNAME=ramkumar
AUTH_PASSWORD=your-own-password-10-plus-characters
AUTH_SESSION_SECRET=
```

(`AUTH_SESSION_SECRET` left empty is filled with a random value by `npm run dev`.) Open <http://localhost:3000> and
sign in. Until those are set, the app shows a setup notice and nobody can sign in
([`AUTH_SETUP_HINGLISH.md`](./AUTH_SETUP_HINGLISH.md)). The first run creates `.env.local` from `.env.example` (with a random encryption key;
an existing file or key is never replaced) and `data/devxtrades.db`. Crypto works immediately (keyless Binance /
Coinbase / Kraken); forex daily charts work keyless via ECB reference rates.

Optional free keys (OANDA Practice, Twelve Data, Alpha Vantage) go **either** into `.env.local` **or** into
**Settings → Data Providers** (stored encrypted); `.env.local` wins when both exist and Settings shows which source is
used. Then:

```powershell
npm run env:check          # validate .env.local (never prints secrets)
npm run providers:check    # test every enabled provider through the running app
```

Guides: [`ENV_SETUP_HINGLISH.md`](./ENV_SETUP_HINGLISH.md) (beginner, Hinglish) ·
[`FREE_PROVIDER_SETUP.md`](./FREE_PROVIDER_SETUP.md) (signups, limits, Hinglish) ·
[`ENVIRONMENT_SETUP.md`](./ENVIRONMENT_SETUP.md) (every variable).

Daily use (production build, faster):

```powershell
npm run build
npm start
```

or simply `.\devxtrades.ps1` (installs, builds once, starts, opens the browser).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on http://localhost:3000 (bound to 127.0.0.1) |
| `npm run dev:lan` | Dev server reachable from other devices on your Wi-Fi |
| `npm run build` / `npm start` | Production build / serve (127.0.0.1:3000) |
| `npm run typecheck` | TypeScript strict check |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests |
| `npm run test:e2e` | Playwright E2E on a production build with an isolated test DB; your `.env.local` values are not used (every documented variable starts empty) and the file is never written (`npx playwright install chromium` once) |
| `npm run db:migrate` | Apply SQLite migrations (also automatic on start) |
| `npm run db:backup` | Consistent backup into `data/backups/` |
| `npm run auth:setup` | **Optional** (not needed when `AUTH_PASSWORD` is in `.env.local`): stores a scrypt hash (`AUTH_PASSWORD_HASH`) instead of the plain password; refuses to run while `AUTH_PASSWORD` is set (`-- --show` prints the AUTH_ lines for Vercel, `-- --rotate-secret` signs every device out) |
| `npm run db:turso -- <cmd>` | Turso (cloud) database: `verify`, `migrate`, `push` (copy local data up; your local file is only read), `export [file]`, `import <file>` — see [`VERCEL_DEPLOYMENT_HINGLISH.md`](./VERCEL_DEPLOYMENT_HINGLISH.md) |
| `npm run vapid` | Generate Web Push keys into `.env.local` |
| `npm run setup` | Create `.env.local` (from `.env.example`) / `data/` if missing; never overwrites (runs automatically before dev/build/start) |
| `npm run env:check` | Validate `.env.local`, encryption key (incl. that it decrypts saved keys), database, provider flags/sources; prints no secrets |
| `npm run providers:check` | Signs in (asks for your password, hidden; signs out again) and tests every enabled provider through the running app: CONNECTED / NOT CONFIGURED / AUTHENTICATION FAILED / RATE LIMITED / DATA UNAVAILABLE / PROVIDER DISCONNECTED (`--public-only`, `--only=…`, `--url=…`) |

## What you get

- **Chart engine** (custom canvas): candles, hollow, OHLC bars, line, area, baseline, Heikin Ashi, Renko, range
  bars, line break; linear/log/percent scale; zoom/pan/pinch; crosshair; volume + indicator panes; 1/2/4-chart
  layouts with crosshair/interval sync; PNG export; fullscreen; session overlay; visible-range volume profile
  (POC/VAH/VAL). Timeframes 1s → 1M — each is enabled only when the source has it natively or it can be
  aggregated exactly from a finer native interval.
- **Chart interaction** (TradingView-style): wheel on the chart = time zoom at the pointer; wheel / drag on the
  **right price axis** = price zoom of that pane only (double-click the axis or the AUTO corner = auto scale);
  drag the time axis = time zoom; drag the line between panes to resize Volume / RSI / MACD; pan into history loads
  older bars; auto-follow only while the latest bar is visible, otherwise a labelled **Go to real-time** button
  (End; it shows "Go to latest · STALE/DISCONNECTED…" when the feed is not live).
  Hover controls: zoom −/+, fit, auto scale, reset (Alt+R), scroll to latest bar. **Right-click menu** (long-press on
  touch): **Refresh chart** (fetches the latest candles + quote, jumps to the newest candle at the same zoom and
  resumes live auto-follow; never claims LIVE when the feed is down), Reload application, reset / auto scale /
  fit / zoom, go to real-time, add alert / horizontal / vertical line at the clicked price, remove all drawings / indicators, chart settings, fullscreen — keyboard operable.
  Drawing tools **return to the cursor** after each object (or stay active: Settings → Chart & theme). Esc or
  right-click cancels an unfinished drawing.
- **Owner sign-in**: one username + password from `.env.local` / Vercel env (scrypt hash, never the password);
  HttpOnly session cookie (`__Host-` + Secure on HTTPS), SameSite=Lax, CSRF token on every change, "Remember this
  device" for 30 days (survives restarts and redeploys), lockout after 5 failed sign-ins (stored in the database),
  safe redirects. **Settings → Security**: signed-in devices, sign out this device / one device / all devices. Every
  API route checks the session on the server; only the sign-in page, health check, static and PWA files are public.
- **12 colour themes** (Midnight, Graphite, Nord, Dracula, Monokai, Solarized, Ocean, Forest, Emerald, Amber, Rose,
  Violet), each dark + light, plus System mode: Settings → Appearance (live previews, hover to preview, Apply /
  Cancel) or the palette button in the top bar. Switches instantly without reload; the chart canvas follows; zoom,
  layout, EMA and drawing colours are kept ([`THEME_GUIDE.md`](./THEME_GUIDE.md)).
- **Responsive**: 1920×1080 down to 360×800 phones and phone landscape — bottom navigation and sheets on phones, no
  horizontal scrolling (checked by Playwright at 10 viewports).
- **Workspace**: resizable + collapsible right panel (watchlist / order book splitter), bottom panel height per tab,
  draggable split in 2- and 4-chart layouts; Dark / Light / System theme. Panel sizes, zoom, visible range, price
  scale, drawings, indicators, theme and drawing behaviour are restored after reload or restart.
- **Global EMA profile**: one EMA set for every chart (any instrument, timeframe, 1/2/4-chart layout). Add,
  edit (length 1–1000, source, colour, width, style), hide or remove an EMA on any chart and every chart updates;
  duplicates (same length + source) are refused. Only the settings are shared: each chart computes the values from
  its own candles. Defaults EMA 9/20/50/100/200; saved in SQLite (`emaProfile`), EMA templates ("Save EMA set").
  Older per-chart EMAs are merged once by a documented rule ([GLOBAL_EMA_REPORT.md](./GLOBAL_EMA_REPORT.md)).
- **Indicators**: indicator templates and chart templates; 41 studies in total (SMA, WMA, VWMA, HMA, RMA, DEMA, TEMA,
  Supertrend, Ichimoku, ADX/DMI, Aroon, PSAR, Donchian, RSI, MACD, Stoch, StochRSI, CCI, ROC, Momentum,
  Williams %R, ATR, Bollinger, Keltner, HV, StdDev, VWAP, anchored VWAP, OBV, MFI, CMF, A/D, Volume Osc, pivots,
  fib levels, prev day/week H/L…), per chart. EMA and RSI are verified against published StockCharts reference values.
- **47 drawing tools** in a TradingView-style left toolbar: lines (trend, ray, extended, H/V line, H-ray, H/V
  segment, arrow), shapes (rectangle, circle, ellipse, triangle, polygon, polyline, arc), channels (parallel,
  price channel, regression ±2σ, pitchfork), Fibonacci (retracement, extension, trend-based extension, speed fan,
  arcs, time zones, channel), Gann (fan, box, square), patterns (Elliott 12345 / ABC, ABCD with ratios, head &
  shoulders with neckline), annotation (text, note, callout, price label, brush, highlighter, path), measure
  (price range, date range, date & price range, bars pattern), long/short position (entry, SL, TP, R:R, risk %,
  size in units/lots, pips, est. P/L). Magnet (OHLC snap), lock/hide all, object tree, per-object
  lock/hide/duplicate/delete, **undo/redo (Ctrl+Z / Ctrl+Y)**, saved to SQLite.
- **Markets**: 20 forex pairs (incl. USD/INR), 59 crypto instruments (Binance spot, USDⓈ-M and COIN-M perpetuals
  with funding + open interest, Coinbase, Kraken — never merged), 28 commodity instruments (spot, CFD and
  reference series kept separate; no futures contracts because no free licensed feed exists).
- **Live gold, silver, oil and forex without any key**: BiQuote (public MT5 broker CFD feed). History loads over
  REST, then a SignalR stream moves the open bar tick by tick and replaces each closed 1m…1D bar with BiQuote's own.
  It reconnects automatically. The badge says CLOSED / STALE instead of LIVE when the market is closed or ticks stop
  ([BIQUOTE_INTEGRATION_REPORT.md](./BIQUOTE_INTEGRATION_REPORT.md)).
- **Settings → Data Providers**: provider cards grouped Crypto / Forex / Commodity with free/paid classification,
  configuration source (**Configured through .env.local** / Encrypted app settings / Public API · no key),
  masked key inputs, environment, Test connection (works on unsaved values), Save, Remove saved key (with
  confirmation), status, last update and rate-limit usage. Calendar / News are shown as unavailable.
- **Alerts** evaluated by a **server-side worker** every 30 s (price, EMA/SMA crossovers, RSI, MACD, any indicator
  plot, AND/OR groups, cooldown, expiry, duplicate prevention, history). Optional Web Push.
- Watchlists, screener, paper trading, strategy tester, journal, status page. (Economic calendar: unavailable — no free API; see `KNOWN_LIMITATIONS.md`.)
- **PWA**: installable, offline shell, update prompt, offline/stale banners; cached prices are never shown as live.
- **Database**: local SQLite file on your PC, or Turso (libSQL, free tier) on Vercel — same code path, explicit
  `DATABASE_MODE`; on Vercel without Turso the app shows a clear error instead of using a temporary file.
- **Local data**: one SQLite file — workspace, drawings, templates, alerts, paper account, journal, encrypted
  provider keys; backup/restore, JSON export/import, reset with confirmation (Settings → Data & backup).

## Documentation

| File | Contents |
|---|---|
| [`AUTH_SETUP_HINGLISH.md`](./AUTH_SETUP_HINGLISH.md) | Hinglish: owner username/password, remember device, sign out, lockout, password change |
| [`VERCEL_DEPLOYMENT_HINGLISH.md`](./VERCEL_DEPLOYMENT_HINGLISH.md) | Hinglish: GitHub → Turso → Vercel, env vars, data migration, domain, updates, rollback, restore |
| [`THEME_GUIDE.md`](./THEME_GUIDE.md) | The 12 themes, modes, how switching works, how to add a theme |
| [`PRODUCTION_READINESS_REPORT.md`](./PRODUCTION_READINESS_REPORT.md) | What was verified for production, screenshots, what is NOT verified |
| [`ENV_SETUP_HINGLISH.md`](./ENV_SETUP_HINGLISH.md) | Hinglish beginner guide: `.env.local` on Windows 11 / VS Code / PowerShell |
| [`FREE_PROVIDER_SETUP.md`](./FREE_PROVIDER_SETUP.md) | Hinglish: free signups, which key goes in which variable, limits |
| [`FREE_API_RESEARCH.md`](./FREE_API_RESEARCH.md) | Verified free-tier facts, links, live probe log |
| [`ENVIRONMENT_SETUP.md`](./ENVIRONMENT_SETUP.md) | Install, every env variable + precedence, env:check / providers:check, autostart, backups |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | How it works; how to add instruments/providers/indicators/tools |
| [`API_DOCUMENTATION.md`](./API_DOCUMENTATION.md) | Local REST API |
| [`IMPLEMENTATION_CHECKLIST.md`](./IMPLEMENTATION_CHECKLIST.md) | Feature-by-feature status |
| [`PROJECT_STATUS.md`](./PROJECT_STATUS.md) | Phase status + what changed |
| [`TESTING_REPORT.md`](./TESTING_REPORT.md) | Exact test results |
| [`FINAL_POLISH_REPORT.md`](./FINAL_POLISH_REPORT.md) | Hinglish: chart-interaction polish, tests, before/after screenshots |
| [`GLOBAL_EMA_REPORT.md`](./GLOBAL_EMA_REPORT.md) | Hinglish: global EMA profile, sync, migration rule, tests |
| [`REFRESH_TO_LIVE_REPORT.md`](./REFRESH_TO_LIVE_REPORT.md) | Hinglish: Refresh chart → live, Go to real-time, disconnected feed |
| [`BIQUOTE_INTEGRATION_REPORT.md`](./BIQUOTE_INTEGRATION_REPORT.md) | BiQuote: verified API behaviour, symbols, live stream design, status rules, tests |
| [`KNOWN_LIMITATIONS.md`](./KNOWN_LIMITATIONS.md) | Everything that is not available or not done |

## Requirements

Windows 11, **Node.js 22.13+** (built-in `node:sqlite`; tested on Node 24.22), npm. No other software.
Optional cloud: a GitHub account, Vercel Hobby (free) and Turso Free (no credit card required — turso.tech/pricing,
checked 2026-12-07).
