# Known limitations

Everything listed here is either an external constraint (free-tier data, regional eligibility, licensing) or a
feature that is not implemented in this build. Nothing below is presented as working in the app.

## 1. Market data (free-tier reality)

| Area | Limitation |
|---|---|
| Commodity **futures** (COMEX/NYMEX/ICE/CBOT) | No free licensed feed exists → no futures contracts, no expiry/rollover/OI for commodities. Spot, CFD and reference series are offered instead and labelled. |
| Real-time gold/silver/oil/gas/agri | Only via **OANDA practice CFDs** (if OANDA serves your country/division). Without OANDA: Alpha Vantage end-of-day (HISTORICAL). |
| Twelve Data Basic | Commodities market data is **not** on the free plan; 8 requests/min and 800/day; WebSocket is an 8-symbol trial and is not used. |
| Alpha Vantage free | 25 requests/day; FX intraday is premium; energy/agri series are single daily or monthly values (no OHLC, no volume). |
| Frankfurter (ECB) | One fixing per business day; no bid/ask, no intraday. |
| Heating oil, cocoa | DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS. |
| Platinum, palladium | OANDA CFDs only. |
| OANDA eligibility | Depends on country of residence; India eligibility could not be verified from official pages. Not bypassed. |
| Provider keys verified? | OANDA, Twelve Data and Alpha Vantage adapters are implemented and tested against their documented formats and error paths, but **not against a real account** (no keys were available). Use Settings → Test connection after adding your key. |
| Coinbase / Kraken | REST polling (≈10 s), not WebSocket streaming in this build. |
| FX volume | Tick volume (OANDA) or none; labelled — never shown as centralised volume. |
| Volume profile | Visible-range profile only; needs real volume (hidden for reference series). No fixed-range or session profile. |
| Redistribution | Personal use only. No provider licence permits public redistribution on the free tiers. |
| Binance access | Works from this PC (2026-12-01). Binance is geo-blocked in some countries. |

## 2. Charting & drawings

- Kagi / Point & Figure, footprint / order-flow: not implemented.
- Chart **comparison** (overlaying a second symbol): not implemented.
- **Candlestick pattern detection** (auto-labelled hammer/engulfing…): not implemented. Manual pattern drawing
  tools (Elliott, ABCD, H&S) are available.
- Multi-timeframe EMA inside one chart (e.g. 4H EMA on a 15m chart): not implemented — use a second chart slot.
- Drawing-based alerts (alert when price crosses a trendline): not implemented.
- Timezone selection: chart uses the browser's local timezone; `settings.timezone` exists but no UI to change it.
- Renko/range/line-break are derived (flagged non-executable).
- Touch: drawing works with tap-points; brush/highlighter need drag; tested in Playwright Pixel 7 emulation, not
  on a physical phone.

## 3. Alerts & notifications

- The worker runs inside the DEVXTRADES Node process: **paused** when the process stops or Windows sleeps; nothing
  runs while the PC is off.
- Web Push requires `npm run vapid` and a secure origin (`localhost` works; phones on LAN need HTTPS, not
  provided).
- Email / webhook / Telegram delivery: not implemented.
- Alert timeframes on end-of-day sources evaluate on daily bars only.

## 4. Paper trading & backtesting

- Paper: no leverage/margin enforcement, liquidation, funding/swap accrual, partial closes or OCO.
- Backtest P&L is in quote-currency units: no forex pip-value conversion into the account currency, no lot-size
  rounding, no swap, no perpetual funding, no futures contract multipliers/rollover, no partial fills,
  no multi-symbol portfolio, no walk-forward optimisation. (The **long/short drawing tool** and risk calculator do
  show pips and lots.)

## 5. Other modules

- Economic calendar: only with a Twelve Data plan that exposes `/economic_calendar`; otherwise *not configured*.
- News: not implemented (Alpha Vantage's free news endpoint would consume the 25/day budget).
- Pine-like scripting: not implemented.

## 6. Platform

- iPhone "Add to Home Screen" and Android install need HTTPS from the phone's point of view; this local setup
  serves plain HTTP on 127.0.0.1. Windows desktop install (Chrome/Edge) works on `http://localhost`.
- Single user by design: no accounts or authentication. Don't expose the server to the internet.
- The Next.js dev server's offline mode is not representative; offline behaviour is tested against the
  production build (`npm run build && npm start`).
