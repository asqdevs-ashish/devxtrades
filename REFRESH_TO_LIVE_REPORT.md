# Refresh-to-live + Go to real-time report (Hinglish)

Date: **2026-12-06** · Project: `E:\trade-a2` · Production build verified (Playwright + manual browser check).

## 1. Kya badla

- Right-click menu ka **Refresh chart** (aur chart header ka ⟳ button) ab sirf data reload nahi karta. Woh
  **latest market data laata hai, seedha newest candle par jaata hai aur live auto-follow on kar deta hai**.
- Zoom (bar spacing) **wahi rehta hai**: "Fit all data" nahi hota, poora history zoom-out nahi hota.
- Timeframe, chart type, global EMA, baaki indicators, drawings, colours, theme, panel sizes, layout: sab **as-it-is**.
- **Reload application** alag hi rehta hai: state save karke page reload (workspace wapas restore).
- **Go to real-time** button ab saaf label ke saath dikhta hai ("Go to real-time"); chart-nav toolbar mein bhi ek
  "Scroll to latest bar" button hai (live par ho to disabled).
- Feed live nahi hai (DISCONNECTED / STALE / HISTORICAL …) to button jhooth nahi bolta: **"Go to latest · DISCONNECTED"**
  (orange), aur status badge bhi sahi state dikhata hai. Refresh fail ho to "LIVE" badge nahi rehta.

## 2. Refresh chart, step by step (code: `refreshChart` in `src/components/chart/ChartPanel.tsx`)

1. **Preserve**: kuch reset nahi hota. Sirf bar replay chal raha ho to band hota hai (newest candle dikhana hai).
2. Turant **already loaded newest candle par jump** + auto-follow on (offline mein bhi kaam karta hai).
3. Provider se **latest candles** (`/api/v1/market/candles`) + **latest quote** (`/market/quote`) + provider status.
4. **Reconcile**: naya window purane tail ko replace karta hai (`mergeLatest`): same timestamp dobara nahi banta,
   pehle load ki hui purani history rehti hai. Live WebSocket **open ho to dobara connect nahi hota** (duplicate
   subscription nahi); dropped/stalled ho to ek hi naya connection.
5. Fresh candles aate hi chart dobara newest candle par align hota hai (agar beech mein naya bar bana ho).
6. Right side par normal spacing (≈60 px / 3+ bars) taaki live candle aaram se dikhe.
7. **Auto-follow on**: naye ticks aate rahenge aur chart unke saath chalega.
8. Price scale: auto tha to auto. Manual price scale (aapne axis drag kiya tha) **rakha jaata hai agar latest candle
   us range mein hai**; nahi to sirf main price pane auto ho jaata hai (warna live candle screen ke bahar hota).

Toast: live feed par "Chart refreshed · live"; feed live nahi to "Showing the latest available candle (feed: STALE …)".
Kabhi "live" claim nahi hota jab feed live na ho.

## 3. Disconnected / unavailable data

- Refresh fail (server / provider unreachable): toast **"Refresh failed … Showing the latest cached candle; your chart
  settings are unchanged."**, chart blank **nahi** hota, latest available candle right edge par, badge
  **DISCONNECTED**, top bar badge bhi **DISCONNECTED** (LIVE nahi), live stream ke liye reconnect try.
- Jab dobara data aata hai (REST ya stream), DISCONNECTED apne aap hat jaata hai.
- HISTORICAL sources (ECB daily) par "Go to latest · HISTORICAL" dikhta hai: yeh live price nahi hai.

## 4. Live-follow rules (har chart panel alag)

| Action | Result |
|---|---|
| Chart ko left/right drag karke history mein jaana | auto-follow **off**; naye ticks aapko wapas live par nahi kheenchte |
| **Go to real-time** (button / menu / End) | newest candle + auto-follow on (fetch nahi) |
| **Refresh chart** (menu / header ⟳) | latest fetch + newest candle + auto-follow on |
| Reload application | state save → page reload → saved view restore |

## 5. Go to real-time kaise use karein

- Chart ko history mein drag karo → neeche right mein **"⏭ Go to real-time"** pill dikhega (hover ki zaroorat nahi).
  Click karo → newest candle, live follow on. Zoom, timeframe, EMA, indicators, drawings same.
