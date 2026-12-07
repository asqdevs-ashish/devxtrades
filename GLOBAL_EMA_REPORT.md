# Global EMA report (Hinglish)

Date: **2026-12-06** · Project: `E:\trade-a2` (DEVXTRADES, custom canvas chart engine) · Production build verified.

> Note: prompt mein `E:\DEVXTRADES` likha tha. Woh folder ek alag codebase hai (lightweight-charts wala). Pichli
> polish ki tarah yeh kaam bhi `E:\trade-a2` mein hua hai. `E:\DEVXTRADES` ko touch nahi kiya.

## 1. Kya badla (short mein)

- EMA ab **global setting** hai: ek hi **Global EMA Profile** jo har chart use karta hai: koi bhi instrument
  (crypto / forex / commodity), koi bhi timeframe, 1 / 2 / 4 chart layout.
- Kisi bhi chart par EMA **add / edit (length, source, colour, width, style) / hide / remove** karo → sab charts
  turant update. Duplicate EMA (same length + same source) **ban nahi sakta**.
- Sirf **settings** global hain. Har chart EMA ki **values apne khud ke candles** se calculate karta hai
  (BTCUSDT 15m ka EMA 20 ≠ EUR/USD 1D ka EMA 20, lekin colour/width/style same).
- Profile **SQLite** mein apne slice `emaProfile` mein save hota hai (autosave, koi Save button nahi), plus
  browser cache. Refresh, Reload application, browser band karna, server restart, sab ke baad wapas aata hai.
- Default: **EMA 9, 20, 50, 100, 200** (close). Koi bhi custom length 1–1000.
- **EMA templates**: "Save EMA set" se poora EMA set naam ke saath save; click karke kisi bhi waqt sab charts par
  laga do.
- **Display settings** (global): "EMA values in chart legend" aur "EMA value tags on price scale".

## 2. Kahan milega (UI)

- Chart toolbar → **Indicators** → sabse upar **"EMA · global"** section (har chart ke dialog mein wahi profile).
- **Settings → Chart & theme** → neeche wahi "EMA · global" editor.
- Har EMA row: colour · length (Enter / field chhodne par apply) · source · width (1–4 px) · style
  (solid/dashed/dotted) · 👁 hide/show · 🗑 remove. Neeche preset buttons (EMA 9/20/50/100/200), custom length +
  **Add EMA**, display checkboxes, EMA templates.
- "This chart only" list mein baaki indicators (RSI, MACD …) rehte hain: woh **per chart** hi hain (sirf EMA
  global hai, jaisa maanga tha).
- Undo/Redo (Ctrl+Z / Ctrl+Y): EMA change jis chart par kiya, usi chart ka undo use wapas laata hai, aur restore
  sab charts par hota hai.

## 3. Global sync kaise kaam karta hai (architecture)

```
GlobalEmaEditor (kisi bhi chart / Settings)
        │  addEma / updateEma / removeEma / setEmaList / updateEmaDisplay
        ▼
zustand store: emaProfile  (EK hi source of truth; per-chart EMA copy kahin nahi)
        │  persist → localStorage (turant) + PUT /api/v1/state (800 ms debounce) → SQLite app_state["emaProfile"]
        ▼
har ChartPanel: useAppStore(s => s.emaProfile)  +  useAppStore(s => s.indicators[key])
        │  combineConfigs(profile, chartList)  →  buildIndicatorInstances(is chart ke candles, configs)
        ▼
ChartEngine.setIndicators(...)  → canvas redraw (zoom / scroll / price scale untouched)
```

- **Ek hi store**: `emaProfile` (file `src/lib/chart/emaProfile.ts` + `src/store/useAppStore.ts`). Per-chart
  `indicators[key]` mein ab EMA nahi rehta (sirf RSI/MACD jaise chart-specific indicators).
- Har chart ek hi baar subscribe karta hai (zustand selector). Ab ek chart ke indicator badalne par sirf woh chart
  re-render hota hai (pehle har chart `indicators` ke poore map par subscribe tha).
- Live ticks par EMA last bar tak recompute hota hai (wahi SMA-seeded 2/(n+1) formula, historical + live same).
- WebSocket connection EMA change par **dobara nahi banta**: EMA sirf indicator layer hai, data hook alag hai.
- Validation: length 1–1000 integer; source close/open/high/low/hl2/hlc3/ohlc4; colour `#rrggbb`; width 1–4;
  duplicate (length+source) refuse with a toast ("EMA 35 is already on every chart (no duplicate added)").
  Hidden EMA ko dobara "add" karo to woh show ho jaata hai (copy nahi banti).

## 4. Migration (purane per-chart EMA → ek global profile)

Dono jagah ek hi function (`migrateToGlobalEma`) chalta hai:

1. **SQLite migration 2 `global_ema_profile`** (`src/server/migrations.ts` + data step in `db.ts`, `npm run db:migrate`
   bhi): app start par database ke `app_state` slices badalta hai, `__version` → 3. Schema change nahi (state JSON
   slices mein hai), isliye sirf data step.
