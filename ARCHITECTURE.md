# Architecture

## 1. Runtime shape

One Next.js 16 application (App Router, React 19, TypeScript strict, Tailwind v4) + one SQLite file.

```text
Browser (PWA)
 ├─ React workspace — canvas chart engine, drawings, indicators, panels
 ├─ zustand store ──(debounced PUT /api/v1/state)──► SQLite app_state     (localStorage = offline cache only)
 ├─ Binance public WebSockets (spot / USDⓈ-M / COIN-M) for live klines + book ticker
 └─ fetch /api/v1/*
                    │
Next.js Node server (npm run dev / npm start)
 ├─ route handlers  /api/v1/market/* · /settings/providers/* · /state · /data/* · /alerts/* · /push
 ├─ provider resolver (src/lib/providers/index.ts) → adapters (Binance, Binance futures ×2, Coinbase, Kraken,
 │                                                   OANDA, Twelve Data, Alpha Vantage, Frankfurter, Demo)
 ├─ credential store (src/server/credentials.ts) — .env.local first (per field), else AES-256-GCM Settings copy;
 │   variable ↔ provider map in src/lib/config/envSpec.ts (also used by npm run env:check)
 ├─ request budgets (src/server/usage.ts) — free-tier limits persisted per UTC day; provider-reported credits
 │   (api-credits-used/left), cooldown after a 429, 2 credits/min kept for chart loads (low-priority work waits)
 ├─ Twelve Data gateway (src/lib/providers/twelvedata.ts) — one request path: in-flight sharing, no retries,
 │   header tracking, candle cache per symbol + interval (memory + SQLite), 50 s quote cache, end_date paging
 ├─ route cache (src/lib/providers/cache.ts) — short TTL + in-flight sharing for identical API requests
 ├─ candle cache (src/server/candleCache.ts) — SQLite cache for quota-limited sources
 ├─ alert worker (src/server/alertWorker.ts) — started by src/instrumentation.ts, 30 s cycle, Web Push
 └─ SQLite (node:sqlite) data/devxtrades.db — migrations in src/server/migrations.ts
```

Why `node:sqlite` instead of Prisma/Drizzle: zero native compilation on Windows, no generated client, no extra
dependency; the schema is small and uses hand-written, append-only migrations. Data-access lives in `src/server/*`.

## 2. Database (data/devxtrades.db)

| Table | Contents |
|---|---|
| `schema_migrations` | applied migration versions |
| `provider_config` | enabled flag, environment, last test result, last successful data time, `options_json` (non-secret account facts, e.g. the Twelve Data plan from the last test) |
| `provider_credentials` | **ciphertext only** (`v1:iv:tag:data`) + masked hint (`••••1234`) |
| `api_usage` | requests / refusals per provider per UTC day |
| `candle_cache` | cached series for Alpha Vantage / Frankfurter / Twelve Data (per native interval, with original fetch time) |
| `app_state` | one JSON document per workspace slice: settings, slots (layouts), watchlists, drawings, indicators (per chart, non-EMA), emaProfile (global EMA set), indicatorTemplates, chartTemplates, workspace, chartViews, alerts, alertEvents, paper (account/orders/positions/trades), strategies, screens, journal, favouriteInstruments, backtestReports |
| `alerts` | worker runtime state per alert (last state, last trigger) mirrored from the alerts slice |
| `alert_history` | every server-side trigger |
| `push_subscriptions` | Web Push endpoints |
| `app_settings` | key/value app settings |

The browser store is the single writer of `app_state`; the worker only reads `alerts` and writes `alerts` /
`alert_history`. Writes are slice-diffed (only changed slices are rewritten). Storage ignores writes until the
store has rehydrated from SQLite, so defaults can never overwrite saved data.

## 3. Market-data pipeline

1. `resolveInstrument(id, mode, { preferred, timeframe })` picks the first **ready** source in catalogue order that
   can serve the timeframe; a manually preferred source wins when ready; otherwise the response carries
   `fallbackFrom` and the chart shows a banner. Sources of one instrument always quote the same underlying in the
   same unit — reference series with other units/frequencies are separate instruments.
   A configured provider whose **plan** does not include the instrument (Twelve Data Basic + gold/silver) is never
   selected: the result is `PROVIDER_NOT_SUPPORTED` naming the providers that can serve it. Plan detection fails
   closed (missing / malformed / unknown plan = no commodities) and is logged, never thrown into the API.
2. `planTimeframe(provider, tf)` → native interval or exact-divisor aggregation (1W/1M only from 1D, Monday/1st
   UTC buckets). Impossible → explicit error listing available timeframes.
3. Adapter fetch → `CandleSeries` with provenance: provider, providerSymbol, exchange, exchangeTs, receivedAt,
   status, live, sourceKind, sourceLabel, alternatives, supportedTimeframes, volumeNote, note.
4. Status: `historical` for end-of-day sources, `stale` when data age exceeds tolerance (a provider that reports its
   own market state, i.e. BiQuote, overrides this with `closed` / `stale`), `rate_limited` /
   `not_configured` / `unavailable` / `disconnected` / `error` from typed `ProviderError` codes, plus a stable
   `errorCode` (see API_DOCUMENTATION.md). `fetchSeries` / `fetchQuoteFor` never throw: one instrument cannot fail a
   batch, and an unexpected error is logged and returned as `INTERNAL` for that instrument only.
