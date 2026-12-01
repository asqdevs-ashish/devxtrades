# Project status

Last updated: **2026-12-01** · Next.js 16.4.6 · React 19.2 · Node 24.22 · branch history in local git (`git log`).

## Phase summary

| Phase | Scope | Status |
|---|---|---|
| 0 | Audit of the MarketPulse codebase, baseline (tsc + 37 unit tests green), git baseline snapshot | COMPLETED |
| 1 | Free API research (official pages + live probes) → `FREE_API_RESEARCH.md` | COMPLETED |
| 2 | SQLite + migrations, AES-256-GCM credential store, free-tier budgets, candle cache | VERIFIED |
| 3 | Providers: Binance spot/USDⓈ-M/COIN-M, Coinbase, Kraken, Frankfurter (live); OANDA, Twelve Data, Alpha Vantage (key-gated) | VERIFIED / BLOCKED on keys |
| 4 | Settings → Data Providers, Notifications, Data & backup | VERIFIED |
| 5 | Workspace persistence in SQLite (offline cache, legacy MarketPulse migration) | VERIFIED |
| 6 | Charts: timeframe correctness, live aggregation, source selector, status banners, replay, CSV | VERIFIED |
| 7 | Indicators: Wilder fixes, references, templates, value area | VERIFIED |
| 8 | Drawings: 47 tools, magnet, object tree, undo/redo | VERIFIED |
| 9 | Server-side alert worker + Web Push | VERIFIED (push needs VAPID keys) |
| 10 | Rebrand DEVXTRADES, Docker removal, docs | COMPLETED |
| 11 | Tests: 93 unit, 27 E2E (production build) | VERIFIED |

## Bugs found and fixed in the existing code

1. Binance spot listed `45m` / `3h` as native — Binance rejects them (`-1120`); charts on those timeframes failed.
2. 5s/15s/30s charts fetched **1-minute** bars and showed them as seconds bars (all crypto adapters); Kraken 6h was
   built from 4h bars that cross 6h boundaries; Twelve Data / OANDA silently fell back to 1h for unsupported
   timeframes.
3. Weekly aggregation buckets started on Thursday (epoch-aligned) instead of Monday.
4. Binance USD-M futures bid/ask were `NaN` (24h ticker has no bid/ask fields).
5. USD-M futures price precision was hard-coded to 3 decimals for every contract.
6. **Binance changed its USD-M WebSocket routing**: klines no longer stream on `fstream…/stream` → live futures
   candles froze. Now `/market/stream` (klines) + `/public/stream` (book ticker).
7. Alerts: `crosses above/below` behaved like `>`/`<` (fired on every check while above).
8. **RSI** and **ADX** seeded Wilder's average with a dummy zero for bar 0 (RSI differed from the published
   StockCharts values by ~0.3 points); ADX smoothing included zero DX values; historical volatility included a fake
   0 % return.
9. Fib "fan" drew horizontal retracement lines; "extension" ignored point C.
10. Volume-profile value area was built from the largest buckets anywhere instead of expanding from the POC;
    profiles were drawn for zero-volume series.
11. Several catalogue commodities pointed at OANDA symbols that are not in OANDA's commonly listed CFD set
    (heating oil, coffee, cocoa, cotton — could not be confirmed without an account); they now show
    "DATA NOT AVAILABLE" or use a verified free reference series instead.
12. Service worker cached JS cache-first, pinning stale code after updates.

## Open external dependencies

- Your free keys (Alpha Vantage, Twelve Data) and/or an OANDA practice account to activate forex intraday and
  commodities. See `FREE_PROVIDER_SETUP.md`.
- `npm run vapid` if you want Web Push.
