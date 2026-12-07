# FREE PROVIDER SETUP — DEVXTRADES (Hinglish guide)

> Limits **2026-12-06** ko official docs + live requests se dobara check kiye (pehli research 2026-12-01).
> Plans badal sakte hain — setup se pehle official link ek baar dekh lena. Poori table: `FREE_API_RESEARCH.md`.
> `.env.local` banane ka beginner guide (Windows 11 + VS Code + PowerShell): **`ENV_SETUP_HINGLISH.md`**.

## Pehle yeh samjho (sabse important)

- **Crypto ke liye kuch bhi setup nahi karna.** Binance Spot, Binance USDⓈ-M + COIN-M Futures, Coinbase aur Kraken
  public APIs hain — koi account nahi, koi key nahi. App kholte hi data aata hai.
- **Forex daily chart bhi bina key ke** — Frankfurter (ECB reference rates). Din me ek baar ka official rate hai,
  isliye app isko **HISTORICAL** dikhata hai, kabhi LIVE nahi.
- **Gold, silver, oil aur forex LIVE bina key ke: BiQuote** (public MT5 broker quotes, 1m se 1D tak, live SignalR
  stream). Kuch setup nahi — default ON hai. Yeh broker **CFD** price hai, exchange/futures price nahi.
- **Intraday forex (1m, 5m, 1h…)** ke liye key wale options bhi hain: **OANDA Practice** (token + account ID) ya
  **Twelve Data Basic** (sirf key). Key daali to forex unse aayega (BiQuote ke pehle).
- **Commodities (gold, oil…)**: free me exchange futures data kahin nahi milta. Options: **BiQuote** (keyless, live
  CFD), **OANDA Practice** CFD prices (live) ya **Alpha Vantage free key** (end-of-day, HISTORICAL).
- **Economic calendar aur news: UNAVAILABLE.** Koi free API integrated nahi hai (Twelve Data ka calendar endpoint
  404 deta hai; Alpha Vantage news premium hai). Iske liye koi variable nahi hai — app saaf "unavailable" likhta hai.

### Key kahan daalein? Do tareeke — dono sahi hain

| Tareeka | Kaise | Settings me kya dikhega |
|---|---|---|
| **A. `.env.local` file** | Variable me key paste karo, app restart karo | **Configured through .env.local** |
| **B. Settings page** | Settings → Data Providers → card → key paste → Test → Save (encrypted SQLite me save) | **Encrypted app settings** |

- Dono jagah key ho to **`.env.local` wali jeetegi**; Settings wali "fallback" ban ke padi rehti hai.
- Key nahi daali to bas woh provider **Not configured** rahega — app band nahi hoga.
- Key kabhi browser ya API response me wapas nahi aati (sirf `••••1234` jaisa hint, aur woh bhi sirf Settings
  wali key ka).

### Saari variables ek nazar me

| Provider | Variables (`.env.local`) | Key chahiye? | Khali chhod sakte ho? |
|---|---|---|---|
| Binance Spot / USDⓈ-M / COIN-M | `BINANCE_ENABLED`, `BINANCE_FUTURES_ENABLED`, `BINANCE_COINM_ENABLED` | ❌ | ✅ (khali = on) |
| Coinbase / Kraken | `COINBASE_ENABLED`, `KRAKEN_ENABLED` | ❌ | ✅ |
| Frankfurter (ECB) | `FRANKFURTER_ENABLED` | ❌ | ✅ |
| BiQuote (public) | `BIQUOTE_ENABLED` | ❌ | ✅ (khali = on) |
| OANDA Practice | `OANDA_API_KEY` + `OANDA_ACCOUNT_ID` (+ `OANDA_ENV=practice`, `OANDA_ENABLED`) | ✅ token **+ account ID** | ✅ agar OANDA use nahi karna |
| Twelve Data Basic | `TWELVEDATA_API_KEY` (+ `TWELVEDATA_ENABLED`) | ✅ | ✅ |
| Alpha Vantage | `ALPHAVANTAGE_API_KEY` (+ `ALPHAVANTAGE_ENABLED`) | ✅ | ✅ |

`*_ENABLED` khali chhodo (recommended) — tab Settings ka on/off toggle kaam karta hai. `true`/`false` likhoge to
`.env.local` jeetega aur Settings ka toggle lock ho jayega.

---

## 1. Binance / Binance Futures / Coinbase / Kraken (Crypto) — kuch nahi karna

