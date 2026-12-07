# DEVXTRADES — Final Polish Report (Hinglish)

Date: **2026-12-04** · Folder: `E:\trade-a2` · Next.js 16.4.6 (production build) · Windows 11 · Node 24.22

Is report mein sirf woh likha hai jo actually code mein badla, production build pe browser mein chalaya gaya,
aur Playwright se real mouse / keyboard / touch se test hua. Jo nahi hua, woh bhi saaf likha hai (§9).

---

## 1. App kaise start karein (exact commands)

Pehli baar (ya `git pull` ke baad):

```powershell
cd E:\trade-a2
npm install
npm run build
npm start
```

Browser mein kholo: <http://localhost:3000>

Development mode (code change karte waqt):

```powershell
cd E:\trade-a2
npm run dev
```

Checks / tests:

```powershell
npm run typecheck
npm run lint
npm test
npm run test:e2e
```

`npm run test:e2e` khud production build banata hai aur alag database (`data/e2e/e2e-test.db`) use karta hai —
aapka asli `data/devxtrades.db` kabhi touch nahi hota. Pehli baar `npx playwright install chromium` chalana padega.

---

## 2. Code mein kya badla (files)

| File | Kya badla |
|---|---|
| `src/lib/chart/engine.ts` | Chart engine ka interaction hissa dobara likha: drawing auto-exit, axis-aware wheel / drag, pane separator drag, auto-follow + history loading, context-menu event, long-press, hit-testing jo exactly drawn shape se match kare, ek gesture = ek undo step, saved view restore, theme labels. |
| `src/components/chart/ChartPanel.tsx` | Engine ko store se joda: right-click menu, **Refresh chart** vs **Reload application**, hover navigation (− + fit auto reset), **Go to real-time** button, draft hint ("click point 2 of 3"), chart settings dialog, per-chart zoom/scroll save. |
| `src/components/chart/ChartContextMenu.tsx` (new) | TradingView jaisa menu: viewport ke andar clamp, Esc / bahar click se band, arrow keys / Home / End / letter se navigation. |
| `src/components/chart/ChartPreferences.tsx` (new) | Theme (Dark / Light / System), **Drawing behaviour** (Return to Cursor / Keep Drawing Mode), chart options, pane heights reset. Settings page aur chart dialog dono mein. |
| `src/components/Splitter.tsx` (new) | Draggable divider: hover highlight, sahi cursor, min/max, keyboard arrows, double-click reset, drag ke beech save nahi karta. |
| `src/components/Workspace.tsx` | Right panel resizable + collapsible, watchlist / order-book splitter, bottom panel height har tab ki alag, 2- aur 4-chart layout mein draggable split, tablet pe right panel drawer. |
| `src/store/useAppStore.ts` | `workspace` (panel sizes), `chartViews` (har chart ka zoom / scroll / price scale), `drawingMode`, `paneWeights`; undo/redo ab drawings **aur** indicator changes dono ko cover karta hai. |
| `src/server/appState.ts` | SQLite whitelist mein `workspace` aur `chartViews` add kiye (naye test ne pakda ki yeh server pe save nahi ho rahe the). |
| `src/lib/client/serverStorage.ts` | "Pending" flag: tab turant band karne pe bhi aakhri change agli baar SQLite tak pahunchta hai; Reload application se pehle `flushStateSyncNow()`. |
| `src/hooks/useMarketSeries.ts` | Refresh (candles + quote dobara fetch, stream reconnect), purani candles load karna, symbol switch pe purane symbol ki candles kabhi nahi dikhti, live ticks 120 ms batch. |
| `src/hooks/useTheme.ts` (new), `src/app/layout.tsx` | System theme (OS follow), page load se pehle sahi theme (no flash), `color-scheme`. |
| `src/hooks/useStatus.ts` | `refresh()` — Refresh chart provider status bhi dobara check karta hai. |
| `src/app/globals.css` | Splitter, context menu, nav controls, draft hint, real-time button, light/dark `color-scheme`. |
| `src/components/AppTopBar.tsx` | Theme button: Dark → Light → System. |
| `src/components/settings/SettingsPage.tsx` | Naya tab **Chart & theme**. |
| `e2e/chart-interactions.spec.ts` (new) | 14 real-interaction tests (neeche §5). |
| `playwright.config.ts` | `outputDir: test-results/playwright` — taaki test run `test-results/final-polish/` ko delete na kare. |
| `scripts/polish-shots.mjs` (new) | Before/after screenshots production build se. |

