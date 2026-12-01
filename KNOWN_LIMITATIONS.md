# Known limitations

This file exists so nothing advertised is implied to work when it does not. Every item is a deliberate scope
decision or a hard external dependency, not a claim of completion.

## 1. Architecture / infrastructure

| Requirement | Status | Reality |
|---|---|---|
| PostgreSQL / TimescaleDB | **not implemented** | No database. Historical candles are fetched on demand from providers. |
| Redis cache / streams | **not implemented** | 4s in-process TTL cache only (per server instance). |
| BullMQ / worker processes | **not implemented** | No background jobs. Backtests and screens run in the browser/route handler. |
| Server-side WebSocket gateway | **not implemented** | Browser connects directly to Binance public streams. |
| Auth (users, sessions, isolation) | **not implemented** | Single-operator tool. Do not expose as multi-tenant. |
| Web Push / email / webhook alerts | **not implemented** | Alerts evaluate client-side every 20s while the app is open. The service worker has a `push` handler ready, but no server sends pushes. |
| Rate limiting / CSRF / audit logs | **not implemented** | No mutating non-local API exists; all user data is client-side. |
| OpenAPI-generated validation | spec only | `public/openapi.yaml` documents the surface; handlers validate manually. |

## 2. Charting

| Requirement | Status |
|---|---|
| Candles, hollow, OHLC bars, line, area, baseline | implemented |
| Heikin Ashi | implemented (derived series, flagged) |
| Renko, range bars, line break | implemented (derived, flagged as non-executable) |
| Kagi, Point & Figure | **not implemented** |
| Footprint / order-flow | **not implemented** (no trade-by-trade feed) |
| Fixed-range volume profile | **partial**: visible-range profile with POC/VAH/VAL is implemented; fixed-range anchoring is not |
| Session volume profile | **not implemented** |
| Bars pattern / date range / price range tools | **partial**: `measure` covers date+price; bars pattern not implemented |
| Custom intervals | **partial**: all listed timeframes exist; 5s/15s/30s are aggregated from 1m when the provider lacks them, so they are not truly 5-second data |
| Undo/redo | **not implemented** (objects can be edited/duplicated/deleted, no history stack) |
| Chart templates | **partial**: indicators/drawings persist per instrument+timeframe; named templates are not implemented |

## 3. Drawing tools

Implemented: horizontal, vertical, trendline, ray, extended line, horizontal ray, arrow, rectangle, ellipse,
triangle, parallel channel, Fib retracement, Fib extension, Fib fan, brush, text, price label, measure,
long/short position, deletion/duplication/lock/hide/recolour/line-style/fill.

**Not implemented:** Gann fan/box/square, Elliott impulse/correction, ABCD, head & shoulders, pattern
annotations, pitchfork variants, rotated rectangle, circle as a separate tool, polyline/polygon/arc,
Fib time zones, Fib channel, cross-line, date-range-only tool, bars-pattern, price-range-only tool.

## 4. Indicators

Implemented (40): EMA, SMA, WMA, VWMA, HMA, RMA, DEMA, TEMA, MA Ribbon, Supertrend, Ichimoku,
ADX/DMI, Aroon, PSAR, Donchian, RSI, MACD, Stochastic, Stochastic RSI, CCI, ROC, Momentum, Williams %R,
ATR, Bollinger, Keltner, StdDev, Historical Volatility, Average Range, Volume, VWAP, Anchored VWAP, OBV,
MFI, CMF, A/D, Volume Oscillator, Pivot Points, Fibonacci Levels, Previous Day H/L, Previous Week H/L.

**Not implemented:** volume profile as a pane study, session-anchored VWAP presets, custom Pine-like
scripting, multi-timeframe indicator requests in a single instance (you can add the same EMA on two chart
slots instead), alerts on every single indicator (alerts support price, EMA/SMA, RSI, MACD and generic
indicator plots exposed in the builder).

## 5. Alerts

Implemented: price comparisons and crossovers, EMA/SMA vs EMA/SMA/price/number, RSI, MACD, AND/OR groups,
cooldown, expiry field, trigger history, in-app toast, browser notification.

Not implemented: drawing-level crossing alerts, trendline breakout, watchlist-wide alerts, webhook/email/push
delivery, server-side evaluation while the app is closed.

## 6. Backtesting

Implemented: declarative builder (EMA/SMA/RSI/MACD/Supertrend/Bollinger/ATR vs price or number),
next-bar-open fills, fees, slippage, spread, leverage, stop/target/trailing, risk-% sizing, cooldown,
metrics and equity curve, synthetic-series warning.

Not implemented: forex lot/pip-aware P&L inside the backtester (it uses generic quote-currency units), swap
financing, funding costs for perpetuals, futures contract multipliers/expiry/rollover, partial fills, margin
calls, multi-symbol portfolios, walk-forward optimisation.

## 7. Paper trading

Implemented: virtual balance, market/limit/stop orders, stop-loss/take-profit, positions/trades, fees and
slippage, reset.

Not implemented: leverage/margin enforcement, liquidation, funding/swap accrual, partial closes, OCO orders,
broker sync (none exists by design).

## 8. Market coverage

- Crypto: 45 instruments across Binance spot/futures, Coinbase and Kraken. `POLUSDT` replaced delisted
  `MATICUSDT`; `TONUSDT` was removed after Binance delisted it. Always verify against `exchangeInfo` before
  adding symbols.
- Forex: 18 pairs. Provider coverage depends on your OANDA/Twelve Data subscription.
- Commodities: 16 spot/CFD reference instruments. **No futures contracts**, no expiry/rollover data, no CME feed.
- Stocks, ETFs, options, indices, NSE/BSE: deliberately absent.

## 9. PWA

Implemented: installable manifest, maskable icons, offline app shell, update prompt, API responses never
cached, offline banner, persisted settings/drawings.

Not implemented: server push notifications, background sync of user data, Web Share Target, file handlers,
named chart templates, true background market service.

## 10. Data rights

No provider licence has been verified for public display or redistribution. Binance/Coinbase/Kraken public
endpoints are used under their public terms for personal analysis; OANDA and Twelve Data depend on your own
plan. Do not run this as a public data service without written permission.