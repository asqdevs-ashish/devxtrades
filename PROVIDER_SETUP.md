# Provider setup

Everything in this document was checked against the providers' public endpoints while building
(2026-11). **Server-side keys only** — no credential is ever sent to the browser bundle.

## Capability matrix

Legend: ✅ implemented and reachable without credentials · 🔑 implemented, needs credentials ·
⛔ not implemented in this build.

| Provider | Asset coverage | Realtime | Historical | Depth | Auth | Cost | Display / redistribution |
|---|---|---|---|---|---|---|---|
| **Binance Spot** | crypto spot pairs (45 instruments configured) | ✅ WebSocket klines + bookTicker | ✅ 1s–1M klines | ✅ | none | free | ⚠️ not verified for public redistribution |
| **Binance USDⓈ-M Futures** | crypto perpetuals (9 configured) | ✅ WebSocket | ✅ 1m–1M | ✅ | none | free | ⚠️ not verified |
| **Coinbase Exchange** | crypto spot (8 configured) | ⚠️ REST polled (~10–30s), no browser stream | ✅ 1m/5m/15m/1h/6h/1D, aggregated for others | ✅ | none | free | ⚠️ not verified |
| **Kraken** | crypto spot (6 configured) | ⚠️ REST polled | ✅ 1m–1W | ✅ | none | free | ⚠️ not verified |
| **OANDA v20** | forex majors/minors/exotics, commodity CFDs | 🔑 REST polled pricing | 🔑 5s–1M candles | ✅ order book | 🔑 token + account id | practice free | ⚠️ broker quote licence — verify |
| **Twelve Data** | forex, commodities, economic calendar | 🔑 REST polled | 🔑 1min–1month | ⛔ | 🔑 API key | free tier limited, paid for real-time | ⚠️ plan-dependent |
| **DhanHQ (MCX)** | Indian commodity futures | ⛔ | ⛔ | ⛔ | — | — | not implemented |
| **CME / global futures** | — | ⛔ | ⛔ | ⛔ | — | licensed | not implemented |

> No provider's public **redistribution** right has been verified. Treat MarketPulse as private analysis
> tooling. If you plan to show data publicly, obtain written permission from each provider first.

---

## 1. Binance Spot — no key required

**What works now:** BTC/ETH/SOL/… spot candles, 24h tickers, order book, live kline stream.

1. Nothing to create. Start the app and the crypto section is live.
2. Verify:

   ```powershell
   curl "http://localhost:3000/api/v1/market/candles?instrument=crypto:binance:BTCUSDT&timeframe=15m&limit=5"
   ```

   Expect `"provider": "binance"`, `"status": "live"`, `"live": true`.

3. Provider docs: <https://github.com/binance/binance-spot-api-docs>

**We intentionally do not ask for a Binance API key.** Market data is public; a key would only add risk.

## 2. Binance USDⓈ-M Futures — no key required

Perpetual instruments: `crypto:binance-futures:BTCUSDT` etc. Funding rate and open interest are returned by
the futures quote endpoint. Maps to <https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info>.

Disable with `BINANCE_FUTURES_ENABLED=false`.

## 3. Coinbase Exchange — no key required

Public market data at `https://api.exchange.coinbase.com`. Instruments: `crypto:coinbase:BTC-USD`, `ETH-USD`,
`SOL-USD`, `XRP-USD`, `DOGE-USD`, `ADA-USD`, `AVAX-USD`, `LINK-USD`.

Docs: <https://docs.cdp.coinbase.com/exchange/docs/welcome>. Set `COINBASE_ENABLED=false` to hide.

## 4. Kraken — no key required

Public endpoints `https://api.kraken.com/0/public/{OHLC,Ticker,Depth}`. Instruments use Kraken's own symbols
(`XBTUSD`, `ETHUSD`, …). Docs: <https://docs.kraken.com/api/>. Set `KRAKEN_ENABLED=false` to hide.

Kraken occasionally rate-limits bursty server-side requests; the app surfaces `status: "error"` and recovers on
the next refresh.

---

## 5. OANDA v20 — Forex (and commodity CFDs)

### What you get
- Real-time-ish broker quotes for FX majors/minors/exotics and metals/energy/agriculture CFDs.
- 18 forex instruments + 16 commodity instruments already mapped to OANDA symbols (`EUR_USD`, `XAU_USD`,
  `WTICO_USD`, …).