---

## 3. Kaunse interactions fix hue

### 3.1 Drawing auto-exit
- **Pehle:** Fibonacci (ya koi bhi tool) complete karne ke baad tool active rehta tha; agla click naya drawing
  shuru kar deta tha. (Baseline note: "after completing Fibonacci, active tool = Fibonacci".)
- **Ab:** har tool object complete hote hi **Cursor** pe wapas aata hai. Multi-point tools (triangle, pitchfork,
  Elliott, H&S, long/short…) aakhri point tak active rehte hain; draft hint dikhata hai "click point 2 of 3
  (stop loss)".
- **Esc** ya **right-click** adhoora drawing cancel karta hai — koi tukda nahi bachta, menu bhi nahi khulta.
- Setting: **Settings → Chart & theme → Drawing behaviour** → *Return to Cursor After Drawing* (default) ya
  *Keep Drawing Mode Active*. Reload ke baad bhi yaad rehta hai.
- Drawing ke dauraan auto-follow ruk jaata hai (naye bars points ko khiskaayein nahi); object complete hote hi
  wapas chalu ho jaata hai agar latest bar screen pe hai. (Yeh bug browser check mein mila aur fix hua.)

### 3.2 Mouse wheel — jagah ke hisaab se
| Kahan | Kya hota hai |
|---|---|
| Chart area | Time (horizontal) zoom, pointer wale bar pe anchored. Price scale nahi badalta. |
| Right price axis | Sirf us pane ka price zoom, pointer wali price pe anchored; time range bilkul same. Corner mein **MANUAL**. |
| Time axis | Time zoom. |
| Shift + wheel / trackpad swipe | Pan. |
| Page | Chart ke andar wheel se page scroll / browser zoom nahi hota (`preventDefault` test mein verify). |

### 3.3 Axis drag, pan, real-time
- Price axis drag = price stretch, **no snap-back** (3 sec live ticks ke baad bhi manual scale same rehta hai).
  Axis pe double-click ya corner **AUTO/MANUAL** = auto scale.
- Time axis drag = time zoom, double-click = default zoom.
- Pan ka direction theek kiya; history mein jaane pe auto-follow band, view live ticks se nahi hilta,
  **Go to real-time** button (») dikhta hai. Left edge pe pahunchne pe purani candles load hoti hain (Binance).
- Pane ke beech ki line drag karke Volume / RSI / MACD ki height badlo; double-click = reset. Zoom nahi hilta.

### 3.4 Right-click menu (touch pe long-press)
Refresh chart · Reload application · Reset chart view (Alt+R) · Auto scale · Fit all data · Zoom in / out ·
Go to real-time · Add alert at <price> · Add horizontal line at <price> · Add vertical line here · Remove all
drawings · Remove all indicators · Chart settings… · Fullscreen. Drawing pe right-click karo to upar uska section:
Edit text, Duplicate, Lock/Unlock, Hide, Delete.
- Viewport ke andar clamp, Dark aur Light dono mein readable, Esc / bahar click se band, keyboard se chalta hai.
- Chart ke bahar right-click = browser ka normal menu.
- **Refresh chart:** candles + quote + provider status dobara fetch, stream reconnect; drawings, indicators,
  zoom, scroll same. Toast: "Chart refreshed · N bars from …".
- **Reload application:** pehle zoom/scroll flush, workspace SQLite mein save, phir page reload. Wapas aane pe
  symbol, timeframe, zoom, visible range, drawings, theme sab same.
- **Mobile bug fix:** long-press ka menu ungli ke neeche khulta tha aur ungli uthane pe browser pehla item
  ("Refresh chart") click kar deta tha — menu turant band. Ab release cancel hota hai (test mein pakda gaya).

