# Project status

Last updated: 2026-11-28 · build `next 16.4.6` · commit state: working tree

States: **NOT STARTED · IN PROGRESS · BLOCKED · COMPLETED · VERIFIED**
(`VERIFIED` = exercised by an automated check or a live request, not merely written.)

| Phase | Scope | Status | Evidence |
|---|---|---|---|
| 0 | Repository inspection, architecture, dependency research | COMPLETED | repo was empty; stack and scope decisions recorded in `ARCHITECTURE.md` |
| 1 | Project foundation, PWA shell, design system, settings persistence | VERIFIED | build + Playwright manifest/SW tests |
| 2 | Market data framework, Binance spot + futures live | VERIFIED | live candles/quotes/depth via API and WS in the browser |
| 3 | Forex + commodity providers (OANDA, Twelve Data) | BLOCKED (credentials) | adapters complete; `not_configured` path verified with exact missing keys |
| 4 | Charting workspace, historical/live candles, layouts | VERIFIED | E2E chart render, desktop/mobile screenshots |
| 5 | EMA + indicator engine (40 indicators) | VERIFIED | 17 unit tests incl. EMA reference values; live legend values |
| 6 | Drawing tools + persistence | VERIFIED | E2E horizontal line + rectangle persist across reload |
| 7 | Watchlists, multi-chart layouts, symbol browser | VERIFIED | mobile watchlist sheet test; manual desktop review |
| 8 | Screeners + volume profile | VERIFIED (profile: partial) | screener E2E against live data; visible-range profile rendered |
| 9 | Alerts + notifications | COMPLETED (client-side only) | alert creation E2E; delivery limited to in-app/browser notification |
| 10 | Paper trading + risk calculators | VERIFIED | paper order E2E; 9 risk unit tests |
| 11 | Strategy builder + backtesting | VERIFIED | 6 backtest unit tests (fills, fees, stop-first, no look-ahead) |
| 12 | Economic calendar + news | BLOCKED (provider plan) | `/calendar` renders `not_configured` honestly; no news provider |
| 13 | Admin/monitoring | COMPLETED (reduced) | `/status` provider matrix + probes; no DB/Redis metrics because none exist |
| 14 | Responsive + PWA verification | VERIFIED | 14 E2E incl. offline cold reload, mobile nav, install primitives |
| 15 | QA, optimisation, docs, handover | VERIFIED | tsc/lint/build/vitest/e2e all green; 10 docs + OpenAPI written |

## Current known failures

None in the automated suites. Open external dependencies:

1. OANDA/Twelve Data credentials — required for live forex/commodity data and the calendar.
2. Public redistribution licensing — unverified for every provider; run privately.
3. Background alert delivery — requires a server worker + Web Push keys, not built.

## Deliberate scope decisions

- Single Next.js app instead of `apps/web + apps/api + apps/worker` monorepo: everything must be runnable and
  verifiable on one machine.
- No PostgreSQL/Redis/BullMQ: persistence is browser-local; the trade-off is documented in
  `KNOWN_LIMITATIONS.md` rather than faked with unused infrastructure.
- Custom canvas chart engine instead of KLineCharts/lightweight-charts: drawing hit-testing and position tools
  needed direct coordinate control.

## Next milestones (if the project continues)

1. Add Postgres + Drizzle/Prisma and move watchlists/drawings/alerts/paper accounts server-side (schema is sketched
   in the original brief; not created yet).
2. Extract a worker that keeps Binance/FX streams open and evaluates alerts, then Web Push (VAPID) delivery.
3. Server-side candle store for gap-free history and faster initial chart loads.
4. Gann/Elliott/pattern drawing tools and Kagi/P&F chart types.
5. Forex-aware backtest P&L (pip value, lot size, swap) and futures rollover modelling.