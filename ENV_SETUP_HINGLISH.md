# `.env.local` setup — beginner guide (Hinglish · Windows 11 · VS Code · PowerShell)

Yeh guide un logon ke liye hai jo pehli baar DEVXTRADES chala rahe hain. Har provider ka signup/limits detail me:
`FREE_PROVIDER_SETUP.md`. Har variable ka English reference: `ENVIRONMENT_SETUP.md`.

> **Sabse zaroori baat:** sirf crypto aur daily forex chahiye to **kuch bhi bharna nahi hai**. Binance, Coinbase,
> Kraken aur ECB (Frankfurter) bina key ke chalte hain. Keys sirf optional providers ke liye hain.

---

## 1. `.env.local` kya hai?

Project folder (`E:\trade-a2`) me ek chhoti text file — app ki settings aur **secret keys** ke liye.

- `.env.example` = template (sirf naam + samjhane wale comments, koi asli key nahi). Isko **edit mat karo**.
- `.env.local` = **aapki** file. Ye git me kabhi commit nahi hoti (`.gitignore` me hai). Kisi ko mat bhejo,
  screenshot me mat dikhao.

## 2. Kya automatic banta hai, kya aapko bharna hai

| Cheez | Kaun banata hai |
|---|---|
| `.env.local` file khud | **Automatic** — `npm run setup` (aur `npm run dev` / `npm start` se pehle apne aap) |
| `APP_ENCRYPTION_KEY` | **Automatic** — random 32-byte key. **Kabhi mat badlo, kabhi mat delete karo** |
| `SQLITE_DATABASE_PATH`, `DATA_MODE`, `APP_URL`, `WEB_PUSH_SUBJECT`, `DEVXTRADES_DISABLE_WORKER` | Template se default value aa jaati hai — chhed-chhaad ki zarurat nahi |
| `WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY` | **Command se** — `npm run vapid` (sirf agar background notifications chahiye) |
| `OANDA_API_KEY`, `OANDA_ACCOUNT_ID`, `TWELVEDATA_API_KEY`, `ALPHAVANTAGE_API_KEY` | **Aap bharte ho** — sirf jo provider chahiye. Baaki **khali chhod do** |
| `*_ENABLED`, `OANDA_ENV` | Khali chhod do (khali = Settings page decide karega) |
| `NODE_ENV`, `PORT` | **Mat likho** — app khud set karta hai (port hamesha 3000) |

Agar `.env.local` pehle se hai to setup usko **kabhi overwrite nahi karta**, aur purani `APP_ENCRYPTION_KEY` kabhi
replace nahi hoti (warna Settings me save ki hui keys padhi nahi ja sakengi).

## 3. Step by step

### Step 1 — VS Code me project kholo

VS Code → **File → Open Folder…** → `E:\trade-a2`. Phir **Terminal → New Terminal** (neeche PowerShell khulega).

### Step 2 — Install + file banao

```powershell
npm install
```

```powershell
npm run setup
```

Output me `created .env.local from .env.example with a new APP_ENCRYPTION_KEY` aayega (ya kuch nahi, agar file
pehle se thi — woh bhi sahi hai).

### Step 3 — Check karo (koi secret print nahi hota)

```powershell
npm run env:check
```

`Environment OK` aana chahiye. Optional providers "not configured (optional)" dikhenge — yeh error nahi hai.

### Step 4 — (Optional) key daalo

```powershell
code .env.local
```

File VS Code me khulegi. Jo provider chahiye uski line dhoondo aur `=` ke **baad** key paste karo — **bina space,
bina quotes**:

```
TWELVEDATA_API_KEY=yahan-aapki-key
```

**Ctrl+S** se save karo. Jo provider nahi chahiye uski line `=` pe khali hi rehne do.

#### Kaunsi key kis variable me

| Provider | Kya milta hai | Kahan register | Variable | Account ID? |
|---|---|---|---|---|
| Binance / Coinbase / Kraken | Crypto live | — (zaroorat nahi) | — | — |
| Frankfurter (ECB) | Forex daily | — (zaroorat nahi) | — | — |
| **BiQuote** | Gold/silver/oil/forex **live** (broker CFD, 1m–1D, live stream) | — (zaroorat nahi, default ON) | — (`BIQUOTE_ENABLED=false` se band) | — |
| **OANDA Practice** | Forex live + gold/oil CFDs | https://fxtrade.oanda.com/your_account/fxtrade/register/gate → My Account → My Services → Manage API Access | `OANDA_API_KEY` | ✅ **Haan** → `OANDA_ACCOUNT_ID` (jaise `101-001-1234567-001`), aur `OANDA_ENV=practice` |
| **Twelve Data Basic** | Forex real-time (8 credits/min, 800/day — app khud bachata hai; gold/silver Basic pe nahi) | https://twelvedata.com/register → https://twelvedata.com/account/api-keys | `TWELVEDATA_API_KEY` | ❌ |
| **Alpha Vantage** | Gold/silver/oil/gas/agri + forex end-of-day (25/day) | https://www.alphavantage.co/support/#api-key | `ALPHAVANTAGE_API_KEY` | ❌ |

Sirf **OANDA** ko account ID chahiye. Token aur account ID dono ek hi environment (practice ya live) ke hone chahiye.

#### PowerShell se bharna ho to (copy-paste example)

VS Code se edit karna sabse aasaan hai. Phir bhi terminal se karna ho to — **`$value` me apni asli key daalo**
(neeche wali value sirf example hai, asli key nahi):