- Chart par hover karne se neeche beech mein navigation bar aata hai: wahan last button **"Scroll to latest bar"**.
- Keyboard: **End**. Right-click menu: **Go to real-time**.
- Already live par ho to pill gayab aur nav button disabled.

## 6. Tests jo pass hue

Poora suite (production build): **48 passed, 0 failed, 0 flaky** (38 skip = mobile/desktop guards). Unit: **111/111**.

E2E (Playwright, production build, `e2e/ema-and-refresh.spec.ts` + updated test in `chart-interactions.spec.ts`):

| Test | Result |
|---|---|
| History mein pan (auto-follow off, Go to real-time dikhta hai) → right-click → Refresh chart → candles API response ka newest candle chart mein; visible range newest candle tak; right margin 0.5–15 bars; **bar width same**; auto-follow on; button gayab; `data-realtime=1`; toast; **koi naya WebSocket nahi khula**; phir **naya market update bina page reload ke aaya** aur chart follow karta raha | ✅ |
| Refresh ke baad same: global EMA profile, RSI, horizontal line, light theme, 1h timeframe, chart type, bar width, panes, workspace + right/bottom panel ke DOM sizes | ✅ |
| Feed down (WebSocket blocked + market API aborted): Refresh → "Refresh failed", bars same (blank nahi), newest cached candle right edge par, auto-follow on, chart badge DISCONNECTED (LIVE nahi), top bar DISCONNECTED; history mein button "Go to latest · DISCONNECTED" (warn style); API wapas → Refresh recover, DISCONNECTED hata | ✅ |
| (Updated) chart-interactions: Refresh chart ke baad drawings / indicators / EMA profile / bar width same, aur ab newest candle par (pehle scroll position same rehti thi: requirement badli) | ✅ |
| (Unchanged) Go to real-time from history; Reload application restores history view | ✅ |

Screenshots (real app): `test-results/ema-refresh/`
`05-chart-scrolled-into-history.png`, `06-refresh-chart-selected.png`, `07-returned-to-latest-candles.png`,
`08-live-auto-follow-resumed.png`, `09-drawings-and-indicators-preserved.png`, `10-disconnected-refresh.png`.

## 7. Manual browser check (production build)

Poora detail: TESTING_REPORT.md §3.5. Short mein (in-app browser, real clicks, alag DB `data/e2e/manual-restart.db`):

1. 2-chart layout, chart B par EMA 33 add (pink, 3 px, dashed), EMA 100 remove → dono charts par same.
2. **Server process band kiya** → chart Binance WebSocket se seedha live chalta raha (sahi hai), top bar agle status
   check par (≤ 60 s) **DISCONNECTED**.
3. **Server dobara start**, browser ki local copy delete karke app khola → layout + saare EMA SQLite se wapas aaye.
4. Chart ko mouse se history mein drag kiya (bars 402–456, auto-follow off) → right-click → **Refresh chart** →
   bars 453–499 (newest candle), right margin 7 bars, bar width **8.75 px pehle aur baad mein same**, auto-follow on,
   toast "Chart refreshed · live", phir 8 s mein naye ticks aate rahe.
5. Stream open tha to Refresh ne **0 naye WebSocket** banaye (duplicate subscription nahi); yeh check ab E2E mein bhi hai.

Screenshot: `test-results/ema-refresh/11-manual-after-restart-and-refresh.jpg`.

## 8. Jo verify nahi ho saka / limits

- Real provider outage ko simulate kiya (WebSocket block + API abort), asli Binance outage nahi.
- Forex intraday / commodities ke liye free key nahi hai, isliye un par refresh-to-live sirf ECB daily (HISTORICAL)
  data par dekha; live forex stream verify nahi hua.
- Top bar ka status har 60 s check hota hai: local server band ho to DISCONNECTED dikhne mein 60 s tak lag sakte hain
  (Refresh chart fail ho to turant DISCONNECTED). Chart ka badge apne data stream ke hisaab se turant sahi rehta hai.
- Mobile par right-click nahi hota; wahan long-press menu wahi "Refresh chart" item chalata hai (code path same),
  lekin mobile par refresh-to-live alag se automate nahi kiya.
