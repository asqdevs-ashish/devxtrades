# Owner sign-in setup (Hinglish guide)

DEVXTRADES ek **single-owner** app hai: sirf ek username + password. Koi signup page nahi, koi doosra user nahi.
Username aur password tum **seedha `.env.local` mein likhte ho** — koi command chalane ki zaroorat nahi.

Password sirf server par rehta hai: browser ko kabhi nahi bheja jaata, database mein save nahi hota, logs ya API
responses mein kabhi nahi aata. `.env.local` GitHub par kabhi nahi jaata (`.gitignore` mein hai).

---

## 1. Pehli baar setup (Windows 11 · VS Code · PowerShell)

1. VS Code mein `E:\trade-a2\.env.local` kholo.
2. Ye lines dhoondo (nahi hain to file ke end mein add karo) aur **apne** values likho:

   ```
   AUTH_USERNAME=ramkumar
   AUTH_PASSWORD=apna-lamba-password-yahan
   AUTH_SESSION_SECRET=
   AUTH_REMEMBER_DAYS=30
   AUTH_SESSION_VERSION=1
   AUTH_LOGIN_MAX_ATTEMPTS=5
   AUTH_LOGIN_LOCKOUT_MINUTES=15
   ```

   | Variable | Kya likhna hai |
   |---|---|
   | `AUTH_USERNAME` | Apna username. Sirf letters, digits, `.` `_` `-` (spaces, quotes, `#`, `=`, `$` nahi). Case-sensitive |
   | `AUTH_PASSWORD` | Apna password — **kam se kam 10 characters** (3–4 words ka passphrase best). Example wala `MyStrongPassword` mat rakho |
   | `AUTH_SESSION_SECRET` | **Khaali chhod do.** `npm run dev` / `npm start` isme apne aap 64-character random value bhar dete hain (value screen par nahi dikhti). Pehle se 32+ characters ki value hai to woh **kabhi badli nahi jaati** |
   | Baaki chaar | Defaults theek hain (30 din remember, 5 galat try → 15 min lock) |

   **Password mein ye do characters dhyan se** (Next.js `.env.local` ko aise hi padhta hai — maine test kiya hai):

   | Character | Problem | Kya karo |
   |---|---|---|
   | `#` | Bina quotes ke `#` ke baad ka hissa **kat jaata hai** (`abc#def` → `abc`) | Password ko double quotes mein likho: `AUTH_PASSWORD="abc#def"` |
   | `$` | `$NAME` ko doosra variable samajh kar badal deta hai — **quotes ke andar bhi** | `$` ki jagah `\$` likho: `AUTH_PASSWORD=ab\$cd` (ya `$` use hi mat karo) |

   Shuru/aakhir mein spaces mat rakho. `npm run env:check` in sab galtiyon ko pakadta hai.

3. File save karo, phir app **restart** karo (environment sirf start par padha jaata hai):

   ```powershell
   # chal rahe terminal mein Ctrl+C, phir:
   npm run dev
   ```

   Pehli baar terminal mein ye line dikhegi: `generated AUTH_SESSION_SECRET in .env.local` — matlab secret ban gaya.

4. Browser mein <http://localhost:3000> kholo → sign-in page → username + password daalo.

Check karne ke liye (koi value print nahi hoti — na username, na password, na secret):

```powershell
npm run env:check
```

"Owner sign-in" section mein sab `OK` hona chahiye.

> Jab tak teeno (`AUTH_USERNAME`, `AUTH_PASSWORD`, `AUTH_SESSION_SECRET`) sahi nahi hain, app ek **"Sign-in is not
> set up yet"** notice dikhata hai (kaunsa variable galat hai, naam ke saath — value kabhi nahi) aur koi sign in nahi kar
> sakta. Har private API `503 AUTH_NOT_CONFIGURED` deta hai — data safe hai, bas lock hai.

### Password kaise check hota hai (security)

- Server `AUTH_PASSWORD` ko `process.env` se padhta hai (sirf server-side code; koi `NEXT_PUBLIC_` variable nahi).
- Type kiya password aur `AUTH_PASSWORD` dono ka pehle HMAC-SHA256 banta hai, phir Node.js `crypto.timingSafeEqual` se
  **constant-time** compare hota hai — jawab dene ka time na password batata hai na uski length.
