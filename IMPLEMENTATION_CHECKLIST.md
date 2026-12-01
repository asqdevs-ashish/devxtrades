# Implementation checklist

Honest per-feature ledger. `✓` implemented and exercised · `~` partial (details) · `–` not implemented.

## Markets

| Requirement | Status | Notes |
|---|---|---|
| Forex majors/minors/exotics | ✓ | 18 pairs, pip metadata, sessions |
| Crypto spot | ✓ | Binance, Coinbase, Kraken kept as separate instruments |
| Crypto perpetual futures | ✓ | Binance USDⓈ-M; funding + open interest in quotes |
| Commodities (metals/energy/agri) | ✓ | 16 spot/CFD reference instruments; **no futures contracts** |
| Separate identity per exchange/instrument | ✓ | `crypto:binance:BTCUSDT` ≠ `crypto:coinbase:BTC-USD` |
| Stocks/ETF/options/IPO | – | deliberately absent |

## Market data

| Requirement | Status | Notes |
|---|---|---|
| Binance REST (candles, quote, depth, exchangeInfo) | ✓ | live verified |
| Binance WebSocket (kline, bookTicker) | ✓ | browser stream, reconnect, stale watchdog, 21h rotation |
| Binance Futures adapter | ✓ | public REST + stream |
| Coinbase adapter | ~ | REST only, polled; no WebSocket candles |
| Kraken adapter | ~ | REST only, polled |
| OANDA adapter | ✓ (code) / BLOCKED (key) | 18 FX + commodity CFDs |
| Twelve Data adapter | ✓ (code) / BLOCKED (key) | FX, commodities, calendar |
| DhanHQ MCX | – | placeholder env vars only |
| Provenance on every response | ✓ | provider, symbol, exchange, exchangeTs, receivedAt, status, live |
| Demo mode, clearly badged, never mixed | ✓ | deterministic, `status:"demo"`, `live:false` |
| Stale detection | ~ | UI derives stale from age; no persisted feed-health history |
| Historical candle gap reconciliation | – | no server store to reconcile against |

## Charting

| Requirement | Status |
|---|---|
| Candles, hollow candles, OHLC bars | ✓ |
| Line, area, baseline | ✓ |
| Heikin Ashi | ✓ (derived, flagged) |
| Renko | ✓ (derived, flagged non-executable) |
| Range bars, line break | ✓ (derived, flagged) |
| Kagi, Point & Figure | – |
| Zoom / pan / crosshair / auto-scale / resize | ✓ |
| Linear / log / percent scale | ✓ |
| Volume pane + separate indicator panes | ✓ |
| Session overlay + session high/low marks | ✓ |
| Volume profile (POC / VAH / VAL) | ✓ visible range only; fixed-range and session profiles – |
| Chart screenshot (PNG) | ✓ |
| Fullscreen | ✓ |
| Timezone selection | ~ | times render in the browser timezone; no explicit selector |
| Save/load chart settings | ✓ | persisted per slot in localStorage |
| Named chart templates | – |
| 1 / 2 / 4 chart layouts, synced crosshair | ✓ |
| Timeframe synchronization | ✓ via "Sync interval" toggle |
| Seconds timeframes | ~ 1s native where provider supports; 5/15/30s aggregated from 1m |
| Infinite scroll-back | ✓ within provider page limit; no server archive |

## EMA (primary indicator)

| Requirement | Status |
|---|---|
| Default EMA 9/20/50/100/200 | ✓ |
| Arbitrary lengths | ✓ |
| Enable/disable per line, colours, widths, dashed | ✓ |
| Source selection (O/H/L/C/HL2/HLC3/OHLC4) | ✓ |
| Live + historical recalculation | ✓ (memoised per candle revision) |
| Multi-timeframe EMA | ~ via multiple chart slots, not in one indicator instance |
| Crossover signals on chart | ✓ (markers available through strategy/alerts; no arrow study) |
| EMA crossover alerts | ✓ |
| EMA in screener | ✓ (stack + cross presets) |
| EMA in backtester | ✓ |
| Crosshair EMA values | ✓ legend values follow the hovered bar |
| Reference-value unit tests | ✓ |

## Indicators

| Category | Implemented |
|---|---|
| Moving averages | EMA, SMA, WMA, VWMA, HMA, RMA, DEMA, TEMA, MA Ribbon |
| Trend | Supertrend, Ichimoku, ADX/DMI, Aroon, PSAR, Donchian |
| Momentum | RSI, MACD, Stochastic, Stoch RSI, CCI, ROC, Momentum, Williams %R |
| Volatility | ATR, Bollinger, Keltner, StDev, Historical Volatility, Average Range |
| Volume | Volume, VWAP, Anchored VWAP, OBV, MFI, CMF, A/D, Volume Oscillator |
| Levels | Pivot Points, Fibonacci levels, Previous day/week H/L |
| Search + category filter in UI | ✓ |
| Per-indicator params, style, visibility, persistence | ✓ |
| Alerts on every indicator | ~ price/EMA/SMA/RSI/MACD in the builder; not every study |

## Drawing tools

