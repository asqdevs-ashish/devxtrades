# FREE PROVIDER SETUP — DEVXTRADES (Hinglish guide)

> Research date: **2026-12-01**. Limits aur plans badal sakte hain — har provider ka official link neeche diya hai,
> setup se pehle ek baar check kar lena. Full details: `FREE_API_RESEARCH.md`.

## Pehle yeh samjho (sabse important)

- **Crypto ke liye kuch bhi setup nahi karna.** Binance, Binance Futures (USDⓈ-M + COIN-M), Coinbase aur Kraken
  public APIs hain — koi account, koi key nahi. App kholte hi live data aata hai.
- **Forex daily chart bhi bina key ke chalta hai** — Frankfurter (ECB reference rates). Yeh din me ek baar ka
  official rate hai, isliye app isko **HISTORICAL** dikhata hai, kabhi LIVE nahi.
- **Intraday forex (1m, 5m, 1h…) ke liye** ek key chahiye: **OANDA Practice** (best, bid/ask ke saath) ya
  **Twelve Data Basic** (free, 800 requests/day).
- **Commodities (gold, oil…)**: free me exchange futures data kahin nahi milta. Options:
  - **OANDA Practice** → gold, silver, platinum, palladium, oil, natural gas, wheat, corn… ke **CFD** prices (live).
  - **Alpha Vantage free key** → gold/silver spot + EIA oil/gas daily + monthly agri prices (**end-of-day**).
- Saari keys **Settings → Data Providers** me daalni hain. `.env` file me kuch edit karne ki zarurat nahi.
- Keys **encrypted** (AES-256-GCM) SQLite me save hoti hain. Browser me kabhi wapas nahi aati — sirf last 4
  characters dikhte hain (`••••1234`).

---

## 1. Binance / Binance Futures / Coinbase / Kraken (Crypto)

| | |
|---|---|
| Official | Binance: https://github.com/binance/binance-spot-api-docs · Coinbase: https://docs.cdp.coinbase.com · Kraken: https://docs.kraken.com/api/ |
| Account | **Nahi chahiye** |
| Key | **Nahi chahiye** — app me "Public API – No key required" likha dikhega |
| Live / historical | Binance: live WebSocket + history (1s se 1M tak). Coinbase/Kraken: REST, har 10s refresh |
| Limits | Binance 6,000 weight/min per IP; app normal use me iske paas bhi nahi jaata |
| Licence | Public market data, personal use ke liye |

**DEVXTRADES me:** Settings → Data Providers → Crypto providers → card kholo → **Test connection** dabao →
"Reachable. BTCUSDT last close …" aana chahiye. Bas.

> Note: Binance kuch countries me blocked hai. Is PC se 2026-12-01 ko sab endpoints chal rahe the.

---

## 2. OANDA Practice (Forex + Commodity CFDs) — optional, best for live forex

| | |
|---|---|
| Official | https://developer.oanda.com/rest-live-v20/introduction/ |
| Free? | Haan — **fxTrade Practice (demo) account** free hai |
| Eligibility | **Country pe depend karta hai.** Agar OANDA ki site "unable to offer accounts to residents of this country" dikhaye, to aapke region me available nahi hai — tab isko skip karo aur Twelve Data / Alpha Vantage use karo. India ke liye official page se confirm nahi ho paaya, khud signup try karke dekho. Restriction bypass (VPN, galat address) **mat karna**. |
| Credentials | 1) **API token** 2) **Account ID** (format jaisa `101-001-1234567-001`) |
| Limits | 120 requests/second, 20 streams — personal use ke liye bahut hai |
| Data | Forex bid/ask live, candles 5s se monthly tak; metals/energy/agri **CFDs** (aapke OANDA division pe depend) |
| Licence | Aapke OANDA agreement ke hisaab se, personal use |

**Steps:**
1. OANDA website pe **demo / practice account** banao.
2. Login karke **My Account → Manage API Access** (My Services ke andar) kholo.
3. API licence accept karo → **Generate** dabao → token copy karo (sirf ek baar dikhta hai, safe rakhna).
4. Account ID wahi portal me account list me dikhega (practice account wala copy karna).
5. DEVXTRADES → **Settings → Data Providers → Forex providers → OANDA v20 (Practice)** card kholo.
6. **API token** aur **Account ID** paste karo, Environment = **Practice (demo)**.
7. **Test connection** dabao → "Connected to practice account (USD). N tradeable instruments." aana chahiye.
   Test result me yeh bhi dikhega ki kaunse metals/commodities aapke account me hain.
8. **Save** dabao. Ab EUR/USD, XAU/USD etc. ke charts OANDA se live aayenge.

> Dhyan do: Practice prices broker ke CFD quotes hain — exchange futures nahi, aur live account se thoda alag ho
> sakte hain.

---

## 3. Twelve Data Basic (Forex) — optional