- Bid/ask, spread, order book (position book percentage), candles from 5s to monthly.

### What it costs
A free **practice** account is enough for development. Live data is included with a funded account per OANDA's
current terms. OANDA prices are **broker quotes**, not an interbank consolidated tape.

### Steps
1. Go to <https://www.oanda.com/demo-account/> and create a **practice** account (email + password).
2. Sign in to <https://my.oanda.com>.
3. Open **Manage API Access** (left menu, sometimes under *Tools*).
4. Click **Generate** to create a personal access token. Copy it once.
5. Your **Account ID** (format `101-004-1234567-001`) is shown on the account overview / *Manage Funds* page.
6. Add to `.env.local`:

   ```env
   OANDA_ENABLED=true
   OANDA_ENV=practice
   OANDA_API_KEY=your_token_here
   OANDA_ACCOUNT_ID=101-004-1234567-001
   ```

7. Restart `npm run dev`.
8. Verify:

   ```powershell
   curl "http://localhost:3000/api/v1/market/status"
   curl "http://localhost:3000/api/v1/market/candles?instrument=forex:EUR_USD&timeframe=1h&limit=5"
   ```

   `providers[].provider == "oanda"` must show `configured: true`; candles must show `provider: "oanda"`.

Use `OANDA_ENV=live` with `https://api-fxtrade.oanda.com` only if your account/token is authorised for live data.

**Never grant trading permissions you do not need.** Read-only market-data access is sufficient; the app
places no orders.

Docs: <https://developer.oanda.com/rest-live-v20/introduction/>

---

## 6. Twelve Data — Forex, commodities, economic calendar

### What you get
- Historical/reference prices for FX and commodity symbols (`EUR/USD`, `XAU/USD`, `WTI/USD`, …).
- Quote endpoint with change %, high/low.
- Economic calendar endpoint (`/economic_calendar`) — **plan dependent**.

### What it costs
Free tier exists with low request limits; real-time and some endpoints require a paid plan. Check the current
pricing page: <https://twelvedata.com/pricing>.

### Steps
1. Sign up at <https://twelvedata.com/register>.
2. Open the dashboard → **API Keys** (or *Personal API key*).
3. Copy the key.
4. Add:

   ```env
   TWELVEDATA_ENABLED=true
   TWELVEDATA_API_KEY=your_key_here
   ```

5. Restart and verify `/api/v1/market/status` shows `twelvedata.configured: true`.
6. Calendar check: open `/calendar` (or `/api/v1/calendar`). If your plan lacks the endpoint, the page stays
   empty with an explanatory note — no fabricated events.

Docs: <https://twelvedata.com/docs>

### Choosing between OANDA and Twelve Data
Both are listed as sources per instrument; the resolver uses the first **configured** one, and OANDA is first
in the list. Disable one to force the other.

---

## 7. DhanHQ (MCX) — not implemented

`DHAN_ENABLED` / `DHAN_CLIENT_ID` / `DHAN_ACCESS_TOKEN` exist in `.env.example` as placeholders only. No adapter
was written: the MCX instrument master and feed semantics (lot sizes, expiries, market hours) need verification
against Dhan's current v2 docs and a live account, which was not available during this build. The UI shows the
commodity instruments as OANDA/Twelve Data reference prices instead, never as MCX futures.

## 8. Futures / CME data — not implemented

No CME Globex feed or licensed futures provider is integrated. Commodity instruments in this build are
**spot/CFD reference prices**. They are not COMEX/NYMEX contracts, have no expiry/multiplier metadata beyond a
display `contractSize`, and must not be treated as futures.

---

## 9. Demo mode

Set `DATA_MODE=demo` in `.env.local`, or use the **LIVE / DEMO** toggle in the top bar.

- Deterministic generator seeded from the instrument id (stable across reloads within a time bucket).
- Every payload carries `provider: "demo"`, `status: "demo"`, `live: false`.
- A purple **DEMO** banner is shown on the chart; the top bar chip changes too.
- Demo data is never used to backfill a live series, and live mode never silently falls back to demo.

Demo depth/order book is empty by design — nothing is simulated beyond candles and quotes.