# Provider plan crash — root cause and fix (2026-12-07)

## Symptom

After the Twelve Data key was saved in Settings, the running `npm run dev` logged, every few seconds:

```
⨯ TypeError: Cannot read properties of undefined (reading 'plan')
    at twelveDataPlan (src/lib/providers/twelvedata.ts:130:25)
    at twelveDataServesCommodities (src/lib/providers/twelvedata.ts:138:20)
    at planRestriction (src/lib/providers/index.ts:106)
    at usable (src/lib/providers/index.ts:113)
    at resolveInstrument (src/lib/providers/index.ts:196)
    at fetchQuoteFor (src/lib/providers/index.ts:410)
GET /api/v1/market/quote → 500
```

(first at 00:59:47 after server start in `.next/dev/logs/next-development.log`, still repeating 2½ hours later)
and the browser showed "Cannot reach the DEVXTRADES server — live feeds unavailable."

## Exact exception

`twelveDataPlan()` read `getProviderConfig("twelvedata").options.plan`. `options` was **`undefined`**, so reading
`.plan` threw `TypeError: Cannot read properties of undefined (reading 'plan')` (column 25 = the `.plan` access).

## Root cause

`getProviderConfig()` can never build a config without `options` (`parseOptions()` always returns an object). The
object came from its **memo**:

1. The memo is stored on `globalThis.__devxProviderMemo` so every route bundle shares it. `globalThis` also
   survives `next dev` hot reloads.
2. `options` was added to `ProviderRuntimeConfig` in the Twelve Data credit work (same day) while your `npm run dev`
   kept running (started 06:52 with Twelve Data "not configured"; `.env.local` reloaded 07:15).
3. Config objects built by the **older** module code — no `options` field — stayed in, or were put back into,
   that shared memo. The background **alert worker** is one long-lived holder of old code: its timer is created
   once at boot (`instrumentation.ts`), is kept on `globalThis`, and kept calling the boot-time code after every hot
   reload.
4. After the key was saved, Twelve Data counted as configured, so `usable()` reached `planRestriction()` for
   XAU/USD → `twelveDataPlan()` → the old object → `options` undefined → TypeError.
5. `fetchQuoteFor()` caught provider errors only around the adapter call, not around provider selection, so the
   exception rejected `Promise.all` in the quote route → HTTP 500 for the **whole** watchlist batch. The same
   exception in `providerStatuses()` made `/market/status` 500, and the browser treated any failed status check
   as "Cannot reach the DEVXTRADES server".

Reproduced exactly by `src/lib/providers/provider-errors.test.ts` → "a memo entry without `options`…": before the
fix it failed with the same TypeError and the same stack (twelvedata.ts:130:25 → :138 → index.ts:106 → :113 →
:196 → :410).

## Fix (not a suppressed exception)