| | |
|---|---|
| Official | Pricing: https://twelvedata.com/pricing · Docs: https://twelvedata.com/docs |
| Free plan | **Basic ($0)** |
| Credentials | Sirf **API key** |
| Limits | **8 requests/minute, 800/day** (00:00 UTC pe reset). App khud count karta hai aur limit se pehle ruk jaata hai (RATE LIMITED dikhata hai) |
| Live | Real-time **forex** ✅ (polled). WebSocket sirf **trial** (8 symbols) — app use nahi karta |
| Commodities | ❌ **Basic plan pe commodity market data nahi hai** (XAU/USD, WTI etc. ke liye paid Grow plan chahiye) |
| Licence | Basic = personal / internal use only, commercial nahi |

**Steps:**
1. https://twelvedata.com pe free account banao (email verify).
2. Dashboard me **API Keys** section se key copy karo.
3. DEVXTRADES → Settings → Data Providers → **Twelve Data (Basic)** → key paste → **Test connection**.
   Result me plan aur "EUR/USD = …" dikhega. (Test 1 credit use karta hai.)
4. **Save**.

> Tip: 8/min ka matlab hai ek saath bahut saare forex charts/watchlist khologe to RATE LIMITED aa sakta hai.
> OANDA available ho to forex ke liye OANDA better hai.

---

## 4. Alpha Vantage (Forex EOD + Gold/Silver + Oil/Gas + Agri) — optional

| | |
|---|---|
| Official | Docs: https://www.alphavantage.co/documentation/ · Key: https://www.alphavantage.co/support/#api-key |
| Free | Free key, lifetime |
| Credentials | Sirf **API key** |
| Limits | **25 requests per day** — bahut kam! App har response ko SQLite me 6–24 ghante cache karta hai aur counter rakhta hai |
| Data (free) | FX daily/weekly/monthly; **Gold/Silver spot + history**; **WTI, Brent, Natural Gas** daily (EIA); **Copper, Wheat, Corn, Cotton, Sugar, Coffee** monthly (global price) |
| Live? | ❌ Sab end-of-day / monthly — app inko **HISTORICAL** dikhata hai |
| Licence | Personal use; FRED/IMF series unke terms ke under |

**Steps:**
1. https://www.alphavantage.co/support/#api-key pe form bharo → free key turant milti hai.
2. DEVXTRADES → Settings → Data Providers → **Alpha Vantage (free key)** → key paste → **Test connection**
   (1 request use hoti hai) → "Key valid. EUR/USD = …" → **Save**.
3. Ab ye instruments kaam karenge: XAU/USD & XAG/USD (daily), **WTI·EIA**, **Brent·EIA**, **NG·HenryHub** (daily),
   **Copper/Wheat/Corn/Cotton/Sugar/Coffee ·Global** (sirf **1M** timeframe).

---

## 5. Frankfurter (ECB rates) — kuch nahi karna

Keyless. Forex ke daily/weekly/monthly charts (INR samet 30 currencies). Settings me "Public API – No key required".
Intraday nahi milta — 1m/1h buttons disabled dikhenge (yeh bug nahi, honest behaviour hai).

---

## 6. Kaunsa instrument kahan se aayega (default order)

| Instrument | Pehla source (agar configured) → fallback |
|---|---|
| Crypto (har exchange alag instrument) | Wahi exchange (Binance / Coinbase / Kraken) — kabhi mix nahi hota |
| Forex pairs | OANDA → Twelve Data → Alpha Vantage (EOD) → Frankfurter (EOD, keyless) |
| Gold / Silver | OANDA CFD → Alpha Vantage spot (EOD) → Twelve Data (paid plan only) |
| Platinum, Palladium, Copper CFD, WTI/Brent/NG CFD, Wheat/Corn/Soy/Sugar CFD | Sirf OANDA |
| WTI·EIA, Brent·EIA, NG·HenryHub, *·Global monthly | Sirf Alpha Vantage |
| Heating Oil, Cocoa | **DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS** |

Chart header me **source dropdown** se manually provider choose kar sakte ho. Agar chosen provider available nahi,
to app yellow banner me batata hai ki dusra source use ho raha hai — kabhi chupke se switch nahi karta.

## 7. Problem aaye to

| Dikhe | Matlab / kya karein |
|---|---|
| NOT CONFIGURED | Us instrument ke kisi provider ki key save nahi hai |
| RATE LIMITED | Free limit khatam (Twelve Data 8/min ya Alpha Vantage 25/day). Thoda wait karo / kal tak |
| HISTORICAL | End-of-day source (ECB / Alpha Vantage) — live price nahi hai |
| STALE | 2+ minute se naya data nahi aaya |
| DISCONNECTED | Internet / provider tak connection nahi |
| "re-enter: encryption key changed" | `.env.local` ka `APP_ENCRYPTION_KEY` badal gaya — key dobara daalo |
