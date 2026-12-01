# MarketPulse

A trading-terminal style Progressive Web App for **Forex, Cryptocurrency and Commodities** analysis.
TradingView-inspired charting, an EMA-first indicator engine, ~40 indicators, a real drawing engine,
watchlists, screeners, alerts, strategy backtesting, paper trading, a trade journal and a
provider-provenance dashboard.

> **Scope:** analysis + paper trading only. There is **no real-money order execution**, no stock/equity/options
> modules, and no synthetic price is ever presented as live.

---

## Quick start (Windows 11 · PowerShell)

```powershell
# from the project folder (E:\trade-a2)
npm install
Copy-Item .env.example .env.local     # optional: defaults already work
npm run dev
```

Open <http://localhost:3000>.

Out of the box you get **real, keyless crypto data**:

| Provider | Asset class | Key needed | Transport |
|---|---|---|---|
| Binance Spot | crypto | no | REST + browser WebSocket |
| Binance USDⓈ-M Futures | crypto perpetuals | no | REST + browser WebSocket |
| Coinbase Exchange | crypto | no | REST (polled) |
| Kraken | crypto | no | REST (polled) |
| OANDA v20 | forex + commodity CFDs | **yes** | REST (polled) |
| Twelve Data | forex + commodities + calendar | **yes** | REST (polled) |
| Demo simulator | all | no | deterministic synthetic, always badged |

Forex and commodities show a clear **NOT CONFIGURED** state until you add OANDA or Twelve Data
credentials — or switch the top-bar toggle to **DEMO** (simulated data, never mixed with live).

## Scripts

```powershell
npm run dev        # Next.js dev server (Turbopack)
npm run build      # production build
npm start          # serve the production build
npm run typecheck  # tsc --noEmit (strict)
npm run lint       # ESLint (next/core-web-vitals + typescript)
npm test           # Vitest unit suite (indicators, risk, paper, backtest)
npm run test:e2e   # Playwright end-to-end (needs a browser: npx playwright install chromium)
npm run verify     # typecheck + unit tests
```

With a dev server already running:

```powershell
$env:BASE_URL="http://localhost:3000"; npm run test:e2e
```

## What is implemented

- **Charting:** canvas engine written for this project — candles, hollow candles, OHLC bars, line, area,
  baseline, Heikin Ashi, Renko, range bars and line break. Zoom, pan, crosshair, log/percent scales,
  volume pane, multi-pane indicators, session overlay, volume profile (POC/VAH/VAL), PNG export, fullscreen,
  1/2/4 chart layouts with synced crosshair.
- **EMA first:** EMA 9/20/50/100/200 presets plus arbitrary lengths, source selection
  (open/high/low/close/HL2/HLC3/OHLC4), custom colours, widths and dashed styles, live recalculation,
  multi-timeframe use, crossover/screener/backtest/alert integration.
- **Indicators:** EMA, SMA, WMA, VWMA, HMA, RMA, DEMA, TEMA, MA ribbon, Supertrend, Ichimoku, ADX/DMI,
  Aroon, PSAR, Donchian, RSI, MACD, Stochastic, Stoch RSI, CCI, ROC, Momentum, Williams %R, ATR,
  Bollinger, Keltner, StDev, historical volatility, average range, Volume, VWAP, Anchored VWAP, OBV, MFI,
  Chaikin MF, A/D, volume oscillator, pivots, Fibonacci levels, previous day/week high-low.
- **Drawings:** horizontal/vertical lines, trendline, ray, extended line, horizontal ray, arrow, rectangle,
  ellipse, triangle, parallel channel, Fib retracement/extension/fan, brush, text, price label, measure,
  long/short position tools with R:R and position sizing. Select, drag, resize handles, recolour, lock, hide,
  duplicate, delete, undo-less persistence per instrument+timeframe.
- **Markets:** 18 forex pairs, 45 crypto instruments (Binance spot/perps, Coinbase, Kraken kept as separate
  instruments), 16 commodity reference instruments with pip/tick/contract metadata.
- **Trading workflow:** watchlists, three-market screener with saved templates, client-side alert engine,
  strategy backtester (no look-ahead), paper trading with fees/slippage/stops/targets, risk & lot calculator,
  trade journal with paper-trade import.
- **PWA:** manifest with maskable icons, custom service worker (offline shell, never caches `/api` prices),
  install prompt, update handling, offline banner, localStorage persistence.

## What is **not** implemented

See [`KNOWN_LIMITATIONS.md`](./KNOWN_LIMITATIONS.md) for the full list. Headlines:

- no PostgreSQL/Redis/BullMQ/worker processes — user data lives in the browser (single-user tool);
- no authentication or multi-user isolation;
- no server-side WebSocket gateway (the browser connects straight to Binance public streams);
- no Web Push/email/webhook alert delivery (alerts evaluate every 20s while the app is open);
- no Gann/Elliott/pattern drawing tools, Kagi/P&F charts, footprint charts, session volume profile;
- no trade execution of any kind.

## Project layout

```text
src/
  app/                 Next.js App Router pages + /api/v1 route handlers
  components/          workspace, chart, panels, markets, screener, status UI
  hooks/               market series (WS + polling), quotes, status, alert engine
  lib/
    market/            instrument catalogue, timeframes, sessions, types
    providers/         Binance spot/futures, Coinbase, Kraken, OANDA, Twelve Data, demo
    indicators/        math + indicator registry
    chart/             canvas engine, converters, drawings model
    backtest/          event-driven strategy tester
    alerts/            condition model + evaluation
    screener/          snapshot + template matching
    paper/             virtual account/orders/positions
    risk/              pips, lot sizing, R:R, costs
public/                manifest, service worker, icons
e2e/                   Playwright suites
docs are in the repository root: ARCHITECTURE, API_DOCUMENTATION, PROVIDER_SETUP, …
```

## Documentation index

| File | Contents |
|---|---|
| `ARCHITECTURE.md` | module map, data flow, chart/indicator engine design, state model |
| `API_DOCUMENTATION.md` | every implemented REST endpoint with examples |
| `PROVIDER_SETUP.md` | per-provider capability matrix and click-by-click key setup |
| `ENVIRONMENT_SETUP.md` | env vars, validation, troubleshooting auth failures |
| `TESTING_REPORT.md` | actual commands and results from this build |
| `DEPLOYMENT.md` | VPS + Docker + Caddy deployment, backups, updates |
| `KNOWN_LIMITATIONS.md` | honest list of gaps and why |
| `PROJECT_STATUS.md` | phase-by-phase status |
| `IMPLEMENTATION_CHECKLIST.md` | every advertised feature with its real status |
| `public/openapi.yaml` | OpenAPI 3.1 description of the REST surface |

## Licensing note

No market-data provider in this build has verified public-redistribution rights. Binance/Coinbase/Kraken
public endpoints are used for personal analysis; OANDA and Twelve Data terms depend on your own subscription.
Run MarketPulse privately unless you have confirmed display/redistribution licences.