```powershell
$name  = "TWELVEDATA_API_KEY"
$value = "paste-your-key-here"
$file  = Join-Path (Get-Location) ".env.local"
$lines = @(Get-Content $file)
if ($lines -match "^$name=") { $lines = $lines -replace "^$name=.*$", "$name=$value" } else { $lines += "$name=$value" }
[System.IO.File]::WriteAllLines($file, [string[]]$lines)
```

- Pehli do lines badal ke dusre variable ke liye bhi chala sakte ho (`OANDA_API_KEY`, `OANDA_ACCOUNT_ID`,
  `ALPHAVANTAGE_API_KEY`).
- Yeh existing line ko replace karta hai (duplicate nahi banata) aur file UTF-8 me (bina BOM) save karta hai.
- `paste-your-key-here` jaisa placeholder reh gaya to `npm run env:check` **FAIL** dikhayega — yaad dilane ke liye.
- `Set-Content -Encoding utf8` mat use karna (Windows PowerShell 5.1 me woh file ke shuru me BOM daal deta hai).

### Step 5 — App restart karo

`.env.local` sirf **start hote waqt** padhi jaati hai. Jis terminal me app chal raha hai wahan **Ctrl+C**, phir:

```powershell
npm run dev
```

Start hote hi terminal me ek line aati hai, jaise:
`[devxtrades] providers: binance=public, …, twelvedata=.env.local, oanda=not configured, …` — sirf naam, key kabhi nahi.

### Step 6 — Connection test karo

App chalte hue **doosra terminal** kholo (Terminal → New Terminal):

```powershell
npm run providers:check
```

Ye pehle tumhara **password** poochega (hidden — type karte waqt kuch nahi dikhega; username Enter dabane par
`AUTH_USERNAME` wala). Ye ek temporary sign-in karta hai aur test ke baad khud sign out kar deta hai. Owner abhi set
nahi hai? Pehle `.env.local` mein `AUTH_USERNAME` + `AUTH_PASSWORD` likho aur restart karo
([`AUTH_SETUP_HINGLISH.md`](./AUTH_SETUP_HINGLISH.md)).

Har provider ke saamne status aayega:

| Status | Matlab |
|---|---|
| CONNECTED | Sab theek, data aaya |
| NOT CONFIGURED · NOT TESTED | Key nahi daali (optional, koi baat nahi) |
| AUTHENTICATION FAILED | Key galat / OANDA token aur account ID ya `OANDA_ENV` match nahi |
| RATE LIMITED | Free limit khatam — baad me try karo |
| DATA UNAVAILABLE | Provider mila par data nahi diya |
| PROVIDER DISCONNECTED | Internet / provider down |

Credits bachane ke liye sirf keyless test: `npm run providers:check -- --public-only`.
Ek provider: `npm run providers:check -- --only=oanda`.

### Step 7 — App me verify karo

1. Browser: http://localhost:3000 → **Settings → Data Providers**.
2. Card pe chip: **Configured through .env.local** (key `.env.local` se aa rahi hai) / **Encrypted app settings** /
   **Public API · no key** / **Not configured**. Key ki value kabhi nahi dikhti.
3. Card kholo → **Test connection** → wahi status jo upar.
4. Chart pe instrument kholo (jaise EUR/USD 1m with OANDA) → header me source aur **LIVE** / **HISTORICAL** badge
   dekho. HISTORICAL = end-of-day data (ECB / Alpha Vantage) — yeh normal hai.

## 4. Settings page wala tareeka (bina `.env.local` edit kiye)

Settings → Data Providers → card → key paste → **Test connection** → **Save**. Key encrypted (AES-256-GCM) SQLite me
save hoti hai. Dono jagah key ho to **`.env.local` jeetegi**; Settings wali fallback rahegi. Settings wali key hatane ke
liye **Remove saved key** (confirm maangta hai; `.env.local` ko nahi chhoota).

## 5. Common galtiyan

| Galti | Sahi |
|---|---|
| `TWELVEDATA_API_KEY = abc` (space) ya `"abc"` | `TWELVEDATA_API_KEY=abc` |
| Key bhar ke restart nahi kiya | Ctrl+C → `npm run dev` |
| OANDA token daala, account ID nahi | Dono chahiye: `OANDA_API_KEY` + `OANDA_ACCOUNT_ID` |
| Live OANDA token + `OANDA_ENV` khali/practice | Practice token ↔ `practice`, live token ↔ `live` |
| `APP_ENCRYPTION_KEY` badal di | Purani `.env.local` wapas lao (backup se), warna Settings wali keys dobara daalni padengi |
| `APP_ENCRYPTION_KEY` do baar likhi hai (alag values) | **Aakhri line wali chalti hai** — Settings ki keys usi se encrypt hui hain, usko kabhi delete mat karo. `npm run env:check` batata hai kaunsi line use ho rahi hai aur kya woh saved keys decrypt karti hai; tabhi doosri (upar wali) line hatao |
| Code update ke baad `npm run dev` chalta raha | Ek baar Ctrl+C → `npm run dev`, taaki purani in-memory state (purana code) saaf ho jaaye |
| `.env.local` delete ho gayi | `npm run setup` nayi bana dega — par nayi key ke saath, to Settings me saved keys dobara daalni hongi |
| Secret `NEXT_PUBLIC_…` variable me | Kabhi nahi — woh browser me chala jaata hai |

## 6. Backup

`.env.local` ko `data\devxtrades.db` ke saath backup karo (dono ek saath). Bina sahi `APP_ENCRYPTION_KEY` ke
database backup me saved keys decrypt nahi hongi (baaki sab data theek restore hota hai).
