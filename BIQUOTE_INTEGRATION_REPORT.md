# BiQuote integration (2026-12-07)

BiQuote (https://biquote.io/docs/) is a **keyless public** feed of MetaTrader 5 broker quotes: forex, gold, silver,
platinum, palladium, oil, natural gas and base metals. DEVXTRADES uses it as a provider like the others
(`src/lib/providers/biquote.ts`). REST gives the history and the live SignalR hub gives ticks and closed candles.

## 1. What BiQuote actually returns (checked against the live API on 2026-12-07)

| Item | Behaviour |
|---|---|
| `GET /api/{symbol}/ohlc?interval=&limit=&to=` | `{symbol, interval, bars}`. Bars are **newest first**, and the bar in progress has `isOpen: true`. `limit` may return one bar more. `to` is inclusive and pages back. Rolling windows: 300×1m, 288×5m, 192×15m/30m, 168×1h, 180×4h, 500×1d. An invalid interval → 400 with `validIntervals`. An unknown symbol → 200 with no bars |
| `GET /api/latest?symbols=A&symbols=B` | Ticks keyed by symbol (a missing key means the symbol is not carried). `marketState` is open or closed; there are also `stale`, `quoteAgeSeconds`, `lastQuoteAt` and `timestamp` (ISO UTC, 1-s resolution) |
| Tick fields | `last` and `volume` are always 0, so DEVXTRADES uses **`mid`** for the price and **`tickVolume`** for bar volume. `time` is in MetaTrader format ("2026.12.07 06:44:26"), which `Date.parse` reads as LOCAL time. It is never parsed: only ISO `timestamp` / `openTime` with an explicit Z/offset are accepted |
| `/api/symbols?quotedWithinDays=7`, `/api/active` | Catalogue (`hasData`) and the symbols quoting right now: used by Settings → Test connection |
| Limits | 15 000 requests/min. A 429 carries `Retry-After`, which DEVXTRADES honours with a cooldown. A 503 is their outage. A 404 means unknown or older than 7 days |
| Hub `https://biquote.io/hubs/tick` | `Subscribe(symbols)` sends one **seed** tick (the last known quote, even on a closed market), then `ReceiveSubscriptionState [{symbol, state, quoteAgeSeconds, seeded}]`, then `ReceiveTick` on every update. `SubscribeCandles(symbols, interval)` sends `ReceiveCandle` once per **closed** candle, about 1 s after the boundary. An invalid interval raises a HubException. Subscriptions do **not** survive a reconnect |
| CORS | Open to every origin **without credentials**. The SignalR client must use `withCredentials: false`, otherwise the browser blocks negotiate ("Failed to fetch") |

## 2. Instruments

Every symbol was checked against `/api/symbols` and `/api/active`. The connection test repeats this check each time
it runs.

| DEVXTRADES | BiQuote | Source order (first configured wins; the chart's source picker can choose any) |
|---|---|---|
| XAU/USD, XAG/USD | XAUUSD, XAGUSD | OANDA → **BiQuote** → Alpha Vantage (EOD) → Twelve Data (paid Grow+ only) |
| XPT/USD, XPD/USD | XPTUSD, XPDUSD | OANDA → **BiQuote** |
| WTI/USD, Brent/USD, NG/USD | USOIL, UKOIL, XNGUSD | OANDA → **BiQuote** |
| Copper/Aluminium/Zinc/Nickel/Lead (new) | XCUUSD, XALUSD, XZNUSD, XNIUSD, XPBUSD | **BiQuote only**: USD per tonne (inferred, since BiQuote does not state units), so kept apart from OANDA copper (USD per lb) |
| 19 forex pairs (majors, minors, TRY/ZAR/MXN/SGD) | EURUSD, GBPUSD, … | OANDA → Twelve Data → **BiQuote** → Alpha Vantage → Frankfurter |
| USD/INR | — | Not on BiQuote: `hasData` flapped to false and the spread was about 1.5 % |

With no key configured anywhere, gold, silver, oil and forex now get **live intraday data** from BiQuote. Forex stays
on Twelve Data or OANDA when you configured one of them. Pick "BiQuote" in the chart's Source dropdown to use it
instead.

Timeframes: 1m, 5m, 15m, 30m, 1h, 4h and 1D are native. 3m, 45m, 2h, 12h and 1W are aggregated from the native base
(e.g. 3m from 1m), because BiQuote has no interval for them.

## 3. Live data flow (browser)

1. The chart loads its **history over REST** first (`/api/v1/market/candles` → BiQuote OHLC + one batched
   `/api/latest`).
2. Only when that history is on screen and the series provider is `biquote` does the chart subscribe to the hub. It
   uses **one shared SignalR connection per page**, with reference-counted `Subscribe` / `SubscribeCandles` (the base
   interval of the chart timeframe, `1D` → `"1d"`). The SignalR client is code-split and loaded only for BiQuote
   charts.
3. `ReceiveTick` updates the open bar. The bar is chosen by **the tick's own UTC timestamp**, not the PC clock: in the
   same bucket, high/low widen and the close follows; a later bucket opens a new bar; an older one is ignored. Ticks
   are applied in 120 ms batches, so indicators are recomputed once per batch.
4. `ReceiveCandle` replaces the closed bar with BiQuote's own bar, the same bar the REST OHLC returns. On an aggregated
   timeframe it can only widen high/low.
5. Reconnect: automatic, with backoff (1 s → 30 s) that never gives up while a chart needs it. After every reconnect
   the subscriptions are renewed and the chart **refetches REST** to fill the gap. While the stream is not connected,
   REST is polled every 30 s. While it is connected, there is one REST reconciliation every 5 min and the quote is not
   polled at all.
6. The connection stops 15 s after the last BiQuote chart closes.

## 4. Status rules: never LIVE without live data

| Situation | Badge |
|---|---|
| REST says `marketState: closed` | **CLOSED** (the server overrides the age check, and the quote is `live: false` with no 24h change) |
| REST tick flagged stale, or older than 5 min | **STALE** |
| Tick request failed (bars came, price state unknown) | **STALE** |
| Stream connected, subscription `closed` | **CLOSED**. The seed tick (last quote) never counts as live |
| Stream connected, subscription `unknown` | **UNAVAILABLE** |
| Stream connected, REST said closed after the last real tick (e.g. gold's daily break) | **CLOSED** |
| Stream connected, no real tick for 2 min | **STALE**, plus an immediate REST check |
| Stream connected, real ticks arriving | **LIVE** |
| Stream not connected | The REST status above, with "stream connecting… / reconnecting…" next to the badge |
| BiQuote down (5xx/network) | **ERROR / DISCONNECTED** with the reason; old bars are not relabelled LIVE |

The chart header shows `● stream`, `stream · market closed` or `stream reconnecting…`. Hover over it for the last
tick time and the last error. Settings → Data Providers → BiQuote shows **Health**: the last successful REST call,
the last error and any rate-limit pause.

## 5. Tests

- Unit: `src/lib/providers/biquote.test.ts` (19) and `src/lib/market/biquote.test.ts` (15) cover parsing,
  newest-first → ascending, malformed bars, all timeframes and aggregation, batching, closed/stale/unknown,
  429/503 and cooldown, the connection test, tick and candle merging, and the status rules.
- E2E, hermetic: `e2e/biquote.spec.ts`. REST is mocked in the server process (`e2e/support/biquote-mock.mjs`) and the
  SignalR hub in the browser (`e2e/support/biquote-hub.ts`, the real JSON hub protocol over a routed WebSocket). It
  covers:
  - gold and silver on every timeframe over the API;
  - the Settings test and health;
  - XAU 1m history-first then live (same-minute ticks, new minute, ReceiveCandle replaces the bar, EMA and drawing
    kept, no reload);
  - XAG on all 7 native timeframes;
  - reconnect with re-subscription and REST refetch;
  - closed market never LIVE;
  - a 503 outage.
- Real API (manual, 2026-12-07, isolated server with OANDA/TD/AV off):
  - Gold and silver on 1m…1W were live from BiQuote, ascending, with gaps only at market breaks.
  - In the browser, at 07:04 UTC two 1m charts went from 301 to 302 bars without a reload.
  - The closed bars 07:00–07:03 matched BiQuote REST exactly (OHLC and tickVolume).
  - Live quotes came through for XAU, XAG, USOIL, UKOIL, EURUSD and GBPUSD.

## 6. Limits

- These are **broker CFD quotes** (one MT5 feed), not exchange prices or futures. Volume is **tick volume** (price
  updates per bar), not traded volume.
- History is limited to BiQuote's rolling windows (e.g. 300 one-minute bars, about 5 h). Older bars come back over
  `to` paging only as far as BiQuote keeps them.
- The hub is public and unauthenticated. If it is unreachable (firewall, proxy), charts fall back to REST every
  30 s and say "stream connecting…".
- `BIQUOTE_ENABLED=false` in `.env.local`, or the Settings toggle, switches BiQuote off.
