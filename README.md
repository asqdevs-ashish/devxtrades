# DEVXTRADES

Personal, free-first trading-analysis terminal for **Forex, Crypto and Commodities** — a TradingView-style
workspace (left drawing toolbar, top chart toolbar, right watchlist, bottom panels) running locally on Windows as
a PWA. Single user, local SQLite, **no Docker, no Redis, no PostgreSQL, no cloud**.

> Analysis + paper trading only. No real-money order execution. No stocks/ETFs/options. Prices are never faked:
> every quote and chart shows its provider, price type and status (LIVE · DELAYED · HISTORICAL · STALE · DEMO ·
> NOT CONFIGURED · RATE LIMITED · DISCONNECTED).

## Quick start (Windows 11 · PowerShell)

```powershell
cd E:\trade-a2
npm install
npm run dev
```

Open <http://localhost:3000>. The first run creates `.env.local` (random encryption key) and
`data/devxtrades.db` automatically. Crypto works immediately (keyless Binance / Coinbase / Kraken); forex daily
charts work keyless via ECB reference rates. Add optional free keys in **Settings → Data Providers** — see
[`FREE_PROVIDER_SETUP.md`](./FREE_PROVIDER_SETUP.md) (Hinglish).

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
| `npm run test:e2e` | Playwright E2E on a production build with an isolated test DB (`npx playwright install chromium` once) |
| `npm run db:migrate` | Apply SQLite migrations (also automatic on start) |
| `npm run db:backup` | Consistent backup into `data/backups/` |
| `npm run vapid` | Generate Web Push keys into `.env.local` |
| `npm run setup` | Create `.env.local` / `data/` if missing (runs automatically before dev/build/start) |

## What you get

- **Chart engine** (custom canvas): candles, hollow, OHLC bars, line, area, baseline, Heikin Ashi, Renko, range
  bars, line break; linear/log/percent scale; zoom/pan/pinch; crosshair; volume + indicator panes; 1/2/4-chart
  layouts with crosshair/interval sync; PNG export; fullscreen; session overlay; visible-range volume profile
  (POC/VAH/VAL). Timeframes 1s → 1M — each is enabled only when the source has it natively or it can be
  aggregated exactly from a finer native interval.
- **EMA-first indicators**: EMA 9/20/50/100/200 by default, any length, colour/width/visibility/source; saved
  indicator (EMA) templates and chart templates; 41 studies in total (SMA, WMA, VWMA, HMA, RMA, DEMA, TEMA,
  Supertrend, Ichimoku, ADX/DMI, Aroon, PSAR, Donchian, RSI, MACD, Stoch, StochRSI, CCI, ROC, Momentum,
  Williams %R, ATR, Bollinger, Keltner, HV, StdDev, VWAP, anchored VWAP, OBV, MFI, CMF, A/D, Volume Osc, pivots,
  fib levels, prev day/week H/L…). EMA and RSI are verified against published StockCharts reference values.
- **47 drawing tools** in a TradingView-style left toolbar: lines (trend, ray, extended, H/V line, H-ray, H/V
  segment, arrow), shapes (rectangle, circle, ellipse, triangle, polygon, polyline, arc), channels (parallel,
  price channel, regression ±2σ, pitchfork), Fibonacci (retracement, extension, trend-based extension, speed fan,
  arcs, time zones, channel), Gann (fan, box, square), patterns (Elliott 12345 / ABC, ABCD with ratios, head &
  shoulders with neckline), annotation (text, note, callout, price label, brush, highlighter, path), measure
  (price range, date range, date & price range, bars pattern), long/short position (entry, SL, TP, R:R, risk %,
  size in units/lots, pips, est. P/L). Magnet (OHLC snap), lock/hide all, object tree, per-object
  lock/hide/duplicate/delete, **undo/redo (Ctrl+Z / Ctrl+Y)**, saved to SQLite.
- **Markets**: 20 forex pairs (incl. USD/INR), 59 crypto instruments (Binance spot, USDⓈ-M and COIN-M perpetuals
  with funding + open interest, Coinbase, Kraken — never merged), 23 commodity instruments (spot, CFD and
  reference series kept separate; no futures contracts because no free licensed feed exists).
- **Settings → Data Providers**: provider cards grouped Crypto / Forex / Commodity / News / Calendar with
  free/paid classification, masked key inputs, environment, Test connection (works on unsaved values), Save,
  Remove, status, data freshness and rate-limit usage.
- **Alerts** evaluated by a **server-side worker** every 30 s (price, EMA/SMA crossovers, RSI, MACD, any indicator
  plot, AND/OR groups, cooldown, expiry, duplicate prevention, history). Optional Web Push.
- Watchlists, screener, paper trading, strategy tester, journal, economic calendar (plan-dependent), status page.
- **PWA**: installable, offline shell, update prompt, offline/stale banners; cached prices are never shown as live.
- **Local data**: one SQLite file — workspace, drawings, templates, alerts, paper account, journal, encrypted
  provider keys; backup/restore, JSON export/import, reset with confirmation (Settings → Data & backup).

## Documentation

| File | Contents |
|---|---|
| [`FREE_PROVIDER_SETUP.md`](./FREE_PROVIDER_SETUP.md) | Hinglish step-by-step key setup |
| [`FREE_API_RESEARCH.md`](./FREE_API_RESEARCH.md) | Verified free-tier facts, links, live probe log |
| [`ENVIRONMENT_SETUP.md`](./ENVIRONMENT_SETUP.md) | Install, env vars, autostart with Task Scheduler, backups |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | How it works; how to add instruments/providers/indicators/tools |
| [`API_DOCUMENTATION.md`](./API_DOCUMENTATION.md) | Local REST API |
| [`IMPLEMENTATION_CHECKLIST.md`](./IMPLEMENTATION_CHECKLIST.md) | Feature-by-feature status |
| [`PROJECT_STATUS.md`](./PROJECT_STATUS.md) | Phase status + what changed |
| [`TESTING_REPORT.md`](./TESTING_REPORT.md) | Exact test results |
| [`KNOWN_LIMITATIONS.md`](./KNOWN_LIMITATIONS.md) | Everything that is not available or not done |

## Requirements

Windows 11, **Node.js 22.13+** (built-in `node:sqlite`; tested on Node 24.22), npm. No other software.
