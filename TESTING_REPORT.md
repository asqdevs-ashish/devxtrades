# Testing report

All results below were produced by running the commands in this repository on Windows 11 (Node 24.22,
Git Bash), against the **production build** served by `next start` on port 3210, on 2026-11-28.

## 1. Summary

| Check | Command | Result |
|---|---|---|
| TypeScript strict | `npx tsc --noEmit` | ✅ clean (0 errors) |
| ESLint | `npm run lint` | ✅ clean (0 errors, 0 warnings) |
| Production build | `npm run build` | ✅ compiled, 19 routes (10 static, 9 API) |
| Unit tests | `npx vitest run` | ✅ 4 files, **37/37 tests passed** |
| E2E (production build) | `BASE_URL=http://localhost:3210 npx playwright test` | ✅ **14 passed, 6 skipped, 0 failed** (20 tests, desktop + mobile projects, 41.8s) |
| Live provider probes | `curl` against `/api/v1/...` | ✅ Binance live, Coinbase/Kraken live (manual), forex correctly `not_configured` |
| PWA primitives | Playwright test | ✅ manifest 200, mime `application/manifest+json`, all icons 200, SW scope `/` |
| Offline behaviour | Playwright test | ✅ banner appears, cold offline reload still renders shell, banner clears on reconnect |
| Visual review | Playwright screenshots | ✅ desktop + mobile inspected; volume profile POC/VAH/VAL rendered |

### Skipped tests (intentional, not failures)

6 skips come from viewport-specific `test.skip` guards:

- mobile project skips: timeframe-change persistence, drawing persistence, paper order, alert creation, screener
  (these interactions are desktop-toolbar driven; mobile equivalents are covered by the mobile-navigation test);
- desktop project skips: the mobile watchlist-sheet test.

## 2. Unit test coverage (37 tests)

| File | Tests | What is asserted |
|---|---|---|
| `src/lib/indicators/math.test.ts` | 17 | EMA reference values and seeding, SMA/WMA/HMA/RMA/DEMA/TEMA, RSI, MACD, ATR, Supertrend, ADX, StDev, VWAP, volume profile (POC/VAH/VAL), causal alignment (no future reads) |
| `src/lib/risk/risk.test.ts` | 9 | pip size/value for JPY and non-JPY pairs, lot sizing, risk amount, R:R, stop/target distances, trade costs |
| `src/lib/backtest/backtest.test.ts` | 6 | next-bar-open fill, no look-ahead, stop-first when both touched, fees/slippage applied, trailing stop, metric maths |
| `src/lib/paper/paper.test.ts` | 5 | market/limit/stop fills, SL/TP exits, fees, equity and realized P&L |

Run:

```powershell
npx vitest run
# or
npm test
```

## 3. E2E coverage (Playwright)

`e2e/marketpulse.spec.ts`

1. chart renders with live candles and no console errors (waits for `EM` legend + canvas paint);
2. timeframe change is applied and persisted (desktop only);
3. horizontal line **and** rectangle drawing persists across reload (desktop only);
4. indicator manager adds an EMA instance;
5. mobile navigation exposes the watchlist sheet (mobile only);
6. screener runs against live crypto data (desktop only).

`e2e/pwa-and-trading.spec.ts`

7. manifest, icons and service worker are installable primitives;
8. offline banner appears, shell survives a cold reload offline, banner clears on `online`;
9. paper market order creates a position (desktop only);
10. alert creation is persisted (desktop only).

Run against a running server:

```powershell
npm run build; npm start          # terminal 1
$env:BASE_URL="http://localhost:3000"; npm run test:e2e   # terminal 2
```

Without `BASE_URL`, `playwright.config.ts` starts its own server on port **3211**. Do not run it while another
dev server holds the same `.next` directory — use `BASE_URL` in that case.

## 4. Market data verification performed manually

Executed against the production server:

```text
GET /api/v1/market/candles?instrument=crypto:binance:BTCUSDT&timeframe=15m&limit=3
→ provider "binance", status "live", live true, exchangeTs present, 3 candles

GET /api/v1/market/candles?instrument=forex:EUR_USD&limit=3
→ provider "oanda", status "not_configured", live false, candles [], note lists the exact missing env vars

GET /api/v1/market/quote?instruments=crypto:binance:ETHUSDT,crypto:kraken:XBTUSD
→ both quotes returned with separate provider/providerSymbol identities
```

Coinbase (`crypto:coinbase:BTC-USD`), Kraken and Binance Futures were also probed during development and
returned live data; Kraken intermittently returns `status: "error"` under parallel bursts and recovers.

**Not verified:** OANDA and Twelve Data paths with real credentials (no keys available in this environment).
Their code paths were exercised for the `not_configured` state and the request shape, not against a live account.

## 5. What was **not** tested

- No automated integration suite for provider adapters (manual `curl` only), no recorded HTTP fixtures.
- No database/Redis/queue tests — those components do not exist in this build.
- No push-notification delivery test (no server sender).
- No load/performance benchmarks. Chart smoothness was reviewed visually, not measured.
- No Safari/iOS device run. Desktop Chrome and a 390×844 mobile Chrome emulation were used.
- No multi-user/auth tests (no auth layer).

## 6. Dependency audit

`npm audit` is not part of CI here. Run it before deployment:

```powershell
npm audit --omit=dev
```

Any remaining advisory should be evaluated against the actual usage (the app uses no DB drivers or auth
libraries).