| Tool | Status |
|---|---|
| Horizontal line, vertical line | ✓ |
| Trendline, ray, extended line, horizontal ray | ✓ |
| Arrow | ✓ |
| Rectangle, ellipse, triangle | ✓ |
| Parallel channel | ✓ |
| Fib retracement, Fib extension, Fib fan | ✓ |
| Brush, text, price label, measure | ✓ |
| Long / short position (entry, SL, TP, R:R, size) | ✓ |
| Vertical/horizontal segment, circle (separate tool), rotated rectangle | – |
| Pitchfork, Gann fan/box/square, Fib time zones/channel, Fib arcs | – |
| Elliott impulse/correction, ABCD, H&S, pattern annotations | – |
| Polyline, polygon, arc | – |
| Select / drag / resize / recolour / lock / hide / duplicate / delete | ✓ |
| Undo / redo | – |
| Touch + stylus input | ✓ (Pointer Events), pinch zoom |
| Persistence per instrument+timeframe | ✓ |

## Workspace / UX

| Requirement | Status |
|---|---|
| Desktop terminal layout (top bar, left tools, right watchlist, bottom panel) | ✓ |
| Tablet collapsible sidebars | ✓ (responsive breakpoints) |
| Mobile bottom nav + bottom sheets for tools/indicators/watchlist | ✓ |
| Dark + light themes | ✓ |
| Symbol search (keyboard `/`) | ✓ |
| Resizable panels | ~ fixed responsive proportions; no drag-resize splitter |
| Toasts, empty states, error states | ✓ |

## Watchlists, screener, alerts

| Requirement | Status |
|---|---|
| Multiple watchlists, rename, delete, reorder | ✓ |
| Add/remove instruments, favourites | ✓ |
| Live price, %, favorite, source label | ✓ |
| Import/export watchlists | – |
| Forex / crypto / commodity screeners | ✓ single screen with market selector |
| Filters: price, %, volume, RSI, EMA stack/cross, MACD, ATR | ✓ |
| Relative volume, exchange, asset class filters | ~ relative volume yes; exchange only via presets |
| AND/OR custom conditions + saved templates | ✓ |
| Alerts: price cross/above/below, % change, EMA cross, RSI, MACD, volume spike, ATR | ✓ |
| Alert cooldown, enable/disable, expiry field, history | ✓ |
| Drawing-level / trendline breakout alerts | – |
| Watchlist-wide alerts | – |
| In-app + browser notifications | ✓ |
| Web Push / email / webhook | – |
| Background evaluation while app closed | – |

## Backtesting

| Requirement | Status |
|---|---|
| Visual strategy builder (EMA/SMA/RSI/MACD/Supertrend/BB/ATR, cross/compare) | ✓ |
| Entry/exit long/short, SL/TP, trailing, position sizing | ✓ |
| Capital, fees, slippage, spread, leverage | ✓ |
| Next-bar-open fills, no look-ahead, stop-first | ✓ (unit-tested) |
| Metrics: net/gross, win rate, PF, max DD, Sharpe, Sortino, expectancy, avg trade, long/short, equity curve | ✓ |
| Daily/monthly performance table | ~ equity curve + per-trade list; no calendar heatmap |
| Forex pip/lot P&L, swap | – (generic quote-currency P&L) |
| Crypto funding costs | – |
| Futures expiry / rollover | – |
| Background worker execution | – (runs in the route/browser) |

## Paper trading & risk

| Requirement | Status |
|---|---|
| Virtual account, balance, reset | ✓ |
| Market / limit / stop orders, SL/TP | ✓ |
| Open/closed positions, trade history, realized + unrealized P&L | ✓ |
| Fees + slippage | ✓ |
| Equity, drawdown | ✓ |
| Leverage/margin, liquidation | – |
| Position size, risk %, R:R, pip value, lot size, contract value calculators | ✓ |
| Journal with paper-trade import | ✓ |
| Trade attachments (images/files) | – |

## Calendar / news

| Requirement | Status |
|---|---|
| Economic calendar UI + API | ✓ (UI and adapter), data BLOCKED on Twelve Data plan |
| No invented events | ✓ |
| Market news | – (no verified provider configured) |

## PWA

| Requirement | Status |
|---|---|
| Manifest, name, theme, display standalone, maskable icons | ✓ |
| Install prompt (Chrome/Edge/Android) | ✓ |
| iOS home-screen meta + icons | ✓ |
| Service worker, offline shell, static asset cache | ✓ |
| Never cache API prices | ✓ (`/api/*` never cached) |
| Update detection + reload prompt | ✓ |
| Offline banner, no stale prices presented as live | ✓ (E2E, including cold offline reload) |
| Push notification handler in SW | ✓ handler only, no server sender |
| Background sync of local changes | – (no server to sync with) |

## Security / ops

| Requirement | Status |
|---|---|
| Secrets server-side only, never bundled | ✓ |
| Security headers | ✓ |
| Auth, sessions, RBAC | – |
| Rate limiting, CSRF, audit logs | – |
| Dockerfile, compose, Caddy, healthcheck | ✓ |
| CI pipeline (GitHub Actions) | – |
| Provider status/monitoring page | ✓ |
| Automated tests | ✓ (37 unit + 20 e2e scenarios) |