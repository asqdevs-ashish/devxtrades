# DEVXTRADES ko Vercel par deploy karna (Hinglish guide)

Ye guide tumhare PC wale DEVXTRADES ko internet par (HTTPS ke saath, phone se bhi) chalane ke liye hai:
**GitHub (code) → Turso (database) → Vercel (app)**. Teeno ka free plan kaafi hai. Docker, Redis, PostgreSQL ya
apna server — kuch nahi chahiye.

> **Status (2026-12-07):** code Vercel ke liye tayyar kiya gaya hai aur local par Vercel jaise conditions mein test
> hua hai (production build, Turso/libSQL mode, `VERCEL=1` bina database ke). **Asli Vercel deployment abhi tak kisi
> ne nahi kiya.** Neeche ke Step 9 wala checklist pehli deployment ke baad khud chalao — tabhi "ready" maano.

---

## 0. Pehle samjho: free plans aur unki limits

Limits 2026-12-07 ko official pages se check ki gayi hain. Ye badal sakti hain, isliye signup se pehle ek baar dekh lo.

| Service | Free plan mein kya milta hai | Source |
|---|---|---|
| **Turso Free** | 100 databases, 5 GB storage, 500 million rows read / month, 10 million rows written / month, 3 GB syncs, 1 din ka point-in-time restore. **Credit card nahi chahiye.** Limit cross hui to database **block** ho jaata hai (bill nahi aata) jab tak plan upgrade na karo ya mahina na badle | [turso.tech/pricing](https://turso.tech/pricing) |
| **Vercel Hobby** | 1,000,000 function invocations, 100 GB Fast Data Transfer, 4 CPU-hours, function max 300 s, 1 hour runtime logs. Limit cross hui to feature 30 din ke liye ruk jaata hai | [vercel.com/docs/plans/hobby](https://vercel.com/docs/plans/hobby) |
| **Vercel Cron (Hobby)** | **Din mein sirf 1 baar** (±59 min). Zyada frequent cron likha to deployment fail hota hai | [Cron usage & pricing](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) |
| **Vercel Functions region (Hobby)** | Sirf **ek** region. Default `iad1` (Washington D.C., USA) | [Function regions](https://vercel.com/docs/functions/configuring-functions/region) |

Ek personal trading app ke liye ye limits kaafi hain. DEVXTRADES Turso par kam likhta hai (request budgets aur
"last seen" jaise counters throttle kiye gaye hain).

**Kuch bhi paid zaroori nahi hai.** Sirf ek cheez Pro ($20/user/month) se better hoti hai: browser band hone par bhi
har minute alerts check karna. Uska free tareeka bhi hai — Section 11 dekho. Bina tumhari permission ke koi paid
service add nahi ki gayi.

> Note: Dec 2026 mein Turso ne Supabase ke saath judne ki announcement ki hai. Plans badal sakte hain — signup ke
> waqt pricing page dekh lena.

---

## 1. PC par sab tayyar hai na?

```powershell
cd E:\trade-a2
npm run env:check       # sab OK? (Owner sign-in: AUTH_USERNAME / AUTH_PASSWORD .env.local mein — AUTH_SETUP_HINGLISH.md)
npm run build           # production build chalna chahiye
```

---

## 2. GitHub par code (private repo)

1. <https://github.com/new> → naam e.g. `devxtrades` → **Private** chuno → Create (README add mat karna).
2. PowerShell:

   ```powershell
   cd E:\trade-a2
   git status
   ```

   Check karo ki list mein `.env.local`, `.env.turso.local` ya `data/` **nahi** hai (ye `.gitignore` mein hain —
   tumhare secrets aur local database GitHub par kabhi nahi jaate). Doubt ho to:

   ```powershell
   git check-ignore -v .env.local data/devxtrades.db
   ```

   Dono lines aani chahiye (matlab ignored).

3. Remote add karke push (GitHub jo URL dikhaye wahi use karo):

   ```powershell
   git remote add origin https://github.com/<tumhara-username>/devxtrades.git
   git push -u origin master
   ```

   (Tumhari branch `master` hai. Vercel isi ko production branch maan lega — Step 7 mein check karna.)

---

## 3. Turso database banao

1. <https://turso.tech> → Sign up (GitHub se login sabse aasan). Free plan.
2. Dashboard mein **Create Database** → naam e.g. `devxtrades` → location: **tumhare paas wala region** (India ke
   liye Mumbai / `ap-south-1` agar list mein ho). App ka function region bhi Mumbai (`bom1`) rakha gaya hai, dono paas
   honge to app fast chalega.
3. Database kholo → **URL** copy karo (`libsql://devxtrades-<org>.turso.io` jaisa).
4. Usi database ke liye ek **token** banao (read + write wala). Token ek baar dikhta hai — copy kar lo.
   Ye **secret** hai: kisi ko mat bhejo, screenshot mat lo.

   (CLI pasand ho to: `turso db show devxtrades --url` aur `turso db tokens create devxtrades`.)

5. **Vercel se connect:** do tareeke hain —
   - **Manual (recommended, is guide mein yahi):** URL + token Step 8 mein Vercel Environment Variables mein daalo.
   - **Vercel Marketplace integration** (<https://vercel.com/marketplace/tursocloud>): Vercel ke andar se Turso
     database bana kar env vars khud add kar deta hai. Use karo to baad mein Settings → Environment Variables mein
     check karna ki naam exactly `TURSO_DATABASE_URL` aur `TURSO_AUTH_TOKEN` hain (alag naam ho to ye do naam
     khud add karo) aur `DATABASE_MODE=turso` bhi daalo.

---

## 4. Turso credentials PC par (sirf migration ke liye)

`E:\trade-a2\.env.turso.local` naam ki **nayi file** banao (VS Code mein) — `.env.local` mein **nahi**:

```
TURSO_DATABASE_URL=libsql://devxtrades-<org>.turso.io
TURSO_AUTH_TOKEN=<token>
```

Kyun alag file? Agar ye `.env.local` mein daloge to `npm run dev` bhi cloud database use karne lagega. Alag file
sirf `npm run db:turso` padhta hai. Ye file bhi git-ignored hai.

Check:

```powershell
npm run db:turso -- verify
```

Naye database par ye "schema version 0" jaisa kuch dikhayega. Token kabhi print nahi hota.

---

## 5. Database tables banao (migrate)

```powershell
npm run db:turso -- migrate
npm run db:turso -- verify
```

Saari migrations ek-ek transaction mein chalti hain. Sirf additive (naye tables/columns). Agar kabhi koi migration
data hata sakti ho to command ruk jaata hai aur `--allow-destructive` maangta hai — tab pehle backup lo
(`npm run db:turso -- export`).

App bhi khud check karta hai: schema purana ho to woh data likhne se mana karta hai aur yahi step batata hai.

---

## 6. (Optional) Apna local data Turso mein copy karo

Tumhare PC ke watchlists, drawings, layouts, EMAs, templates, alerts, paper trading, journal, theme, provider
settings aur encrypted API keys cloud mein chahiye?

```powershell
npm run db:turso -- push
```

- Local `data/devxtrades.db` sirf **read-only** khulta hai — kabhi badalta ya delete nahi hota.
- Turso mein pehle se workspace ho to command mana karta hai. `--replace` dena padega, aur tab bhi pehle Turso ka
  export `data/backups/turso-*.json` mein save hota hai.
- Sign-in sessions, login attempts, API usage counters copy **nahi** hote (woh production ke apne hain).
- **Zaroori:** encrypted provider keys sirf usi `APP_ENCRYPTION_KEY` se khulengi. Vercel mein wahi key daalna (Step 8).
  Agar nayi key daali to keys "unreadable" dikhengi — tab Settings → Data Providers mein dobara paste kar dena.

Push ke baad: `npm run db:turso -- verify` → row counts dikhenge (values nahi).

---

## 7. Vercel project

1. <https://vercel.com/signup> → GitHub se login → **Hobby** plan.
2. **Add New → Project** → apna `devxtrades` repo **Import**.
3. Configure Project screen par:
   - **Root Directory:** `./` (repo ka root — `package.json` wahin hai). Change mat karo.
   - **Framework Preset:** **Next.js** (auto-detect hota hai).
   - **Build Command:** default (`npm run build`). Iske pehle chalne wala `npm run setup` Vercel par khud skip ho
     jaata hai (wahan `.env.local` nahi banata).
   - **Install Command:** default (`npm install`). **Output Directory:** default.
4. **Deploy abhi mat dabao** — pehle Environment Variables (Step 8). Agar galti se deploy ho gaya to koi baat nahi:
   bina database ke app sirf "no production database" error dikhayega, kuch save nahi karega.
5. Project → Settings → Build and Deployment → **Node.js Version: 24.x** (PC par bhi 24 hai).
6. Project → Settings → Git → **Production Branch** = `master` (jo branch tum push karte ho).
7. Region: repo mein `vercel.json` hai jisme `"regions": ["bom1"]` (Mumbai) hai. Hobby par ek region allowed hai.
   - Kyun Mumbai? Turso ke paas rahe, aur default US region (`iad1`) se Binance ka public API kai baar HTTP 451
     "restricted location" deta hai (crypto candles server se aate hain). India se ye problem nahi aati.
   - Badalna ho to `vercel.json` mein region code badlo (e.g. `sin1`, `fra1`) aur push karo.

---

## 8. Environment Variables (Production vs Preview)

Vercel → Project → Settings → **Environment Variables**. Har variable ke saath environment chuno.

**Production** (zaroori):

| Variable | Value kahan se | Secret? |
|---|---|---|
| `APP_ENCRYPTION_KEY` | `.env.local` se **wahi** value (VS Code mein kholo, copy karo). Kabhi nayi mat banao agar keys push ki hain | Haan |
| `AUTH_USERNAME` | `.env.local` wala username | Nahi (par private rakho) |
| `AUTH_PASSWORD` | `.env.local` wala password — Vercel mein **jaisa hai waisa** paste karo (quotes ya `\$` nahi) | Haan |
| `AUTH_SESSION_SECRET` | 32+ characters: `.env.local` wala, ya naya random (safer: local se alag) — `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Vercel par ye khud nahi banta | Haan |
| `DATABASE_MODE` | `turso` | Nahi |
| `TURSO_DATABASE_URL` | Step 3 | Nahi |
| `TURSO_AUTH_TOKEN` | Step 3 | Haan |
| `APP_URL` | `https://<project>.vercel.app` (domain lagane ke baad woh) | Nahi |
| `DATA_MODE` | `live` | Nahi |

**Optional:**

| Variable | Kab |
|---|---|
| `AUTH_REMEMBER_DAYS` (30), `AUTH_SESSION_VERSION` (1), `AUTH_LOGIN_MAX_ATTEMPTS` (5), `AUTH_LOGIN_LOCKOUT_MINUTES` (15) | Default badalna ho |
| `CRON_SECRET` | Browser band hone par alerts (Section 11). 16+ random characters: `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"` |
| `OANDA_API_KEY`, `OANDA_ACCOUNT_ID`, `OANDA_ENV`, `TWELVEDATA_API_KEY`, `ALPHAVANTAGE_API_KEY` | Provider keys env se dena ho (warna Step 6 ki encrypted keys ya Settings use hoti hain) |
| `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` | Push notifications. Subject `mailto:tumhara@email` rakho (localhost wala nahi) |

**Kabhi mat karna:** koi secret `NEXT_PUBLIC_*` naam se (woh browser ko bhej diya jaata hai). `npm run env:check`
aise naam ko FAIL karta hai. `SQLITE_DATABASE_PATH` Vercel par mat daalo (wahan file database chalta hi nahi).

**Preview** (har non-production branch / PR ka deployment):
- Sabse safe: Preview mein `TURSO_*` **mat** daalo → preview deployment "no production database" dikhayega, aur
  production data ko chhoo bhi nahi sakta.
- Preview ko kaam karte dekhna ho: Turso mein **alag** database (`devxtrades-preview`) banao, uska URL/token sirf
  Preview environment mein daalo, aur us par Step 5 (migrate) chalao (`.env.turso.local` mein preview wale values
  rakh ke). Production database kabhi Preview ko mat do.

Env var badalne ke baad: **Deployments → latest → ⋯ → Redeploy** (variables sirf naye deployment par lagte hain).

---

## 9. Deploy + verification checklist

Deploy dabao. Build ~2–4 min. Phir `https://<project>.vercel.app` par ye sab khud check karo — tabhi "ready" maano:

| # | Check | Expected |
|---|---|---|
| 1 | `https://<app>/api/health` | `{"ok":true,...}` |
| 2 | `/` kholo | Sign-in page (HTTPS lock) |
| 3 | Galat password | "Incorrect username or password." |
| 4 | Sahi password, Remember ON | Workspace khulta hai |
| 5 | Status page (menu → Status) | Database: **TURSO · <tumhara Turso host>**, Deployment: **VERCEL · PRODUCTION** |
| 6 | BTC/USDT chart | Candles + **LIVE** (agar "restricted location"/451 error aaye to Step 7 region dekho) |
| 7 | XAUUSD (BiQuote) | Candles + stream |
| 8 | Drawing banao → page reload | Drawing wahi hai |
| 9 | Theme badlo → phone par kholo | Wahi theme (database se) |
| 10 | Settings → Security | Ye device "THIS BROWSER" ke saath; "Sign out all devices" kaam karta hai |
| 11 | PowerShell: `curl.exe -i https://<app>/api/v1/state` | `401` (bina login ke data nahi milta) |
| 12 | Settings → Data Providers → Test connection | Jo keys di hain woh CONNECTED |
| 13 | Browser band, dobara kholo | Sign-in nahi maangta (remember device) |
| 14 | Incognito window | Sign-in maangta hai |
| 15 | (Cron set kiya to) Section 11 ka curl | `200` JSON |
| 16 | Phone: browser menu → Install app / Add to Home screen | PWA install hota hai |
| 17 | Browser F12 → Console, app mein 1–2 min ghoomo | Koi laal error nahi |
| 18 | F12 → Network, kuch requests dekho | Koi `localhost` / `127.0.0.1` URL nahi; sab `https://<app>/…` ya providers ke |
| 19 | Settings → Data Providers | Keys sirf masked (`••••1234`) ya "Configured through .env.local" (Vercel env vars bhi isi label se dikhte hain); poori key kahin nahi dikhti |
| 20 | Settings → Security → "Sign out all devices", phir dobara open | Sign-in maangta hai (session khatam) |

Koi check fail ho to Vercel → Deployments → latest → **Logs** dekho (Hobby par 1 ghante tak). Log lines
`[devxtrades]` se shuru hoti hain; secrets kabhi log nahi hote.

---

### PWA install (app ki tarah)

| Device | Kaise |
|---|---|
| Windows (Chrome / Edge) | Address bar mein install icon, ya top bar ka **download (Install)** button → Install |
| Android (Chrome) | ⋮ menu → **Install app** / Add to Home screen |
| iPhone / iPad (Safari) | Share button → **Add to Home Screen** |

Phones par install ke liye HTTPS chahiye — Vercel URL par ye milta hai (local `http://192.168…` par nahi). Installed
app bhi wahi cookie use karta hai, isliye ek baar sign in, phir 30 din yaad rahega.

## 10. Custom domain + APP_URL

1. Vercel → Project → Settings → **Domains** → domain add karo (e.g. `trade.tumhara-domain.com`).
2. Vercel jo DNS record bataye (CNAME ya A) woh apne domain registrar mein add karo. HTTPS certificate Vercel khud
   banata hai (kuch minute).
3. `APP_URL` = `https://trade.tumhara-domain.com` (Production) → Redeploy.
4. Naye domain par ek baar sign in karna padega — cookies domain-specific hain (`.vercel.app` aur tumhara domain
   alag sessions rakhte hain). Ye normal hai.
5. Cookie configuration mein kuch badalna **nahi** padta: cookie mein koi `Domain` attribute nahi hai (`__Host-`
   cookie, sirf usi host ke liye), aur HTTPS par `Secure` khud lagta hai.

---

## 11. Alerts on Vercel (local vs cloud)

| | PC par (`npm start`) | Vercel par |
|---|---|---|
| App khula hai | Server worker har 30 s + browser | **Browser** alerts check karta hai (har chart update par), notification usi browser mein |
| App/browser band | Server worker har 30 s check karta rehta hai (PC on hona chahiye) | Sirf tab jab koi scheduler `/api/cron/alerts` call kare |

Vercel par koi "hamesha chalne wala" server nahi hota, isliye background loop wahan start hi nahi hota. Browser band
hone par alerts ke options:

1. **Free external scheduler (recommended, free):** e.g. cron-job.org (free account). Naya job:
   - URL: `https://<app>/api/cron/alerts`, method **GET**, har **5 minute**
   - Header: `Authorization: Bearer <CRON_SECRET>` (request headers wali setting mein — signup ke waqt check kar lena
     ki custom header option hai)
   - Har 5 min = ~8,640 calls/month — Vercel ke 1,000,000 free invocations ke andar.
2. **Vercel Cron (Hobby):** sirf din mein 1 baar — price alerts ke liye bekaar, isliye `vercel.json` mein add nahi
   kiya. (Har ghante/minute wala expression Hobby par deployment fail kar deta hai.)
3. **Vercel Schedules (beta):** docs ke hisaab se Hobby par har 15 min tak. Beta hai, limits badal sakti hain — abhi
   configure nahi kiya.
4. **Vercel Pro** ($20/user/month): cron har minute. **Paid — zaroori nahi.** Tum bologe tabhi.

Test (PowerShell, secret apna daalo):

```powershell
curl.exe -i -H "Authorization: Bearer <CRON_SECRET>" https://<app>/api/cron/alerts
```

`200` + JSON = theek. `401` = secret galat. `503 CRON_NOT_CONFIGURED` = Vercel mein `CRON_SECRET` nahi hai.
Ek saath do calls aayen to database lock ek ko rok deta hai; alert ek hi baar fire hota hai (cooldown + rising edge).

Browser band hone par **notification** chahiye to `WEB_PUSH_*` keys (`npm run vapid` se) Vercel mein daalo aur
Settings → Notifications → "Enable push on this device" (HTTPS par phone par bhi chalta hai).

---

## 12. Updates (naya version deploy)

```powershell
cd E:\trade-a2
npm run verify               # ya kam se kam: npm run typecheck; npm test; npm run build
npm run db:turso -- migrate  # agar naye version mein migration hai (pehle migrate, phir push)
git add -A
git commit -m "..."
git push
```

`master` par push → Vercel khud production deploy karta hai. Doosri branch push → Preview deployment.
Migration hamesha additive hoti hai, isliye pehle migrate karne se purana chal raha version nahi tootta.

---

## 13. Rollback (naya version kharab nikla)

Vercel → Project → **Deployments** → pichla theek deployment → ⋯ menu → **Promote to Production / Instant Rollback**
(jo option dikhe). Kuch seconds mein purana version live.

Database rollback nahi hota (migrations additive hain, purana code naye tables ko ignore karta hai). Data galat ho
gaya ho to Section 14.

---

## 14. Database backup aur restore

| Kya | Kaise |
|---|---|
| Regular backup (PC par JSON) | `npm run db:turso -- export` → `data/backups/turso-export-<time>.json`. Hafte mein ek baar achha hai |
| App se download | Settings → Data → Export (JSON) |
| Backup se restore | `npm run db:turso -- import data/backups/<file>.json --replace` (pehle current Turso ka export khud banta hai) |
| Kal tak ka koi bhi pal | Turso point-in-time restore (Free: 1 din): Turso dashboard / CLI se us time ka **naya** database banao → naya URL + token Vercel mein → Redeploy |
| Cloud data PC par lana | `export` karo, phir local app mein Settings → Data → Import (JSON) |

Local `data/devxtrades.db` in sab commands se kabhi overwrite ya delete nahi hota.

---

## 15. Problem aaye to

| Dikh raha hai | Fix |
|---|---|
| "This deployment has no production database" | `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` Production env mein daalo → Redeploy |
| "Database schema is outdated" | `npm run db:turso -- migrate` (Step 5), phir page reload |
| "Production database (Turso) did not answer" | Token galat/expired, ya Turso quota block. Turso dashboard dekho; naya token → Redeploy |
| "Sign-in is not set up yet" | `AUTH_USERNAME`, `AUTH_PASSWORD`, `AUTH_SESSION_SECRET` (32+) Production env mein → Redeploy. Notice mein galat variable ka naam hota hai |
| Password badalna hai | Vercel mein `AUTH_PASSWORD` edit → Redeploy (sab devices sign out) |
| Provider keys "unreadable" | Vercel ka `APP_ENCRYPTION_KEY` PC wale se alag hai. Wahi daalo, ya Settings mein keys dobara paste karo |
| Crypto charts khali / HTTP 451 | Function region US mein hai → `vercel.json` region check karo (Step 7) |
| Sab users sign out karne hain | `AUTH_SESSION_VERSION` badlo → Redeploy |
| Build fail | Vercel build logs; PC par `npm run build` same error dikhayega |