5. Browser live updates: `liveStreamFor()` subscribes to the native base interval; `LiveBucketAggregator` builds
   aggregated live bars (e.g. 45m from 15m, 5s from 1s) without double-counting the REST bar's volume. USD-M
   futures use two sockets (`/market` klines, `/public` book ticker).
   BiQuote charts share one SignalR connection per page (`src/lib/client/biquoteHub.ts`: ref-counted `Subscribe` /
   `SubscribeCandles`, automatic reconnect, re-subscribe and REST refetch), started only after the REST history is on
   screen. Ticks build the open bar by their own UTC timestamp, `ReceiveCandle` replaces each closed bar, and
   `biquoteFeedStatus()` decides LIVE / STALE / CLOSED from real ticks and the hub's market state
   (`src/lib/market/biquote.ts`, pure and unit-tested).
6. Shared server state (provider-config memo, Twelve Data cache, usage counters, alert worker) lives on `globalThis`
   so every route bundle shares it — and so it survives `next dev` hot reloads. Provider configs cached there carry
   a shape version (`PROVIDER_CONFIG_SHAPE`): one built by older code is rebuilt, never used; the alert worker's boot-time
   timer always runs the cycle installed by the newest build.

## 4. Chart engine (`src/lib/chart`)

Purpose-written canvas engine (kept from the original project): coordinate model `x(i) = plotW − (offset − i) ·
barWidth − barWidth/2`, per-pane price ranges, log/percent scales, DPR-aware rendering, pointer events (mouse +
touch + pinch). Drawings store `{time, price}` points so they survive reloads and timeframe changes.
`drawings.ts` is the single tool catalogue (label, group, click count, hint) used by the toolbar, mobile sheet and
engine; `positionStats()` and `linearRegression()` are pure and unit-tested.

## 5. Indicators (`src/lib/indicators`)

`math.ts` = pure causal functions aligned to the candle array; `index.ts` = declarative registry (params, plots,
placement, compute). EMA: SMA seed at `len−1`, α = 2/(len+1). RSI/ATR/ADX: Wilder RMA — price changes start at bar
1 (no dummy bar-0 value), matching the published Wilder/StockCharts values.

## 6. Alerts

Condition tree (AND/OR) over price, constants and indicator plots. Crosses use the previous bar (same semantics
as the backtester). Worker: rising-edge firing + cooldown + expiry → `alert_history` → Web Push. The browser polls
`/api/v1/alerts/events` and shows toasts/notifications.

## 7. Security

- Credentials: `.env.local` value wins per field, otherwise the AES-256-GCM copy saved in Settings (random IV, key only
  in `.env.local`). Never in responses/logs; Settings shows the source and masked hints of saved copies; every Test
  message is scrubbed of the provider's keys. Startup (`src/instrumentation.ts`) checks that the key decrypts them.
- "Test connection" can use unsaved values through an in-memory override that is never persisted.
- Mutating routes reject cross-site requests; dev/start bind to 127.0.0.1.
- Exports never contain credentials.

## 8. How to extend

| Task | Where |
|---|---|
| **Add an instrument** | `src/lib/market/instruments.ts` — use `fx()`, `crypto()` or `commodity()`; list only sources that quote the same underlying/unit; give each source a `kind` and `label`. |
| **Add a provider** | 1) adapter in `src/lib/providers/<name>.ts` implementing `MarketDataAdapter` (use `credential()`, `reserveRequest()`, `markProviderSuccess()`, optional `testConnection()`); 2) register in `ADAPTERS` (`src/lib/providers/index.ts`); 3) catalogue entry with fields/limits in `src/lib/providers/catalog.ts` + its variables in `PROVIDER_ENV` / `ENV_VARS` (`src/lib/config/envSpec.ts`, a unit test enforces the mapping) and `.env.example`; 4) native timeframes in `NATIVE_TIMEFRAMES`; 5) budget in `src/server/usage.ts` if it has free limits; 6) add `ProviderId`. |
| **Add an indicator** | Pure function in `src/lib/indicators/math.ts` + registry entry in `src/lib/indicators/index.ts` (id, name, category, placement, params, plots, compute) + a reference test. |
| **Add a drawing tool** | Add the type to `DrawingType` (`src/lib/chart/types.ts`), a `DRAWING_TOOLS` entry (`src/lib/chart/drawings.ts`), a render `case` in `renderDrawing()` and, if needed, a hit-test case in `hitGeneric()` (`src/lib/chart/engine.ts`). Toolbar and mobile sheet pick it up automatically. |
| **Change EMA defaults** | `DEFAULT_EMAS` in `src/store/useAppStore.ts` (lengths + colours). Existing charts keep their saved config; new charts use the defaults. |
| **New timeframe** | Add to `TIMEFRAMES` in `src/lib/market/timeframes.ts`, add native support per provider in `NATIVE_TIMEFRAMES` (and the provider's interval mapping); otherwise `planTimeframe` aggregates from an exact divisor automatically. |
