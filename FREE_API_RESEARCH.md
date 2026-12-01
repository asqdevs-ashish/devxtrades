# Free API research — DEVXTRADES

**Research date:** 2026-12-01. Facts below come from each provider's official documentation/pricing pages (links
in the table) and from live requests made from the development PC on that date. Pricing and limits change; re-check
the linked pages before relying on them. Nothing here was assumed from memory without a source or a live test.

Legend: ✅ verified (official page and/or live request) · ⚠️ partially verified · ❌ not available on the free tier ·
❓ could not be verified.

## 1. Summary table

| # | Provider | Genuinely free? | API key | Real-time on free | WebSocket on free | Free limits | Historical OHLCV | Forex / commodity coverage on free | Personal use / licence | Region | Used in DEVXTRADES as |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Binance Spot** ([docs](https://github.com/binance/binance-spot-api-docs)) | ✅ public market data | No | ✅ live | ✅ 1,024 streams/connection, 24 h connection life, 300 connections / 5 min / IP, 5 msgs/s | 6,000 request-weight/min/IP (429 → 418 ban) | ✅ klines `1s 1m 3m 5m 15m 30m 1h 2h 4h 6h 8h 12h 1d 3d 1w 1M`, max 1,000/request | Crypto only | Public market data; [terms](https://www.binance.com/en/terms) contain no market-data redistribution clause — treat as personal use | Endpoint reachable from this PC ✅ (blocked in some countries, e.g. the US) | Crypto spot: live WS + REST |
| 2 | **Binance USDⓈ-M Futures** ([docs](https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info)) | ✅ public | No | ✅ | ✅ — **observed 2026-12-01:** klines stream only on `wss://fstream.binance.com/market/stream`, book ticker on `/public/stream`; the legacy `/stream` route no longer pushes klines | Weight limits in `/fapi/v1/exchangeInfo` | ✅ (no `1s`) | Crypto perpetuals, funding (`premiumIndex`), open interest — all ✅ live-tested | as above | ✅ reachable | Perpetuals: live WS (2 sockets) + REST |
| 3 | **Binance COIN-M Futures** (dapi) | ✅ public | No | ✅ | ✅ `wss://dstream.binance.com/stream` ✅ live-tested | Weight limits | ✅ (no `1s`) | Inverse perpetuals. Volume in **contracts** (BTC 100 USD, others 10 USD) — DEVXTRADES shows base-asset volume (`q`) | as above | ✅ reachable | Inverse perpetuals |
| 4 | **Coinbase** ([WS overview](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-overview), [candles](https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductcandles)) | ✅ public | No (public channels) | ✅ | ✅ public channels: heartbeats, candles (5-min buckets), status, ticker, ticker_batch, level2, market_trades; subscribe within 5 s; 8 connections + 8 msgs / s / IP | Public REST rate not published on the candle page | ✅ granularity `60 300 900 3600 21600 86400` s, max 300 candles/request | Crypto only | Public | ✅ reachable | Crypto spot: REST (polled every 10 s in this build) |
| 5 | **Kraken** ([docs](https://docs.kraken.com/api/)) | ✅ public | No | ✅ | ✅ `wss://ws.kraken.com/v2` (ticker public) | "call counter 15–20 depending on tier" | ✅ OHLC intervals (min) `1 5 15 30 60 240 1440 10080 21600`; ❓ the 720-bar cap was not re-confirmed on the docs page | Crypto only | Public | ✅ reachable | Crypto spot: REST (polled) |
| 6 | **OANDA v20** ([intro](https://developer.oanda.com/rest-live-v20/introduction/), [dev guide](https://developer.oanda.com/rest-live-v20/development-guide/)) | ✅ "Try a free demo account" (fxTrade Practice) | Yes — personal access token + account ID | ✅ practice pricing | Streaming host `stream-fxpractice.oanda.com` (20 active streams/IP); DEVXTRADES polls REST | 120 REST requests/s per IP; ≤2 new connections/s | ✅ candles from `S5` to `M` | FX pairs + metal/energy/agri **CFDs** (division dependent) | Governed by your OANDA agreement; personal use | ❓ **India eligibility not verifiable** — the help site shows "OANDA is unable to offer accounts to residents of this country" for unsupported countries; v20 is "available to all divisions except OANDA Global Markets and OANDA TMS Brokers" | Forex + commodity CFDs (optional) |
| 7 | **Twelve Data — Basic** ([pricing](https://twelvedata.com/pricing), [docs](https://twelvedata.com/docs), [WS trial](https://support.twelvedata.com/en/articles/5335783-trial)) | ✅ Basic = $0 | Yes | ✅ "Real-time forex market data" | ⚠️ **trial only**: 1 connection, up to 8 symbols (full WS from the Pro plan) — not used | **8 credits/min, 800/day** (resets 00:00 UTC); time_series/quote/price = 1 credit/symbol | ✅ `1min 5min 15min 30min 45min 1h 2h 4h 8h 1day 1week 1month` | Forex ✅. **Commodities market data ❌ on Basic** ("Market data: No"; Grow from $29/month) | "Basic is not licensed for commercial use" — personal/internal only | Not region-restricted on the pages read | Forex (optional, key) |
| 8 | **Alpha Vantage** ([docs](https://www.alphavantage.co/documentation/), [premium](https://www.alphavantage.co/premium/), [key](https://www.alphavantage.co/support/#api-key)) | ✅ free key | Yes | ❌ end-of-day only for what we use (`FX_INTRADAY` is premium) | ❌ none | **25 requests/day** | `FX_DAILY/WEEKLY/MONTHLY`; `GOLD_SILVER_HISTORY` daily/weekly/monthly; `WTI`, `BRENT`, `NATURAL_GAS` daily/weekly/monthly; `COPPER`, `WHEAT`, `CORN`, `COTTON`, `SUGAR`, `COFFEE` monthly/quarterly/annual | FX EOD, gold/silver spot (`GOLD_SILVER_SPOT`), EIA energy spot, IMF monthly agri/copper. No platinum/palladium/cocoa/heating oil | FRED/IMF-sourced series bound by FRED/IMF terms; personal use | Global | Forex EOD + commodity reference series (optional, key) |
| 9 | **Frankfurter** ([site](https://frankfurter.dev/)) — ECB reference rates | ✅ open, no account | No | ❌ one fixing per business day (~16:00 CET) | ❌ | No published hard limit (cached 1 h in SQLite) | ✅ daily time series (live-tested `/v1/{start}..{end}`) | 30 currencies incl. **INR** (live `/v1/currencies`) | ECB reference rates are public | Global ✅ | Keyless forex fallback (HISTORICAL) |

### Economic calendar / news

| Provider | Finding |
|---|---|
| Twelve Data `/economic_calendar` | Plan-dependent; DEVXTRADES calls it only with a configured key and shows *not configured / empty* otherwise. No events are invented. |
| Alpha Vantage `NEWS_SENTIMENT` | Available with the free key but would share the 25 requests/day budget. **Not wired into the UI in this build.** |
| ForexFactory JSON / scraped calendars | **Rejected**: undocumented, no API terms — scraping is out of policy. |

## 2. What is NOT available for free (honest gaps)

| Need | Status with free providers |
|---|---|
| Exchange-traded **commodity futures** (CME/NYMEX/ICE: GC, SI, CL, NG, ZC, ZW, KC, CC…) with expiry/OI/rollover | ❌ No free, licensed feed found. DEVXTRADES lists **no futures contracts**; it shows spot, CFD and reference series and labels each one. |
| Real-time gold/silver without OANDA | ❌ Twelve Data needs the paid Grow plan; Alpha Vantage is end-of-day. |
| Real-time oil/natural gas | Only as **OANDA CFDs** (practice account). EIA series via Alpha Vantage are daily. |
| Platinum, palladium, cocoa, heating oil | Only OANDA CFDs (platinum/palladium) — cocoa and heating oil: **DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS**. |
| Intraday forex without a key | ❌ Frankfurter is daily. Intraday FX needs OANDA practice or a Twelve Data Basic key. |
| Centralised FX volume | Does not exist (OTC market). OANDA reports tick volume; it is labelled as such. |

## 3. Live verification log (2026-12-01, from this PC)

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

## 4. How these findings are enforced in code

- `src/lib/providers/catalog.ts` — free-tier facts shown in Settings → Data Providers.
- `src/server/usage.ts` — local request budgets: Twelve Data 8/min + 800/day, Alpha Vantage 25/day (persisted in
  SQLite, so restarts do not reset them). Requests beyond the budget are refused with **RATE LIMITED**.
- `src/lib/market/timeframes.ts` — `NATIVE_TIMEFRAMES` per provider; anything else is aggregated from an exact
  divisor or reported unavailable.
- `src/lib/market/instruments.ts` — every source carries its price kind (spot / CFD / reference) and label.
- `src/server/candleCache.ts` — Alpha Vantage/Frankfurter responses cached in SQLite (6–24 h) to protect quotas.