### 3.5 Workspace resize
- Right panel: drag (220–560 px), collapse button, collapsed hone pe patli "Watchlist" rail se wapas.
- Watchlist / order book ke beech splitter.
- Bottom panel: har tab (Alerts, Strategy tester…) ki apni height.
- 2-chart aur 4-chart layout: charts ke beech split drag.
- Sab sizes **sirf release pe** save hote hain (drag ke beech nahi), reload / restart / theme / symbol change ke
  baad wahi rehte hain. Splitter drag pe chart zoom/pan nahi hota.

### 3.6 Drawings, undo/redo, crosshair
- Hit-testing ab wahi geometry use karta hai jo draw hoti hai: ray / extended line door se bhi select hote hain;
  ray apne pehle point ke left mein select nahi hota.
- Locked object select ho sakta hai (unlock karne ke liye), par move nahi hota.
- Object move = **ek** undo step (pehle har mouse-move frame ek step tha). Undo/redo indicator add/remove/change
  bhi cover karta hai, aur symbol / timeframe switch ke baad bhi history rehti hai.
- Crosshair label theme ke hisaab se (light mein bhi readable); legend mein date, O H L C, change, volume;
  Volume / RSI / MACD panes mein hovered bar ki values.

### 3.7 Themes
Dark, Light, **System** (OS ke saath badalta hai). Page load se pehle sahi class lagti hai (no flash — test
`html.light` ko React se pehle check karta hai). Theme badalne se zoom / scroll / drawings reset nahi hote.

### 3.8 Persistence
Symbol, timeframe, chart type, zoom, visible range, price scale, drawings, indicators + parameters, panel sizes,
panel visibility, watchlists, theme, drawing behaviour — sab SQLite mein. Tab turant band karne pe bhi aakhri
change bachta hai (test: timeframe badlo → turant tab close → naya tab → wahi timeframe, aur SQLite mein bhi).

---

## 4. Kaunse drawing tools test hue

Toolbar mein **45 drawing tools + Cursor + Crosshair = 47** hain (55 nahi — yeh number pehle se app mein nahi
tha). **Sabhi 45** ek-ek karke real mouse se test hue, har tool ke liye:

1. toolbar / flyout se tool select
2. drawing banaya (1, 2, 3, 4, 6, 7 points; polygon / polyline / path = 3 clicks + Enter; brush / highlighter = drag)
3. multi-point tools: har beech ke point pe tool active aur `draftPoints` sahi
4. complete hone pe **Cursor** active (toolbar button bhi) aur auto-follow wapas
5. khaali jagah drag → chart **pan** hua, object nahi hila
6. object pe click → **select** hua
7. body drag → **move** hua, stored coordinates badle

Tools: Trendline, Horizontal line, Vertical line, Ray, Extended line, Horizontal ray, Horizontal segment,
Vertical segment, Arrow · Rectangle, Circle, Ellipse, Triangle, Polygon, Polyline, Arc · Parallel channel, Price
channel, Regression trend, Pitchfork · Fib retracement, Fib extension, Trend-based fib extension, Fib speed fan,
Fib arcs, Fib time zones, Fib channel · Gann fan, Gann box, Gann square · Elliott impulse, Elliott correction,
ABCD, Head & shoulders · Text, Note, Callout, Price label, Brush, Highlighter, Path · Price range, Date range,
Date & price range, Bars pattern · Long position, Short position.

---

## 5. Tests — actual results

| Check | Result |
|---|---|
| `npm run typecheck` | ✅ 0 errors |
| `npm run lint` | ✅ 0 errors, 0 warnings |
| `npm test` (Vitest) | ✅ 10 files, **93/93** |
| `npm run test:e2e` (production build, isolated DB) | ✅ **41 passed, 0 failed**, 31 skipped (device guards: desktop-only tests skip on Pixel 7 and vice-versa) |

Purane 27 E2E tests **bina kisi assertion ko kamzor kiye** pass hain. Naye 14 (`e2e/chart-interactions.spec.ts`):