| | |
|---|---|
| Docs | Binance Spot: https://developers.binance.com/docs/binance-spot-api-docs · USDⓈ-M: https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info · Coinbase: https://docs.cdp.coinbase.com · Kraken: https://docs.kraken.com/api/ |
| Account / key | **Nahi chahiye** — Settings me "Public API · no key" dikhega |
| Live | Binance: **WebSocket live** (spot + futures). Coinbase/Kraken: REST, har ~10 s refresh (unka public WebSocket hai, par yeh app use nahi karta) |
| Free limits | Binance Spot 6,000 request-weight/min per IP (1 klines call = weight 2); USDⓈ-M aur COIN-M 2,400/min; zyada karoge to 429, phir 418 IP ban (2 min se 3 din). Coinbase public REST 10 req/s per IP. Kraken call-counter max 15 (har ~3 s me 1 kam hota hai). Normal use me app in limits ke paas bhi nahi jaata |
| Dhyan do | Binance USDⓈ-M pe gold/silver/oil wale **perpetuals** bhi hain — yeh USDT-settled **crypto derivatives** hain, asli spot metal ya CME/ICE futures **nahi** |

**Check:** Settings → Data Providers → Binance Spot → **Test connection** → "Reachable. BTCUSDT last close …".
Ya terminal me `npm run providers:check -- --public-only`.

> Binance kuch countries me blocked hai. Is PC se 2026-12-06 ko sab chal raha tha.

---

## 2. OANDA Practice (Forex + Commodity CFDs) — optional, live forex ke liye best

| | |
|---|---|
| Docs | https://developer.oanda.com/rest-live-v20/introduction/ |
| Free account | **fxTrade Practice (demo)** — signup: https://fxtrade.oanda.com/your_account/fxtrade/register/gate |
| Eligibility | **Country pe depend.** Site "unable to offer accounts to residents of this country" dikhaye to aapke region me nahi hai — skip karo, Twelve Data / Alpha Vantage use karo. India ke liye official page se confirm nahi ho paaya. VPN / galat address se bypass **mat karna**. v20 API "OANDA Global Markets" aur "OANDA TMS Brokers" divisions me available nahi hai |
| Credentials | 1) **API token** 2) **Account ID** — **dono zaroori** |
| Variables | `OANDA_API_KEY=<token>` · `OANDA_ACCOUNT_ID=101-001-1234567-001` · `OANDA_ENV=practice` |
| Free limits | 120 requests/second per IP, 20 active streams, max 2 nayi connections/second |
| Data | Forex bid/ask live (app REST poll karta hai), candles 5 s se monthly; metals/energy/agri **CFDs** (division pe depend) |
| Licence | Aapke OANDA agreement ke hisaab se, personal use |

**Steps:**
1. Upar wale link se **Practice (demo) account** banao, email verify karo, login karo.
2. **My Account → My Services → Manage API Access** kholo → licence accept karo → **Generate** → token copy karo
   (pura token sirf ek baar dikhta hai — safe rakho, kisi ko mat bhejo).
3. **Account ID** portal ki account list me dikhega — format `101-001-1234567-001` (yeh login name nahi hai).
   Practice account wala hi copy karo.
4. `.env.local` me: `OANDA_API_KEY=` ke aage token, `OANDA_ACCOUNT_ID=` ke aage account ID, `OANDA_ENV=practice`.
   (Ya Settings → Data Providers → OANDA card me paste karke **Save**.)
5. App restart karo → `npm run providers:check -- --only=oanda` ya Settings me **Test connection**.
   Sahi ho to: "Connected to practice account (USD). N tradeable instruments."
6. Galat ho to message batata hai kya galat hai:
   - "OANDA rejected the API token for the practice environment" → token galat, ya **live** token practice pe
     daala (practice token ke saath `OANDA_ENV=practice`, live ke saath `live`).
   - "the token is valid, but account … is not one of its practice accounts (…)" → `OANDA_ACCOUNT_ID` galat; bracket
     me us token ke sahi account IDs dikhte hain.

> Practice prices broker ke **CFD quotes** hain — exchange futures nahi, aur live account se thoda alag ho sakte hain.

---

## 3. Twelve Data Basic (Forex) — optional

| | |
|---|---|
| Signup | https://twelvedata.com/register · Key page: https://twelvedata.com/account/api-keys · Pricing: https://twelvedata.com/pricing |
| Free plan | **Basic ($0)** — "not licensed for commercial use" (sirf personal) |
| Credentials | Sirf **API key** → `TWELVEDATA_API_KEY` |
| Free limits | **8 API credits/minute, 800/day** (00:00 UTC reset). 1 price/quote/time_series = 1 credit per symbol. App khud ginta hai aur limit se pehle ruk jaata hai (RATE LIMITED) — details neeche "Credits kaise bachte hain" |
| Live | Real-time **forex** ✅ (REST poll). WebSocket sirf **trial** (8 symbols) — app use nahi karta |
| Commodities | ❌ Basic plan pe commodity market data **nahi** (XAU/USD, XAG/USD paid Grow+ plan pe). App Basic key se gold/silver **kabhi request nahi karta** — Settings me Twelve Data sirf **Forex** section me dikhta hai. Paid plan ho to Settings → **Test connection** chalao: test plan (`grow`, `pro`…) record karta hai, tab gold/silver ke liye bhi use hoga |
| Calendar | ❌ `/economic_calendar` ab 404 deta hai (2026-12-06) |

