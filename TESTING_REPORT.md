# Testing report

Run on **2026-12-01**, Windows 11, Node 24.22.0, npm 11.19.1, from `E:\trade-a2`. All numbers below are from the
final run of this session; nothing was suppressed or skipped to get a green result (skips are per-device guards,
listed below).

## 1. Summary

| Check | Command | Result |
|---|---|---|
| TypeScript (strict) | `npm run typecheck` | ✅ 0 errors |
| ESLint | `npm run lint` | ✅ 0 errors, 0 warnings |
| Unit tests | `npm test` | ✅ **10 files, 93/93 passed** |
| Production build | `npm run build` | ✅ compiled, 33 routes, no warnings |
| E2E (production build, isolated `data/e2e/e2e-test.db`) | `npm run test:e2e` | ✅ **27 passed, 0 failed, 17 skipped** (desktop 1440×900 + Pixel 7) in 2.1 min |
| Live provider probes | API + WebSocket probes (see §4) | ✅ keyless providers live; key providers BLOCKED on keys |

## 2. Unit tests (93)

| File | Covers |
|---|---|
| `src/lib/indicators/math.test.ts` (17) | SMA, EMA, WMA, RMA, RSI bounds, ATR, Bollinger, ADX trend, Supertrend, VWAP, aggregation |
| `src/lib/indicators/reference.test.ts` (12) | **StockCharts EMA(10) worked example (±0.01)**; EMA 9/20/50/100/200 vs independent oracle on a fixed 600-bar series (1e-9); forming-bar update changes only the last value; EMA stack on uptrend; **StockCharts Wilder RSI(14): 70.53, 66.32, 66.55, 69.41, 66.36, 57.97 (±0.01)**; MACD = EMA12−EMA26, hist = MACD−signal; value area / HVN / LVN; zero-volume profile |
| `src/lib/market/market.test.ts` | timeframe planner (no fake 45m/3h, futures no 1s, exact divisors only, EOD sources), Monday/1st buckets, 45m aggregation OHLCV, live 5s aggregation without double-counted volume, stream descriptors (incl. USD-M split routes, COIN-M volume field), catalogue rules (3 markets only, exchange separation, labelled sources, unique ids) |
| `src/lib/chart/drawings.test.ts` | all mandatory tool types exist, click counts, position maths (EUR/USD 50/150 pips → 0.20 lots, ±100/300), crypto units, zero-stop guard, regression |
| `src/lib/alerts/alerts.test.ts` | crosses above/below fire only on the crossing bar, level conditions, EMA 9 × EMA 20 crossover, cooldown/expiry/disabled |
| `src/lib/providers/providers.test.ts` | Alpha Vantage FX_DAILY parser, single-value commodity series with missing `.`, price-keyed rows |
| `src/server/server.test.ts` | AES-GCM round-trip / fresh IV / wrong key / tamper detection / hints / missing key; credential store (ciphertext only, masked hints, keep-on-empty, environment validation, restart persistence, unsaved test values never written, disable keyless); Twelve Data 9th request/min refused; Alpha Vantage 26th/day refused; state slice diffing, alert table sync; backup → change → restore; export excludes credentials |
| `src/lib/backtest/backtest.test.ts` (6), `src/lib/paper/paper.test.ts`, `src/lib/risk/risk.test.ts` | pre-existing suites, still green |

## 3. End-to-end tests (Playwright, production build)

| Spec | Test | Desktop | Mobile |
|---|---|---|---|
| workspace | live Binance chart paints, LIVE badge, source label, no console errors | ✅ | ✅ |
| workspace | timeframe change persisted to SQLite | ✅ | skip |
| workspace | ECB (USD/INR) disables intraday timeframes, shows HISTORICAL | ✅ | skip |
| workspace | H-line + rectangle + trendline + fib saved → **localStorage wiped → restored from SQLite** | ✅ | skip |
| workspace | Gann fan + pitchfork + long position, **undo removes one, redo restores** | ✅ | skip |
| workspace | indicator dialog adds EMA 200 | ✅ | ✅ |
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

Screenshots: `test-results/screens/*.png` (regenerated on every run).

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

## 5. Not covered by automation

- Real OANDA / Twelve Data / Alpha Vantage accounts (no keys) — use Settings → Test connection.
- Web Push delivery to a real notification centre (needs `npm run vapid` + permission prompt).
- Physical phones/tablets (emulated only).
- Every one of the 47 drawing tools individually (7 representative tools in E2E, catalogue + maths unit-tested,
  others checked visually during development).
