# API documentation (local)

Base path `/api/v1` on `http://localhost:3000`. JSON, `Cache-Control: no-store`, timestamps = UTC epoch ms.
Errors: `{ "error": { "code": "…", "message": "…" } }`. Mutating routes (PUT/POST/DELETE) reject cross-site
requests (`403 CROSS_SITE`). Single-user local API — no authentication; do not expose to the internet.

## Market data

| Method & path | Query / body | Returns |
|---|---|---|
| `GET /instruments` | `assetClass`, `q`, `available=true` | instrument catalogue |
| `GET /instruments/{id}` | — | instrument + sources with readiness |
| `GET /market/candles` | `instrument` (req), `timeframe` (default 1h), `limit` 10–1000, `mode` live\|demo, `provider` (preferred source), `endTime` (older page; Twelve Data uses `end_date`), `priority=low` (background work: never uses the last 2 Twelve Data credits of a minute) | `CandleSeries`: candles + provenance (`provider`, `providerSymbol`, `exchange`, `exchangeTs`, `receivedAt`, `status`, `live`, `sourceKind`, `sourceLabel`, `alternatives[]`, `supportedTimeframes[]`, `fallbackFrom`, `volumeNote`, `note`) |
| `GET /market/quote` | `instruments` (comma list ≤ 40) or `instrument`, `mode`, `provider` (single instrument only) | `{ quotes: Quote[] }` incl. bid/ask, 24h stats, funding/OI for perpetuals |
| `GET /market/depth` | `instrument`, `limit` | order book (Binance / OANDA) |
| `GET /market/status` | — | providers (configured, missing, realtime, timeframes, usage, `plan` for Twelve Data — `{ plan, source: test|default|invalid, checkedAt, commodities, note? }`; a provider whose state cannot be read carries `error` and the others are still listed), sessions, database path, alert worker, Web Push. `usage`: `usedThisMinute`, `perMinute`, `requestsToday`, `perDay`, `rateLimitedToday`, `cooldownUntil`/`cooldownReason` (after a 429), `upstream` (last `api-credits-used`/`api-credits-left` and whether it is from the current minute), `upstreamDaily` (from the last connection test), `headroom` |
| `GET /market/sources` | `instrument`, `timeframe`, `provider` (optional preferred source, e.g. `biquote`) | provenance of a 5-bar probe: provider, symbol, timestamps, status, last candle (used by the Status page) |
| `GET /calendar` | `from`, `to` | Always `{ status: "unavailable", events: [], note }` — no free calendar API is integrated (no events are invented) |

`status` values: `live`, `delayed`, `historical`, `stale`, `closed`, `demo`, `not_configured`, `unavailable`, `rate_limited`,
`disconnected`, `error`. `closed` / `stale` can also come from the provider's own market state (BiQuote `marketState`,
`stale`, quote age > 5 min): such a quote has `live: false` and no 24h change.

Quotes and candle series without data also carry **`errorCode`** (the `note` explains it in words):

| `errorCode` | `status` | Meaning |
|---|---|---|
| `NOT_CONFIGURED` | `not_configured` | No provider for this instrument has credentials yet |
| `PROVIDER_NOT_SUPPORTED` | `unavailable` | A configured provider exists but its plan does not include the instrument (Twelve Data Basic + XAU/USD), or the provider answered "not included in your plan". It is never selected; the note names the providers that can serve it |
| `DATA_UNAVAILABLE` | `unavailable` / `error` | No source exists for the instrument (e.g. heating oil), unknown id, or the provider returned no data |
| `UNSUPPORTED_TIMEFRAME` | `error` | The configured source(s) cannot serve this timeframe (e.g. Alpha Vantage gold is end-of-day only) |
| `AUTH_FAILED` · `RATE_LIMITED` · `NETWORK` · `UPSTREAM` | `error` · `rate_limited` · `disconnected` · `error` | The provider's own answer, never turned into success |
| `INTERNAL` | `error` | Unexpected DEVXTRADES error while preparing this one instrument (logged on the server; other instruments unaffected) |

`noSource: true` means no provider was selected; `provider` / `providerSymbol` are then only the instrument's first listed source. `alternatives[].notSupported` explains a configured provider that cannot serve the instrument on the account's plan.

A quote request for several instruments always answers per instrument: one unsupported or failing instrument does not fail the batch. An unexpected error inside `/market/status`, `/market/quote` or `/market/candles` returns JSON `500 { error: { code: "INTERNAL", message } }` (never an HTML page), which the browser shows as a server error, not as "Cannot reach the DEVXTRADES server" (that message is only for no answer at all).

Credit-metered providers (Twelve Data): identical requests arriving together share one upstream request; candles and
quotes may come from a short-lived cache (the `note` says when they were fetched; `receivedAt` is the real fetch
time). When a refresh is refused (rate limit, cooldown, the last 2 credits kept for charts) the **last real response**
may be returned with status `delayed` / `rate_limited` / `disconnected` and `live: false`; with nothing cached the
error is returned unchanged (empty candles, `price: NaN`). A failed or refused request is never reported as `live`.

## Settings → providers

| Method & path | Body | Notes |
|---|---|---|
| `GET /settings/providers` | — | `encryptionKey` health (`present`, `format`, `storedCount`, `decryptsStored`, `message` — never the key) + catalogue + `state` + `usage`. `state`: `enabled`, `enabledSource` (`env`|`settings`|`default`), `enabledVar`, `environment`, `environmentSource`, `environmentVar`, `configured`, `missing`, `credentialSource` (`env`|`settings`|`public`|`none`), `fieldSources`, `envVars` (variable names), `shadowed` (Settings copies overridden by `.env.local`), `envIssues`, `storedFields` (masked hints of the **Settings** copies only), `lastTestAt/Ok/Message/Status`, `lastSuccessAt`. BiQuote also has `health` (`lastOkAt`, `lastErrorAt`, `lastError`, `consecutiveFailures`, `cooldownUntil`). **Never returns secrets or `.env.local` values.** |
| `PUT /settings/providers/{id}` | `{ enabled?, environment?, credentials?: { field: value } }` | Empty fields keep the stored value. Encrypted at rest. |
| `DELETE /settings/providers/{id}` | — | Removes the Settings config, the **encrypted** credentials and cached candles. Values in `.env.local` are not affected |
| `POST /settings/providers/{id}/test` | optional `{ credentials, environment }` | Real network test (the same one `npm run providers:check` calls); with a body it tests the typed values **without saving**. Returns `{ ok, status, message, details, testedUnsavedValues, latencyMs, testedAt, state, usage }`; `status` ∈ `connected`, `not_configured`, `auth_failed`, `rate_limited`, `data_unavailable`, `disconnected`. The message never contains a key |

Provider ids: `binance`, `binance-futures`, `binance-coinm`, `coinbase`, `kraken`, `oanda`, `twelvedata`,
`alphavantage`, `biquote`, `frankfurter`.

BiQuote's live stream does not go through this API: the browser connects to `https://biquote.io/hubs/tick` (SignalR)
itself. See BIQUOTE_INTEGRATION_REPORT.md.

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