- Username bhi constant-time compare hota hai, aur galat username / galat password par **same** jawab aata hai.
- Database mein sirf session ka hash aur ek credential fingerprint (password ka scrypt + HMAC, password nahi) jaata hai.

### Optional: password ki jagah sirf hash rakhna

Agar tum disk par password nahi, sirf uska scrypt hash rakhna chahte ho: `AUTH_PASSWORD` wali line delete karo, phir
`npm run auth:setup` chalao (woh `AUTH_PASSWORD_HASH` likhta hai). Dono ek saath kabhi mat rakho — app tab sign-in band
kar deta hai ("Set only one…"). `AUTH_PASSWORD` set ho to `auth:setup` kuch likhe bina ruk jaata hai.

---

## 2. Sign-in page

- **Show / hide password** — aankh wala button.
- **Remember this device** — default **ON**. 30 din (`AUTH_REMEMBER_DAYS`) tak is browser mein signed-in rahoge.
  Page refresh, browser band karke dobara kholna, app restart, PC restart, Vercel redeploy — sab ke baad bhi. Har din
  use karne par 30 din phir se aage badh jaata hai.
  - OFF kiya to browser band karte hi session khatam (aur server par max 12 ghante).
- Galat username **ya** galat password — dono par same message: *"Incorrect username or password."* (kaunsa galat hai
  ye nahi batata).
- Sign-in ke baad wahi page khulta hai jahan se aaye the (`/login?next=/settings` → `/settings`). Bahar ki site par
  redirect kabhi nahi hota (`//evil.com`, `https://…` → `/`).

### Remember device kaise kaam karta hai (koi fingerprinting nahi)

- Browser ko ek random session id milti hai, **HttpOnly cookie** mein (JavaScript isse padh hi nahi sakta).
- Cookie: `SameSite=Lax`, `Path=/`, koi `Domain` nahi; HTTPS par naam `__Host-devx_session` + `Secure`.
- Database mein sirf us id ka **SHA-256 hash** + device label ("Chrome on Windows", User-Agent se) save hota hai.
- localStorage / sessionStorage mein koi token **nahi** hota.
- Doosra browser, doosra profile, incognito window, doosra phone/PC, ya cookies clear → phir se sign in karna padega.
  Ye expected hai.

---

## 3. Sign out / devices

**Settings → Security** (ya top bar mein account button → "Security & devices"):

| Button | Kya hota hai |
|---|---|
| **Sign out** (upar, owner ke saath) | Sirf ye browser sign out |
| Kisi aur device ki row par **Sign out device** | Woh ek device sign out |
| **Sign out all devices** | Har browser/phone sign out (confirm poochta hai) |

Sign out par browser ki private cache (workspace cache, offline pages) bhi saaf hoti hai. Theme choice rehti hai
(woh secret nahi hai, sign-in page ka rang usi se aata hai). Sign out se pehle unsaved changes server par save kiye
jaate hain; agar server nahi mila to app poochta hai.

Phone par: Menu (☰) → neeche **Devices** / **Sign out**.

---

## 4. Galat password limit (lockout)

- Ek address (IP) se **5 galat attempts** (`AUTH_LOGIN_MAX_ATTEMPTS`) → **15 minute** lock (`AUTH_LOGIN_LOCKOUT_MINUTES`).
- Lock ke dauraan sahi password bhi refuse hota hai: *"Too many failed sign-in attempts. Try again in N minutes."*
- Count **database** mein hai (in-memory nahi), isliye restart ya naye Vercel instance se reset nahi hota.
- IP address raw save nahi hota — sirf secret ke saath HMAC hash.
- Ek global counter bhi hai (limit × 4) jo bahut saare IPs se aane wale attempts pakadta hai. Trade-off: koi attacker
  bahut IPs se try kare to tum bhi 15 min ke liye bahar reh sakte ho — lekin password guess nahi kar sakta.

