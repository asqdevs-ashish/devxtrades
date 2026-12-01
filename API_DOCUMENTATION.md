# API documentation (local)

Base path `/api/v1` on `http://localhost:3000`. JSON, `Cache-Control: no-store`, timestamps = UTC epoch ms.
Errors: `{ "error": { "code": "…", "message": "…" } }`. Mutating routes (PUT/POST/DELETE) reject cross-site
requests (`403 CROSS_SITE`). Single-user local API — no authentication; do not expose to the internet.

## Market data

| Method & path | Query / body | Returns |
|---|---|---|
| `GET /instruments` | `assetClass`, `q`, `available=true` | instrument catalogue |
| `GET /instruments/{id}` | — | instrument + sources with readiness |
| `GET /market/candles` | `instrument` (req), `timeframe` (default 1h), `limit` 10–1000, `mode` live\|demo, `provider` (preferred source), `endTime` | `CandleSeries`: candles + provenance (`provider`, `providerSymbol`, `exchange`, `exchangeTs`, `receivedAt`, `status`, `live`, `sourceKind`, `sourceLabel`, `alternatives[]`, `supportedTimeframes[]`, `fallbackFrom`, `volumeNote`, `note`) |
| `GET /market/quote` | `instruments` (comma list ≤ 40) or `instrument`, `mode`, `provider` (single instrument only) | `{ quotes: Quote[] }` incl. bid/ask, 24h stats, funding/OI for perpetuals |
| `GET /market/depth` | `instrument`, `limit` | order book (Binance / OANDA) |
| `GET /market/status` | — | providers (configured, missing, realtime, timeframes, usage), sessions, database path, alert worker, Web Push |
| `GET /market/sources` | — | live probes per provider |
| `GET /calendar` | `from`, `to` | Twelve Data calendar or `not_configured` |

`status` values: `live`, `delayed`, `historical`, `stale`, `demo`, `not_configured`, `rate_limited`,
`disconnected`, `error`.

## Settings → providers

| Method & path | Body | Notes |
|---|---|---|
| `GET /settings/providers` | — | catalogue + `state` (enabled, environment, configured, missing, `storedFields` masked hints, last test, last success) + `usage`. **Never returns secrets.** |
| `PUT /settings/providers/{id}` | `{ enabled?, environment?, credentials?: { field: value } }` | Empty fields keep the stored value. Encrypted at rest. |
| `DELETE /settings/providers/{id}` | — | Removes config, credentials and cached candles |
| `POST /settings/providers/{id}/test` | optional `{ credentials, environment }` | Real network test; with a body it tests the typed values **without saving** |

Provider ids: `binance`, `binance-futures`, `binance-coinm`, `coinbase`, `kraken`, `oanda`, `twelvedata`,
`alphavantage`, `frankfurter`.

## Workspace & data

| Method & path | Notes |
|---|---|
| `GET /state` | `{ version, state: { settings, slots, watchlists, drawings, indicators, … }, updatedAt }` |
| `PUT /state` | `{ version, state }` — slice-diffed write (≤ 25 MB) |
| `GET /data/backup` · `POST /data/backup` | list / create backup in `data/backups` |
| `POST /data/restore` | `{ file, confirm: "RESTORE" }` — safety backup first |
| `GET /data/export` | JSON download (no credentials) |
| `POST /data/import` | export JSON — safety backup first |
| `POST /data/reset` | `{ confirm: "RESET", includeCredentials?: boolean }` — safety backup first |

## Alerts & push

| Method & path | Notes |
|---|---|
| `GET /alerts/events?since=ms` | server-fired events, worker status, per-alert runtime |
| `GET /alerts/worker` · `POST /alerts/worker` | status · run one evaluation cycle now |
| `GET /push` | `{ configured, publicKey, subscriptions }` |
| `POST /push` | `{ subscription?, test?: true }` |
| `DELETE /push` | `{ endpoint }` |

`public/openapi.yaml` documents the original market endpoints; this file is the authoritative list.
