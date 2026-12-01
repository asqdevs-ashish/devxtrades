# API documentation

Base path: `/api/v1` · all responses `Cache-Control: no-store` · all timestamps UTC epoch milliseconds.

Errors use a single envelope:

```json
{ "error": { "code": "MISSING_INSTRUMENT", "message": "Query parameter `instrument` is required" } }
```

A machine-readable description lives in [`public/openapi.yaml`](./public/openapi.yaml).

---

## Instruments

### `GET /api/v1/instruments`

| Query | Type | Notes |
|---|---|---|
| `assetClass` | `forex \| crypto \| commodity` | optional filter |
| `q` | string | symbol/name/provider search |
| `available` | `true` | only instruments whose provider is configured (or any in demo mode) |

```json
{
  "count": 18,
  "instruments": [
    {
      "id": "forex:EUR_USD",
      "symbol": "EUR/USD",
      "name": "Euro / US Dollar",
      "assetClass": "forex",
      "exchange": null,
      "base": "EUR",
      "quote": "USD",
      "pricePrecision": 5,
      "tickSize": 0.00001,
      "pipSize": 0.0001,
      "contractSize": 100000,
      "category": "major",
      "sources": [
        { "provider": "oanda", "symbol": "EUR_USD", "kind": "cfd" },
        { "provider": "twelvedata", "symbol": "EUR/USD", "kind": "reference" }
      ],
      "keyless": false,
      "note": "Requires OANDA or Twelve Data credentials. OANDA prices are broker quotes, not interbank feeds."
    }
  ]
}
```

### `GET /api/v1/instruments/:id`

Returns the instrument plus per-source configuration state. `404 NOT_FOUND` for unknown ids.

---

## Market data

### `GET /api/v1/market/candles`

| Query | Required | Default |
|---|---|---|
| `instrument` | yes | — |
| `timeframe` | no | `1h` |
| `limit` | no | `500` (10–1000) |
| `mode` | no | server `DATA_MODE` |

```json
{
  "instrumentId": "crypto:binance:BTCUSDT",
  "provider": "binance",
  "providerSymbol": "BTCUSDT",
  "exchange": "Binance",
  "exchangeTs": 1795821672000,
  "receivedAt": 1795821672431,
  "status": "live",
  "live": true,
  "timeframe": "15m",
  "candles": [{ "t": 1795821300000, "o": 59824.01, "h": 59843.96, "l": 59768.24, "c": 59785.53, "v": 19.84 }],
  "note": null
}
```

When no provider is configured the endpoint still returns `200` with `status: "not_configured"`,
an empty `candles` array and a `note` listing the missing env vars. The UI renders that as a banner, not as data.

### `GET /api/v1/market/quote`

`instrument` or `instruments` (comma separated, max 40). Optionally `mode`.

```json
{
  "receivedAt": 1795821672431,
  "quotes": [
    {
      "instrumentId": "crypto:binance:BTCUSDT",
      "provider": "binance",
      "providerSymbol": "BTCUSDT",
      "exchange": "Binance",
      "exchangeTs": 1795821672000,
      "receivedAt": 1795821672431,
      "status": "live",
      "live": true,
      "price": 59799.38,
      "bid": 59799.38,
      "ask": 59799.39,
      "changePct24h": -1.43,
      "high24h": 62139.1,
      "low24h": 58728.7,
      "volume24h": 12814.2,
      "fundingRate": null,
      "nextFundingTime": null,
      "openInterest": null
    }
  ]
}
```

Binance Futures adds `fundingRate`, `nextFundingTime` and `openInterest`.

### `GET /api/v1/market/depth`

`instrument`, `limit` (5–100), `mode`. Returns `{ bids[], asks[], exchangeTs, receivedAt, provider }`.
Returns empty arrays when the provider exposes no depth (Twelve Data, demo).

### `GET /api/v1/market/status`

Server time, data mode, forex session state, per-provider capability matrix, missing env vars and the
redistribution warning. Never contains secrets.

```json
{
  "serverTime": 1795821646365,
  "dataMode": "live",
  "forexOpen": false,
  "sessions": ["Sydney"],
  "providers": [
    {
      "provider": "binance",
      "label": "Binance Spot",
      "configured": true,
      "missing": [],
      "requiresCredentials": false,
      "realtime": "websocket",
      "historical": ["1m", "5m", "15m", "1h", "4h", "1D"],
      "assetClasses": ["crypto"],
      "depth": true,
      "redistributionVerified": false,
      "docsUrl": "https://github.com/binance/binance-spot-api-docs"
    }
  ],
  "redistribution": { "verified": false, "note": "…" }
}
```

### `GET /api/v1/market/sources`

Audit endpoint used by the UI to prove provenance for the active chart.

```
GET /api/v1/market/sources?instrument=crypto:binance:BTCUSDT&timeframe=1h
```

Returns provider, symbol, exchange, timestamps, `status`, `live`, `sampleCount`, `lastCandle`, `note`.

---

## Economic calendar

### `GET /api/v1/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD`

- Unconfigured: `{ status: "not_configured", events: [], missing: [...], note }`.
- Configured: `{ status: "ok" | "empty" | "error", events: [{ date, country, event, importance, actual, forecast, previous }] }`.

No events are ever synthesised.

---

## WebSocket

There is **no application WebSocket gateway** in this build. The browser subscribes directly to Binance
public combined streams:

```
wss://stream.binance.com:9443/stream?streams=btcusdt@kline_15m/btcusdt@bookTicker
wss://fstream.binance.com/stream?streams=btcusdt@kline_15m/btcusdt@bookTicker
```

Client handling (`src/lib/client/binanceStream.ts`): auto-reconnect with exponential backoff + jitter,
45s stale watchdog, 21-hour connection rotation, duplicate/late bar patching by open time.

---

## Client-side modules (not HTTP)

| Module | Purpose |
|---|---|
| `lib/indicators` | indicator mathematics + registry |
| `lib/chart` | canvas rendering, converters, drawing model |
| `lib/backtest` | strategy execution and metrics |
| `lib/alerts` | condition evaluation |
| `lib/screener` | snapshot building + template matching |
| `lib/paper` | virtual account engine |
| `lib/risk` | pip value, position size, R:R, trade costs |

These are pure TypeScript and covered by the Vitest suite.