| Test | Kya verify karta hai |
|---|---|
| every drawing tool returns to the cursor | §4 ke 7 steps, sabhi 45 tools; context menu se Remove all + ek Undo se wapas |
| Escape / right-click cancel; keep-drawing mode | adhoora drawing cancel, menu nahi khulta; setting dialog se "Keep" → 2 lines lagatar; reload ke baad setting; Settings page se wapas "Return" |
| price-axis wheel / chart wheel | axis wheel up → range narrow, pointer price same, time range + bar width same, baaki panes auto; wheel down → expand; chart wheel → time zoom pointer pe anchored; page scroll 0, browser zoom 1, har wheel `defaultPrevented`; double-click → auto |
| price-axis drag no snap-back; time-axis drag | 3 sec live ticks ke baad bhi manual range same; time-axis drag + double-click reset |
| history panning + Go to real-time | auto-follow off, 3 sec tak view same, Fit all data → purani candles load, button se wapas latest bar |
| rays / extended lines far hit | door ke point pe select; ray ke left mein nahi |
| move = one undo step, survives symbol switch | 20 drag frames → history +1; 1h ↔ 15m ke baad Undo → original price |
| panels resize + persist | pane separator (zoom same), right panel +120 px (drag ke beech store unchanged), bottom +70 px, Strategy tester ki alag height, SQLite copy, reload ke baad sab same, collapse/expand, 2-chart split + reload |
| context menu | saare items, keyboard (focus, ArrowDown, End, Esc, letter type-ahead + Enter = Zoom in), bahar click, chhoti window mein clamp, light theme colours, chart ke bahar browser menu |
| Refresh chart | candles + status + quote requests, toast, drawings / indicators / zoom same; header button bhi |
| Reload application | 1h + vertical line + zoom + history pan → reload → sab restore |
| tab turant close | change bina wait ke bachta hai, SQLite tak pahunchta hai |
| themes | Dark → Light (zoom same) → reload pe React se pehle `html.light` → System (OS dark / light dono follow) → Dark |
| touch (Pixel 7) | long-press menu khulta hai aur ungli uthane pe **band nahi hota / Refresh nahi chalta**, tap se item chalta hai, one-finger drag pan karta hai |

Reports:
- `test-results/final-polish/e2e-full-run.txt` — final full run ka log (har test ka naam + result)
- `test-results/final-polish/e2e-report.json` — wahi run Playwright JSON format mein

---

## 6. Screenshots (asli, production build se, koi editing nahi)

**Before** (`test-results/final-polish/before/`) — unchanged commit `60fb20e` ka build:

| File | Kya dikhata hai |
|---|---|
| `01-desktop-dark.png` | purana dark workspace |
| `02-chart-and-drawing-toolbar.png` | chart + drawing toolbar |
| `03-right-panel.png` | fixed-width right panel |
| `04-bottom-panel.png` | bottom panel |
| `05-fibonacci-completed.png` | Fibonacci ke baad bhi tool "Fibonacci" active |
| `08-price-axis-wheel-baseline.png` | price-axis wheel ka koi asar nahi |
| `10-desktop-light.png` | purana light theme |
| `20-mobile-portrait.png`, `21-mobile-landscape.png` | purana mobile |
| `notes.txt` | measured notes: "active tool = Fibonacci", "custom context menu present = false" |

> Imaandari note: pehle wale "before" screenshots ek Playwright run ne delete kar diye the (Playwright apna
> `test-results/` folder har run pe saaf karta hai). Isliye unchanged commit `60fb20e` ko alag scratch folder mein
> nikaal kar (`git archive`, fresh `npm ci`, production build, alag DB) **dobara capture** kiye. Us commit ka chart
> engine byte-for-byte original backup jaisa hai. Ab `outputDir` alag hai, yeh dobara nahi hoga.

**After** (`test-results/final-polish/after/`) — current build:

| # (prompt) | File |
|---|---|
| 1 Full desktop dark | `01-desktop-dark.png` |
| 2 Full desktop light | `10-desktop-light.png` |
| 3 Fibonacci completed + cursor restored | `05-fibonacci-completed.png` (notes: "active tool = Cursor") |
| 4 Horizontal line + rectangle | `06-hline-and-rectangle.png` |
| 5 Right-click menu | `07-context-menu-dark.png`, `11-context-menu-light.png` |
| 6 Right price scale (zoomed) | `08-price-scale-zoomed.png` |
| 7 Two-chart layout | `12-two-chart-layout.png` |
| 8 Four-chart layout | `13-four-chart-layout.png` |
| 9 Right panel resized | `14-right-panel-resized.png` |
| 10 Bottom panel resized | `15-bottom-panel-resized.png` |
| 11 Multiple indicator panes resized | `16-indicator-panes-resized.png` (Volume + RSI + MACD, do separators drag) |
| 12 Mobile portrait | `20-mobile-portrait.png` (+ `22-mobile-long-press-menu.png`) |
| 13 Mobile landscape | `21-mobile-landscape.png` |
| extra | `02-chart-and-drawing-toolbar.png`, `03-right-panel.png`, `04-bottom-panel.png`, `notes.txt` (measured sizes) |

Note: `test-results/` .gitignore mein hai — screenshots aur reports aapke disk pe hain, git commit mein nahi jaate.

Dobara banane ke liye (isolated DB ke saath production server chala ke):

```powershell
$env:SQLITE_DATABASE_PATH = "data/e2e/shots.db"; npx next start -H 127.0.0.1 -p 3220
```

```powershell
node scripts/polish-shots.mjs after http://127.0.0.1:3220
```

---

## 7. Browser mein khud verify kiya (production build)

Production build (`next start`, isolated DB) in-app browser mein khola aur haath se:
Fibonacci banaya → tool Cursor pe wapas; drawing pe right-click → drawing section + saare items, menu screen ke
andar; price axis pe wheel → range 10,173 se 5,928 hua, time range same, page scroll 0; right splitter drag →
272 → 362 px, zoom same, release pe save; double-click → reset.

Isi verification mein do bugs mile aur fix hue: (1) drawing ke baad auto-follow band reh jaata tha (»
button bina wajah dikhta tha), (2) 4-chart layout mein "no candles" ke do messages ek ke upar ek. Test run mein
teen aur mile: menu ka 700 ms dedupe doosra right-click kha jaata tha; mobile long-press release menu item click
kar deta tha; `workspace` / `chartViews` SQLite whitelist mein nahi the.

---

## 8. Performance / stability (kya kiya)

- Ek hi rAF render per frame; drag frames React state update nahi karte (sirf release pe commit).
- Live ticks 120 ms batch; ek chart = ek WebSocket; key change pe purana socket band.
- Zoom/scroll save 450 ms debounce + `pagehide` / Reload pe flush; khaali chart saved view overwrite nahi karta.
- History prepend / live bar pe view bar-time pe anchored — scale jump nahi, history dekhte waqt reposition nahi.
- Symbol switch pe purane symbol ki candles nahi dikhti (`dataKey` guard).

---

## 9. Kya nahi hua / limitations

- Do ungli ka **pinch** implement hai par automation mein test nahi (Playwright reliable two-finger gesture nahi
  bana sakta); long-press aur one-finger pan test hue. Asli phone pe test nahi kiya (sirf Pixel 7 emulation).
- **Fullscreen** item menu mein hai, par headless Chromium mein fullscreen assert nahi hota.
- Undo/redo history session ke liye memory mein hai — reload ke baad khaali (drawings khud SQLite mein safe).
- Wheel se zoom-out pointer pe anchored hai, isliye latest bar ke right mein khaali jagah aa sakti hai
  (TradingView jaisa); End / » / Reset view se wapas.
- Tablet (768–1023 px) pe right panel drawer hai, uski width sirf desktop pe resize hoti hai.
- Drawing tools 47 hain (45 + cursor + crosshair), 55 nahi.
- Puri list: `KNOWN_LIMITATIONS.md`.
