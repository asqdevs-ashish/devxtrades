# Free API research — DEVXTRADES

**Research dates:** 2026-12-01, **re-verified 2026-12-06** (official docs/pricing pages + live requests from the
development PC, including requests with deliberately invalid keys to see how each provider rejects them). Pricing
and limits change; re-check the linked pages before relying on them. Nothing here was assumed from memory without a
source or a live test. DEVXTRADES has **no redistribution rights** for any of this data: personal use only.

Legend: ✅ verified · ⚠️ partially / with caveat · ❌ not available on the free tier · — not applicable.

## 1. Provider table

| Provider | Market | API Key | Free Limit | Live Data | Historical | WebSocket |
|---|---|---|---|---|---|---|
| **Binance Spot** ([docs](https://developers.binance.com/docs/binance-spot-api-docs)) | Crypto spot | No — market data is `NONE` security ("Public endpoint — no API key needed") | 6,000 request-weight/min per IP (klines = weight 2); 429 on excess, then 418 IP ban (2 min → 3 days) | ✅ live — **WebSocket used by DEVXTRADES** | ✅ klines `1s`…`1M`, max 1,000/request | ✅ public; 1,024 streams/connection, 24 h connection life — used |
| **Binance USDⓈ-M Futures** ([docs](https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info)) | Crypto **perpetuals**, USDT-settled. Includes metal/energy-linked perpetuals: these are **crypto derivatives**, not commodity spot or CME/ICE futures | No | 2,400 request-weight/min per IP (`/fapi/v1/exchangeInfo`) | ✅ live — WebSocket used (klines on `/market`, book ticker on `/public`) | ✅ (no `1s`) | ✅ public — used |
| **Binance COIN-M Futures** | Crypto inverse perpetuals | No | 2,400 request-weight/min per IP | ✅ live — WebSocket used | ✅ (no `1s`); volume in contracts → DEVXTRADES shows base-asset volume | ✅ public — used |
| **Coinbase** ([docs](https://docs.cdp.coinbase.com)) | Crypto spot | No (public endpoints) | Public REST 10 requests/s per IP (burst 15); WebSocket 8 connections/s and 8 unauthenticated messages/s per IP | ⚠️ near-real-time: **REST polled every ~10 s** in this build | ✅ candles, granularity 60/300/900/3600/21600/86400 s, max 300/request | ✅ offered ("most channels available without authentication") — **not used by DEVXTRADES** |
| **Kraken** ([docs](https://docs.kraken.com/api/)) | Crypto spot | No (public endpoints) | Call counter: max 15 (Starter) / 20, decays 0.33/s | ⚠️ near-real-time: **REST polled every ~10 s** | ✅ OHLC 1/5/15/30/60/240/1440/10080/21600 min, "up to 720 of the most recent" entries | ✅ `wss://ws.kraken.com/v2` public — **not used** |
| **OANDA v20** ([intro](https://developer.oanda.com/rest-live-v20/introduction/), [dev guide](https://developer.oanda.com/rest-live-v20/development-guide/)) | Forex + metal/energy/agri **CFDs** (division dependent) | **Yes**: personal access token **+ account ID**; free fxTrade **Practice** (demo) account | 120 requests/s per IP; 20 active streams; ≤ 2 new connections/s | ✅ practice pricing (bid/ask) — REST polled | ✅ candles `S5`…`M` | ❌ no WebSocket; HTTP streaming (`stream-fxpractice.oanda.com`) — not used |
| **Twelve Data Basic** ([pricing](https://twelvedata.com/pricing), [docs](https://twelvedata.com/docs)) | Forex (commodities **not** on Basic) | **Yes** | **8 API credits/min, 800/day** (UTC); `/price`, `/quote`, `/time_series` = 1 credit per symbol, `/api_usage` = 1 | ✅ real-time forex — REST polled | ✅ `1min`…`1month` | ⚠️ trial only (8 symbols) — not used |
| **Alpha Vantage** ([docs](https://www.alphavantage.co/documentation/), [key](https://www.alphavantage.co/support/#api-key)) | Forex EOD, gold/silver, WTI/Brent/natural gas, agri/copper | **Yes** (free) — ⚠️ **not validated** on free endpoints: any non-empty key returns data (live test 2026-12-06) | **25 requests/day**; bursts above ~1 request/s are refused | ❌ (`FX_INTRADAY` is premium) | ✅ FX daily/weekly/monthly; `GOLD_SILVER_HISTORY` daily/weekly/monthly; WTI/Brent/NG daily/weekly/monthly; agri/copper monthly+ | ❌ |
| **BiQuote** ([docs](https://biquote.io/docs/)), added 2026-12-07 | MT5 **broker CFD** quotes: forex, gold, silver, platinum, palladium, USOIL/UKOIL/XNGUSD, base metals (checked against `/api/symbols` + `/api/active`) | **No** (public, no account) | 15,000 requests/min; 429 with `Retry-After` | ✅ live: ticks (`mid`, `marketState`, `stale`, `quoteAgeSeconds`); `last` and `volume` are always 0 | ✅ OHLC 1m/5m/15m/30m/1h/4h/1d, rolling windows (300×1m … 500×1d), `to` paging, tick volume | ✅ SignalR hub `/hubs/tick` (`Subscribe`, `SubscribeCandles` → `ReceiveTick`, `ReceiveCandle` per closed bar). CORS open without credentials. **Used by DEVXTRADES** |
| **ECB reference rates via Frankfurter** ([site](https://frankfurter.dev/)) | Forex (~30 currencies incl. INR), daily | No | "No quotas" (rate-limited only against abuse); v1 deprecated in favour of v2 but "remains available indefinitely" | ❌ one fixing per business day (~16:00 CET) → HISTORICAL | ✅ daily since 1999 | ❌ |

Not integrated (no variables, nothing claimed): ECB's own SDMX data portal (Frankfurter already serves the ECB
fixings), DhanHQ, any paid feed.

### Economic calendar / news

| Provider | Finding (2026-12-06) | DEVXTRADES |
|---|---|---|
| Twelve Data `/economic_calendar` | Not in the current docs; live request returns **HTTP 404** | Removed. `GET /api/v1/calendar` returns `status: "unavailable"`, no events |
| Alpha Vantage `NEWS_SENTIMENT` | **Premium** on the current docs | News not implemented |
| ForexFactory JSON / scraped calendars | Undocumented, no API terms — scraping is out of policy | Rejected |

### How providers reject bad credentials (live, 2026-12-06)

| Request (fake key) | Response | DEVXTRADES status |
|---|---|---|
| Twelve Data `/api_usage?apikey=<fake>` | HTTP 401 `{"code":401,"message":"**apikey** parameter is incorrect…"}` | AUTHENTICATION FAILED |
| OANDA practice `/v3/accounts` with a fake Bearer token | HTTP 401 "Insufficient authorization to perform request." | AUTHENTICATION FAILED ("token rejected for the practice environment") |
| OANDA practice `/v3/accounts/101-001-0000000-001/summary` | HTTP 400 "Invalid value specified for 'accountID'" | Test now checks `/v3/accounts` first, so a wrong account ID is reported by name |
| Alpha Vantage `CURRENCY_EXCHANGE_RATE`, `FX_DAILY`, `GOLD_SILVER_SPOT` with `apikey=<fake>` | **HTTP 200 with real data** | CONNECTED, message says the key **cannot be verified** (never "key valid") |
| Alpha Vantage, 4 requests within ~1 s | `Information`: "…spreading out your free API requests more sparingly (1 request per second)…" | RATE LIMITED (was misread as "premium" before this fix) |

## 2. What is NOT available for free (honest gaps)

| Need | Status with free providers |
|---|---|
| Exchange-traded **commodity futures** (CME/NYMEX/ICE: GC, SI, CL, NG, ZC, ZW, KC, CC…) with expiry/OI/rollover | ❌ No free, licensed feed found. DEVXTRADES lists **no futures contracts**; it shows spot, CFD and reference series and labels each one. |
| Real-time gold/silver without OANDA | ✅ since 2026-12-07 via **BiQuote** (keyless broker CFD, live stream). Twelve Data needs the paid Grow plan; Alpha Vantage is end-of-day. |
| Real-time oil/natural gas | As **BiQuote** (keyless) or **OANDA** CFDs. EIA series via Alpha Vantage are daily. |
| Platinum, palladium, cocoa, heating oil | Only OANDA CFDs (platinum/palladium) — cocoa and heating oil: **DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS**. |
| Intraday forex without a key | ❌ Frankfurter is daily. Intraday FX needs OANDA practice or a Twelve Data Basic key. |
| Centralised FX volume | Does not exist (OTC market). OANDA reports tick volume; it is labelled as such. |

## 3. Live verification log (2026-12-01, from this PC — see §1 for the 2026-12-06 re-check)

| Request | Result |
|---|---|
| `api.binance.com/api/v3/klines?interval=1m` | 200, live bars |
| `api.binance.com/api/v3/klines?interval=45m` / `3h` | **400 `-1120 Invalid interval`** → DEVXTRADES aggregates 45m from 15m and 3h from 1h |
| `data-api.binance.vision/api/v3/klines?interval=1s` | 200 |
| `fapi.binance.com/fapi/v1/premiumIndex`, `/openInterest`, `/ticker/bookTicker` | 200 (funding, OI, bid/ask) — `/ticker/24hr` has **no** bid/ask fields |
| `dapi.binance.com/dapi/v1/premiumIndex`, `/klines`, `/exchangeInfo` | 200 (20 live COIN-M perpetuals) |
| `wss://stream.binance.com:9443/stream` kline_1s + bookTicker | messages received |
| `wss://fstream.binance.com/stream` kline_1m | **no kline messages** (bookTicker only) |
| `wss://fstream.binance.com/market/stream` kline_1m | messages received |
| `wss://fstream.binance.com/public/stream` bookTicker | messages received |
| `wss://dstream.binance.com/stream` kline + bookTicker | messages received |
| `api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60` | 200 |
| `api.coinbase.com/api/v3/brokerage/market/products/BTC-USD/candles` | 200 (public) |
| `api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1` | 200 |
| `api.frankfurter.dev/v1/latest`, `/v1/2026-11-20..`, `/v1/currencies` | 200 |
| `alphavantage.co … FX_DAILY&apikey=demo` | 200 (demo key works only for doc examples) |
| `alphavantage.co … GOLD_SILVER_SPOT / WTI &apikey=demo` | "demo key is for demo purposes only" — **not verifiable without your free key** |
| `api.twelvedata.com/time_series?symbol=EUR/USD&apikey=demo` | 200 |
| `api-fxpractice.oanda.com/v3/accounts` (no token) | 401 "Insufficient authorization" — host reachable; **needs your token** |
| `api.twelvedata.com/economic_calendar` (2026-12-06) | **404** — endpoint removed |
| `api.frankfurter.dev/v1/latest` (2026-12-06) | 200 |

## 4. How these findings are enforced in code

- `src/lib/providers/catalog.ts` — free-tier facts shown in Settings → Data Providers.
- `src/lib/config/envSpec.ts` + `src/server/credentials.ts` — which `.env.local` variable configures which provider;
  `.env.local` beats the encrypted Settings copy per field. `npm run env:check` / `npm run providers:check`.
- `src/lib/providers/index.ts` `testProvider` — status classification (CONNECTED / NOT CONFIGURED / AUTHENTICATION
  FAILED / RATE LIMITED / DATA UNAVAILABLE / PROVIDER DISCONNECTED); messages are scrubbed of the provider's keys.
- `src/server/usage.ts` — local request budgets: Twelve Data 8/min + 800/day, Alpha Vantage 25/day (persisted in
  SQLite, so restarts do not reset them). Requests beyond the budget are refused with **RATE LIMITED**. Also keeps
  what the provider reports in the `api-credits-used` / `api-credits-left` response headers, a cooldown after a 429
  (until the next minute, or 00:00 UTC for the daily limit) and 2 credits/min reserved for chart loads.
- `src/lib/providers/twelvedata.ts` — Twelve Data behaviour this relies on: every response carries
  `api-credits-used` / `api-credits-left` (credits of the current minute, account-wide); over the limit the API
  answers `{"code":429,"message":"You have run out of API credits for the current minute…"}` (handled whether it comes
  as HTTP 200 or HTTP 429); `/quote`'s `timestamp` is the open of the requested bar (default 1day → today 00:00), the
  price's own time is `last_quote_at`; `/time_series` pages back with `end_date`; the credit cost does not depend on
  `outputsize`, so one request fetches enough bars for every chart, alert and probe of that symbol + interval.
- `src/lib/market/timeframes.ts` — `NATIVE_TIMEFRAMES` per provider; anything else is aggregated from an exact
  divisor or reported unavailable.
- `src/lib/market/instruments.ts` — every source carries its price kind (spot / CFD / reference) and label.
- `src/server/candleCache.ts` — Alpha Vantage/Frankfurter responses cached in SQLite (6–24 h) to protect quotas.