| Layer | Change |
|---|---|
| Root cause | `ProviderRuntimeConfig.shape` + `PROVIDER_CONFIG_SHAPE`: a memo hit is used only if it was built by the current code (shape version, `credentials` and `options` objects); anything else is rebuilt. `parseOptions()` maps NULL / empty / invalid JSON / arrays / scalars to `{}`. |
| Root cause (dev) | The alert worker's single timer now runs `state.cycle`, re-installed by every evaluation of `alertWorker.ts`, so it always runs the newest code instead of boot-time code. |
| Plan info | `twelveDataPlan()` validates the stored plan: missing → Basic (`default`); non-text or unrecognised → `invalid`, no commodities, with a note; only Grow / Pro / Ultra / Enterprise enable commodities. Returns `commodities` explicitly. |
| Containment | `planRestriction()` fails closed (Twelve Data not used for commodities) and logs the error once; `providerStatuses()` reports an unreadable provider with `error` and keeps the others; `fetchSeries()` / `fetchQuoteFor()` never throw (unexpected errors → `status: "error"`, `errorCode: "INTERNAL"` for that instrument, logged); market routes return JSON 500 with the route name for anything else. |
| Errors | New `status: "unavailable"` and `errorCode` on quotes / series: `PROVIDER_NOT_SUPPORTED` (configured provider, plan does not include it — Twelve Data Basic + gold/silver, or the provider's own "available starting with Grow"), `DATA_UNAVAILABLE` (no source / unknown id / no data), `NOT_CONFIGURED`, `UNSUPPORTED_TIMEFRAME`, `AUTH_FAILED`, `RATE_LIMITED`, `NETWORK`, `UPSTREAM`, `INTERNAL`. `noSource: true` when nothing was selected; `alternatives[].notSupported` for plan limits. |
| Frontend | `ApiError` (server answered with an error) vs `ServerUnreachableError` (no answer). "Cannot reach the DEVXTRADES server" only for the latter; a 5xx shows "The DEVXTRADES server is running but its status check failed: …" and an ERROR badge; chart refresh failures are DISCONNECTED only when unreachable. UNAVAILABLE badge; chart message + Settings link; source picker "auto (none available)" and "(not on this plan)". |

Twelve Data Basic is still never selected for commodities; XAU/USD uses OANDA (practice) or Alpha Vantage
(end-of-day) when configured, otherwise it says which of them to configure.

## Files changed

Server: `src/server/credentials.ts`, `src/server/alertWorker.ts`, `src/lib/providers/twelvedata.ts`,
`src/lib/providers/index.ts`, `src/lib/market/types.ts`, `src/lib/api/respond.ts`,
`src/app/api/v1/market/{quote,candles,status}/route.ts`.
Client: `src/lib/client/api.ts`, `src/hooks/useStatus.ts`, `src/hooks/useMarketSeries.ts`,
`src/components/{PwaManager,AppTopBar,ui,ProviderUsage,WatchlistPanel,Screener}.tsx`,
`src/components/chart/ChartPanel.tsx`, `src/components/markets/MarketsBrowser.tsx`,
`src/components/panels/PaperPanel.tsx`.
Scripts: `scripts/env.mjs`, `scripts/env-check.mjs` (duplicate-variable warning).
Tests: `src/lib/providers/provider-errors.test.ts` (new), `src/lib/client/api.test.ts`,
`src/lib/providers/twelvedata.test.ts`, `e2e/provider-errors.spec.ts` (new), `e2e/provider-errors-real.spec.ts`
(new, opt-in), `e2e/support/twelvedata-mock.mjs` (invalid-key mode), `e2e/twelvedata-real-key.spec.ts`.
Docs: `API_DOCUMENTATION.md`, `ARCHITECTURE.md`, `KNOWN_LIMITATIONS.md`, `PROJECT_STATUS.md` (57–62),
`TESTING_REPORT.md` (§3.8), `ENV_SETUP_HINGLISH.md`.

Not changed: `.env.local`, `APP_ENCRYPTION_KEY`, saved credentials, `data/devxtrades.db`.

## Verification (2026-12-07)

| Check | Result |
|---|---|
| `npm run typecheck` · `npm run lint` | 0 errors · 0 warnings |
| `npm test` | 16 files, **177/177** (32 new: `provider-errors.test.ts` 28, `api.test.ts` 4) |
| `npm run build` | compiled, 0 warnings |
| `npm run test:e2e` | **64 passed, 0 failed, 0 flaky**, 60 skipped (device guards + 3 opt-in real-key tests), 7.9 min |
| Real keys (`e2e/provider-errors-real.spec.ts`, DB copy, deleted after) | Twelve Data Test: connected, plan **basic**; BTC/USDT Binance LIVE; EUR/USD Twelve Data LIVE; XAU/USD **Alpha Vantage** HISTORICAL; XAU/USD 1h `UNSUPPORTED_TIMEFRAME` (Alpha Vantage is end-of-day); Twelve Data requests: api_usage, price, quote EUR/USD — **none for gold** |
| Your running `npm run dev` (port 3000) | after hot reload: `/market/status` HTTP 200, no `reading 'plan'` error logged after the fix |

## Found on the way (not changed)

`.env.local` defines `APP_ENCRYPTION_KEY` twice with **different** values (lines 4 and 11). Line 11, the last one,
is the one in use, and it is the one that decrypts both keys saved in Settings (Twelve Data, Alpha Vantage); line 4
decrypts neither. Do not delete line 11. `npm run env:check` now warns about this.