**Steps:**
1. Register karo, email verify karo.
2. **Account → API Keys** se key copy karo.
3. `.env.local` me `TWELVEDATA_API_KEY=<key>` (ya Settings me paste → Save).
4. Restart → `npm run providers:check -- --only=twelvedata` → "Key valid (Basic). EUR/USD = …".
   Ek test **2 credits** use karta hai (`/api_usage` + `/price`).
5. Galat key → **AUTHENTICATION FAILED** ("apikey parameter is incorrect…").

**Credits kaise bachte hain (automatic, kuch set nahi karna):**

| Kya | Kaise |
|---|---|
| Duplicate requests | Ek hi symbol ki ek saath aayi saari requests (do charts, watchlist, Data panel, React StrictMode ka double-mount) **ek hi** upstream request share karti hain |
| Candles | Server cache (memory + SQLite `candle_cache`), har symbol + interval ke liye ek bar se thoda kam time tak (1m → 50 s, 15m → ~3 min, 1h → ~5 min, 1D → ~30 min). Restart ke baad bhi cache rehta hai. Peeche scroll karne par `end_date` se purana page sirf ek baar aata hai |
| Quotes | 50 s cache; browser Twelve Data quotes ko **1 minute me ek baar** poll karta hai (crypto wale 10 s hi rehte hain); tab hidden ho to poll nahi |
| Charts ko priority | Har minute ke **aakhri 2 credits** chart kholne ke liye bache rehte hain — watchlist/quote refresh unhe use nahi karta |
| 429 | Koi automatic retry nahi. Provider 429 de to **cooldown**: agle minute tak (daily limit ho to 00:00 UTC tak) ek bhi request nahi jaati |
| Headers | Har response ke `api-credits-used` / `api-credits-left` padhe jaate hain. Agar provider bole "0 left" (doosra app same key use kar raha ho) to app bhi ruk jaata hai |

Jab refresh nahi ho sakta, purana **asli** data uske asli time ke saath dikhaya jaata hai aur badge **DELAYED** /
**RATE LIMITED** hota hai — kabhi LIVE nahi. Kuch cached na ho to error waisa hi dikhta hai (koi price banaya nahi jaata).

Usage dekhne ke liye: chart ke neeche **Data & health** tab → "Twelve Data credits" (is minute X/8, aaj N/800, provider
ke headers, cooldown, plan) — ya Settings → Twelve Data card kholo, ya `/status` page.

> Ek hi key do jagah (jaise `npm run dev` wali window aur doosra app) use karoge to 8/min dono me baTega — headers se
> app ko pata chal jaata hai, par credits phir bhi share hote hain. OANDA mile to forex ke liye OANDA better hai.

---

## 4. Alpha Vantage (Forex EOD + Gold/Silver + Oil/Gas + Agri) — optional

| | |
|---|---|
| Key form | https://www.alphavantage.co/support/#api-key (form bharo → key turant screen pe) · Docs: https://www.alphavantage.co/documentation/ |
| Credentials | Sirf **API key** → `ALPHAVANTAGE_API_KEY` |
| Free limits | **25 requests/day** (aur ~1 request/second se tez nahi). App har response SQLite me 6–24 ghante cache karta hai aur counter rakhta hai |
| Data (free) | FX daily/weekly/monthly; **Gold/Silver** spot + daily history; **WTI, Brent, Natural Gas** daily; **Copper, Wheat, Corn, Cotton, Sugar, Coffee** monthly. `FX_INTRADAY` aur `NEWS_SENTIMENT` premium hain |
| Live? | ❌ Sab end-of-day / monthly → app **HISTORICAL** dikhata hai |

**Steps:**
1. Form bharo → key copy karo.
2. `.env.local` me `ALPHAVANTAGE_API_KEY=<key>` (ya Settings → Save).
3. Restart → `npm run providers:check -- --only=alphavantage` (1 of 25 requests use hoti hai).

> ⚠️ **Important (2026-12-06 ko test kiya):** Alpha Vantage free endpoints pe **koi bhi key** chalti hai — galat key
> pe bhi data aa jaata hai. Isliye Test "CONNECTED · Data received … the key itself cannot be confirmed" dikhata hai.
> App jhooth-mooth "key valid" nahi bolta. Key dhyan se copy karo.

