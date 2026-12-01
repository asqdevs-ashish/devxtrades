# Architecture

## 1. Runtime shape

MarketPulse is a **single Next.js 16 application** (App Router, TypeScript strict, Tailwind v4, React 19).

```text
Browser
 ├─ React workspace (client components)
 │   ├─ canvas chart engine  ── indicators, drawings, volume profile
 │   ├─ zustand store (persist → localStorage)
 │   └─ direct WebSocket to Binance public streams (crypto)
 │
 └─ fetch /api/v1/* ──► Next route handlers (Node runtime)
                          ├─ provider adapters (REST)
                          ├─ TTL cache (4s candles / 3s quotes)
                          └─ provenance normaliser
```

No database, queue or worker process is part of this build. That is a deliberate scope decision:
the deliverable is a runnable, verifiable single-node PWA rather than an unverifiable distributed stack.
Consequences (persistence locality, no background alerts) are listed in `KNOWN_LIMITATIONS.md`.

## 2. Market data pipeline

```text
Provider REST (Binance / Coinbase / Kraken / OANDA / Twelve Data)
   → adapter (provider-specific parsing, rate-limit awareness)
   → normaliser (Candle[], Quote payload)
   → provenance envelope (instrumentId, provider, providerSymbol, exchange,
                          exchangeTs, receivedAt, status, live)
   → short TTL cache (protects upstream limits, never used as a source of truth)
   → /api/v1 response

Provider WebSocket (Binance only)
   → browser BinanceStream (reconnect backoff, 21h rotation, stale watchdog)
   → mergeCandle() (dedupe by open time, patch late/duplicate events, cap 2000 bars)
   → chart + indicator recomputation
```

### Provenance contract

Every candle/quote response carries:

- `instrumentId` — canonical identity (`crypto:binance:BTCUSDT`, `forex:EUR_USD`, `commodity:XAU_USD`);
- `provider` + `providerSymbol` — who served it and under which symbol;
- `exchange` — when the provider is an exchange;
- `exchangeTs` / `receivedAt` — provider timestamp vs server receive time;
- `status` — `live | delayed | stale | not_configured | error | demo`;
- `live` — `false` for every demo payload.

The UI never renders a price without this envelope. `NOT CONFIGURED` is a first-class state.

### Instrument identity rules

- Binance spot, Binance perpetual, Coinbase and Kraken instruments are **separate records** even when the
  display symbol is similar (`BTC/USDT` vs `BTC/USD`).
- Forex and commodity instruments carry a `sources[]` list (OANDA, Twelve Data) and resolve to the first
  configured provider at request time.
- XAU/USD spot is a distinct instrument from any COMEX GC futures contract; no futures contract data is
  served in this build. The catalogue notes this on each commodity.

## 3. Chart engine (`src/lib/chart`)

A purpose-written HTML canvas engine, not a wrapper around a charting library. This was chosen so the
drawing layer (hit-testing, handles, Fibonacci geometry, position tools) has direct access to the same
coordinate system as the candles — the hardest requirement to satisfy through a third-party abstraction.

### Coordinate model

- `x(i) = plotW − (offset − i) · barWidth − barWidth/2`, where `offset` is the fractional right-edge index.
- `indexForTime(t)` binary-searches bars and extrapolates beyond either end using the median bar spacing so
  drawings can live outside the loaded range.
- Each pane owns a price range; the main pane supports linear, logarithmic and percentage scales.

### Rendering order

background → grid → session overlay → price axis → time axis → series → volume/indicator panes →
overlays & price levels → volume profile → drawings → legend → crosshair.

### Alternative chart types

`converters.ts` derives Heikin Ashi, Renko (brick from close-to-close with an ATR-scaled default brick),
range bars and N-line break. These series are flagged `synthetic`, which:
- adds a backtest warning ("derived prices are not directly executable");
- keeps Renko/range bars out of any claim of executable prices.

### Interaction

Pointer Events with device-pixel-ratio aware drawing, wheel zoom anchored at the cursor, drag pan,
pinch zoom, drawing creation state machine (`cursor/tool → points → commit`), vertex handles, object drag,
keyboard Delete/Escape, PNG export.

## 4. Indicator engine (`src/lib/indicators`)

`math.ts` holds pure, causal functions returning `(number|null)[]` aligned to the candle array.
`index.ts` is a declarative registry: id, name, category, placement (overlay/pane), parameter schema,
plots and `compute()`.

Conventions:
- EMA: seed = SMA(len) at index `len-1`, then `α = 2/(len+1)`.
- RSI/ATR/ADX: Wilder smoothing (`rma`).
- No function reads beyond the current index — this is what makes backtests look-ahead-free.

`buildIndicatorInstances()` in the store turns saved configs + candles into render-ready series with
per-instance colours.

## 5. Drawing persistence

Drawings are keyed `${instrumentId}|${timeframe}` inside the zustand store (persisted to localStorage).
The engine owns transient drag state; committed changes are debounced ~350ms before writing to the store.
Points store `{ time, price }`, so reloading with a different candle count keeps drawings anchored.

## 6. Strategy tester (`src/lib/backtest`)

Event loop over candles:

1. Evaluate signals on bar `i` using only bars `≤ i`.
2. Queue an order; fill at bar `i+1`'s **open** with slippage + half spread.
3. Manage stop/target on each bar's high/low; if both are touched, the stop wins.
4. Apply fees per side; optional trailing stop from the running extreme.

Metrics: net/gross P&L, win rate, profit factor, max drawdown (absolute and %), Sharpe, Sortino,
expectancy, long/short breakdown, equity curve.

## 7. Alerts (`src/lib/alerts` + `useAlertEngine`)

Condition tree (`AND`/`OR`, nested groups) over price, constants and indicator plots.
The client polls every 20s per enabled alert, evaluates the latest closed/live bar, applies cooldown and
expiry, records history, raises an in-app toast and (if permitted) a browser notification.

This is intentionally **not** claimed as background processing: closing the PWA stops evaluation.

## 8. Paper trading (`src/lib/paper`)

Pure state transitions: `placeMarketOrder`, `placePendingOrder`, `processTick` (fills limit/stop orders,
then checks stops/targets), `closeManually`, `performanceSummary`. The React panel feeds quotes into
`processTick` on a 6s poll. All state is persisted with the store.

## 9. State model

`src/store/useAppStore.ts` (zustand + persist, key `marketpulse-v1`) holds:

`settings`, `slots[]` (chart instruments/timeframes), `watchlists`, `drawings`, `indicators`,
`alerts`, `alertEvents`, `paper`, `strategies`, `screens`, `journal`, `favourites`.

Everything is browser-local by design. There is no conflict resolution because there is no server copy.

## 10. Security posture

- Provider keys are read only in route handlers (`process.env`), never bundled to the client.
- All external fetches are server-side except Binance public WebSockets (no credentials).
- Response headers: `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`.
- No auth layer: the app assumes a single trusted operator. Do not expose it publicly as multi-tenant.