Lock khatam karna ho jaldi: 15 minute ruko. (Local par chahiye to app band karke `AUTH_LOGIN_LOCKOUT_MINUTES=1` karke
restart kar sakte ho.)

---

## 5. Password badalna / sab ko sign out karna

| Kaam | Kaise |
|---|---|
| Password badalna | `.env.local` mein `AUTH_PASSWORD` badlo → save → restart (`Ctrl+C`, `npm run dev`). Purana password ab kaam nahi karta aur **har device sign out** ho jaata hai |
| Username badalna | `AUTH_USERNAME` badlo → restart (sab devices sign out) |
| Sab devices sign out, password same | `AUTH_SESSION_VERSION=1` → `2` karo, restart (Vercel par: env var badlo + redeploy) |
| Secret badalna | `AUTH_SESSION_SECRET` ki value delete karo (`AUTH_SESSION_SECRET=`) → `npm run dev` naya bana deta hai (sab sign out) |

Password bhool gaye? Koi "forgot password" email nahi hai (single owner). `.env.local` kholo — password wahin likha hai,
ya naya likh ke restart karo. Tumhara data, API keys, `APP_ENCRYPTION_KEY` sab waise hi rehte hain.

---

## 6. Vercel ke liye same login

Vercel → Project → Settings → **Environment Variables** (Production) mein ye daalo:

| Variable | Value |
|---|---|
| `AUTH_USERNAME` | Wahi username |
| `AUTH_PASSWORD` | Wahi password (Vercel mein quotes ya `\$` ki zaroorat **nahi** — jaisa password hai waisa hi paste karo) |
| `AUTH_SESSION_SECRET` | `.env.local` se copy karo (32+ characters). Safer: Vercel ke liye alag random value — `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| Baaki `AUTH_*` | Optional (defaults 30 / 1 / 5 / 15) |

Vercel par `npm run dev` nahi chalta, isliye wahan `AUTH_SESSION_SECRET` **khud daalna zaroori hai**. Env var badalne ke
baad **Redeploy** karo (variables sirf naye deployment par lagte hain). Values ko secret samjho — screenshot ya chat mein
mat bhejo. Poora process: [`VERCEL_DEPLOYMENT_HINGLISH.md`](./VERCEL_DEPLOYMENT_HINGLISH.md).

---

## 7. Kya public hai, kya protected

Bina sign-in ke sirf ye khulte hain: `/login`, `/offline`, `POST /api/auth/login`, `GET /api/health`
(sirf ok + time, koi data nahi), `/api/cron/*` (apna `CRON_SECRET` chahiye), static files (`/_next/static`, icons, manifest,
service worker).

Baaki **har** page aur **har** API server par session check karta hai (sirf frontend redirect par bharosa nahi):
bina session → API `401 UNAUTHENTICATED`, page → `/login`. Har change (POST/PUT/PATCH/DELETE) ko same-origin +
**CSRF token** (`x-csrf-token` header, cookie se match) chahiye, warna `403`.

---

## 8. Problem aaye to

| Dikh raha hai | Matlab / fix |
|---|---|
| "Sign-in is not set up yet" | Notice mein variable ka naam likha hota hai. `.env.local` theek karo, restart. `npm run env:check` bhi batata hai |
| "AUTH_SESSION_SECRET must be at least 32 characters" | Haath se chhota secret likha hai. Value delete karo (`AUTH_SESSION_SECRET=`) aur `npm run dev` chalao — naya ban jaayega |
| "AUTH_PASSWORD must be at least 10 characters" | Lamba password rakho, restart |
| "Set only one of AUTH_PASSWORD … and AUTH_PASSWORD_HASH" | Dono set hain. Normal setup mein `AUTH_PASSWORD_HASH` wali line delete karo |
| Sahi password par bhi "Incorrect…" | Restart kiya? Password mein `#` ya `$` to nahi (upar table)? `.env.local` mein `AUTH_PASSWORD` do baar to nahi? → `npm run env:check` |
| "Too many failed sign-in attempts" | 15 min ruko |
| Har kuch der mein sign out | "Remember this device" OFF tha, ya browser cookies clear kar raha hai |
| `403 CSRF_FAILED` | Page reload karo |