---

## 4b. BiQuote (Gold/Silver/Oil/Forex live) — kuch nahi karna

| | |
|---|---|
| Docs | https://biquote.io/docs/ |
| Credentials | ❌ Koi key nahi, koi account nahi. Off karna ho to `BIQUOTE_ENABLED=false` ya Settings toggle |
| Limits | 15 000 requests/min (app isse bahut kam use karta hai); 429 aaye to app `Retry-After` tak rukta hai |
| Data | XAUUSD, XAGUSD, XPT/XPD, USOIL, UKOIL, XNGUSD, Copper/Aluminium/Zinc/Nickel/Lead, 19 forex pairs (USD/INR nahi). Timeframes 1m, 5m, 15m, 30m, 1h, 4h, 1D native; 3m/45m/2h/12h/1W unse banaye jaate hain |
| Live? | ✅ Chart pehle REST history load karta hai, phir SignalR stream (`● stream` header me). Market band → **CLOSED**, 2 min tak tick nahi → **STALE** — kabhi jhooth-mooth LIVE nahi |
| Volume | Tick volume (price updates per bar), traded volume nahi |

Test: Settings → Data Providers → **BiQuote (public)** → **Test connection** (XAU/XAG/EUR quotes + saare symbols
ki coverage check). Poori detail: `BIQUOTE_INTEGRATION_REPORT.md`.

---

## 5. Frankfurter (ECB rates) — kuch nahi karna

Keyless, koi quota nahi (sirf abuse pe rate-limit). Forex daily/weekly/monthly (INR samet ~30 currencies).
ECB rate roz ~16:00 CET pe aata hai. Intraday nahi — 1m/1h buttons disabled dikhte hain (honest behaviour).

---

## 6. Kaunsa instrument kahan se aayega (default order)

| Instrument | Pehla source (agar configured) → fallback |
|---|---|
| Crypto (har exchange alag instrument) | Wahi exchange (Binance / Coinbase / Kraken) — kabhi mix nahi hota |
| Forex pairs | OANDA → Twelve Data → BiQuote (keyless, live) → Alpha Vantage (EOD) → Frankfurter (EOD, keyless). USD/INR pe BiQuote nahi |
| Gold / Silver | OANDA CFD → BiQuote (keyless, live CFD) → Alpha Vantage (EOD) → Twelve Data (sirf paid Grow+ plan, Test connection ke baad; Basic key se kabhi nahi) |
| Platinum, Palladium, WTI/Brent/NG CFD | OANDA → BiQuote |
| Copper/Aluminium/Zinc/Nickel/Lead (USD per tonne) | Sirf BiQuote |
| Copper CFD (USD per lb), Wheat/Corn/Soy/Sugar CFD | Sirf OANDA |
| WTI·EIA, Brent·EIA, NG·HenryHub, *·Global monthly | Sirf Alpha Vantage |
| Heating Oil, Cocoa | **DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS** |

Chart header ke **source dropdown** se provider khud choose kar sakte ho. Chosen provider available na ho to app
yellow banner me batata hai — chupke se switch nahi karta.

## 7. Status ka matlab

| Dikhe | Matlab / kya karein |
|---|---|
| CONNECTED | Test pass — data aaya |
| NOT CONFIGURED / NOT TESTED | Key nahi daali (optional) — app phir bhi chalega |
| AUTHENTICATION FAILED | Key/token galat, ya OANDA token aur `OANDA_ENV`/account ID match nahi karte |
| RATE LIMITED | Free limit khatam (Twelve Data 8/min ya 800/day, Alpha Vantage 25/day) — wait karo / kal |
| DATA UNAVAILABLE | Provider pahuncha par data nahi diya (plan me nahi, ya symbol nahi) |
| PROVIDER DISCONNECTED | Internet / provider tak connection nahi |
| DISABLED | `X_ENABLED=false` ya Settings me off |
| HISTORICAL | End-of-day source (ECB / Alpha Vantage) — live price nahi |
| CLOSED | Market band hai (weekend / gold ka daily break) — last price dikh raha hai, live nahi |
| STALE | Provider ne market open bataya par naya tick nahi aaya (BiQuote: 2 min) — price purana ho sakta hai |
| "re-enter: encryption key changed" | `.env.local` ka `APP_ENCRYPTION_KEY` badal gaya — purani `.env.local` wapas lao ya keys dobara daalo |

Licence: sab providers **personal use** ke liye. DEVXTRADES ke paas data aage bechne/dikhane (redistribution) ka koi
adhikaar nahi hai, aur free plans bhi yeh nahi dete.