2. **Browser store version 2 → 3**: agar browser mein purani offline copy (pending) hai to woh bhi wahi rule se
   migrate hoti hai.

**Deterministic rule** (code: `EMA_MIGRATION_RULE`):

- Current layout ke **open charts** (1, 2 ya 4 panels) ke EMA lines ka **union**.
- Order: **active chart pehle**, phir baaki open panels slot order mein.
- Jis chart ki koi saved indicator list nahi thi, woh **5 defaults** (9/20/50/100/200) maana jaata hai (wahi dikhta tha).
- Same length + source wale EMA merge; **pehla chart** (precedence order) colour / width / style / visibility decide karta hai.
- Jo charts open nahi the unke EMA merge **nahi** hote, lekin `emaProfile.migration.legacy` mein audit ke liye save rehte hain.
- Baaki indicators (RSI, MACD …) apne chart par hi rehte hain.
- Purana unused `customEmas` slice bhi fold ho jaata hai aur khaali ho jaata hai.

**Aapke real database par check (read-only copy, `VACUUM INTO`, original file touch nahi hui):**
active chart BTCUSDT 1m (single layout) par sirf EMA 9 tha → global profile = **EMA 9**. BTCUSDT 15m (open nahi tha)
par EMA 9 + 15 the → EMA 15 `migration.legacy` mein recorded; chahiye to Indicators → custom 15 → Add EMA.
Pehli baar naya build `npm run start` / `npm run dev` se chalega tab yeh migration apne aap chalegi.

## 5. Tests jo pass hue

Poora suite (production build): **48 passed, 0 failed, 0 flaky** (38 skip = mobile/desktop guards). Unit: **111/111**,
TypeScript 0 errors, ESLint 0 problems, `next build` OK.

Unit (vitest), `src/lib/chart/emaProfile.test.ts` + `src/store/emaStore.test.ts` (**18 naye**):
defaults · normalize/dedupe · duplicate detection · combine (per-chart EMA kabhi nahi) · style/display → plots,
values har chart ke apne candles se · migration rule (active pehle, union, first wins, closed charts legacy mein,
single layout, customEmas fold, existing profile kept) · **SQLite data step on a real `node:sqlite` DB + idempotent**
· empty DB untouched · store: add on A = sab charts · duplicate refuse (add + edit) · colour/width/style/visibility
global · hidden re-add shows · undo/redo restore everywhere · generic indicator actions route EMA ids · EMA templates
vs indicator templates · Remove all indicators (undoable).

E2E (Playwright, production build, `e2e/ema-and-refresh.spec.ts`), asli UI clicks:

| Test | Result |
|---|---|
| Chart A (BTCUSDT) par EMA 34 add → 4 panels (BTC, ETH, EUR/USD 1D, XAU/USD 1D) par same settings; BTC/ETH/EUR values alag (apne candles); SQLite mein saved | ✅ |
| Chart B par colour #ff00aa, length 34→35, width 3, dashed → chaaron charts update; Chart D se EMA 35 dobara add → refused; hide → sab jagah hidden; show → sab jagah visible | ✅ |
| Chart C (EUR/USD) par Remove EMA 35 → sab charts se gaya; SQLite updated | ✅ |
| EMA 9/20/50 + custom 77 + custom colour → timeframe switch, instrument switch, 2-chart layout, **Reload application**, **fresh browser (no localStorage)**, **naya server process same DB par (restart)** → har jagah same | ✅ |

Screenshots (real app, test ke dauran): `test-results/ema-refresh/`
`01-ema-added-on-chart-a.png`, `02-same-ema-on-chart-b.png`, `02-same-ema-on-chart-c.png`,
`03-ema-changed-globally.png`, `04-ema-after-application-refresh.png`.

## 6. Jo verify nahi ho saka / limits

- **Gold (XAU/USD) aur forex intraday** ke liye free key / OANDA account chahiye. Is PC par key nahi hai, isliye
  Gold chart par EMA **settings** sync test hua (engine ko wahi config milta hai), lekin Gold ki EMA **values**
  real data par verify nahi hui. EUR/USD 1D (ECB reference rate, HISTORICAL) par values verify hui.
- E2E "restart" test ek **doosra fresh server process** usi SQLite file par start karta hai (Playwright ka apna
  server us waqt chal raha hota hai). Asli stop → start bhi manually browser mein check kiya: server band → start → browser cache delete → EMA 33
  (pink, 3 px, dashed) + layout SQLite se wapas (REFRESH_TO_LIVE_REPORT §7, TESTING_REPORT §3.5).
- Undo history memory mein hai (reload ke baad khaali), jaisa pehle tha. EMA profile khud hamesha save hai.
- Purane "indicator templates" jinmein EMA the: apply karne par unke EMA global set ko replace karte hain
  (template mein EMA na ho to global EMA chhede nahi jaate).
