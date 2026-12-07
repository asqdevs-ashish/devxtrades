# Environment setup

## 1. Requirements

- Windows 11, PowerShell
- **Node.js 22.13 or newer** (uses the built-in `node:sqlite`; tested with Node 24.22 / npm 11.19)
- ~500 MB disk for `node_modules`

Nothing else: no Docker, Redis, PostgreSQL or database server.

## 2. First run

```powershell
cd E:\trade-a2
npm install
npm run dev
```

Then write your owner sign-in in `.env.local` (`AUTH_USERNAME`, `AUTH_PASSWORD`, leave `AUTH_SESSION_SECRET=` empty —
see §3.2a) and restart (`Ctrl+C`, `npm run dev`). No command is needed for this. Until those are set the app starts
but shows "Sign-in is not set up yet" and every private API answers `503 AUTH_NOT_CONFIGURED`: nothing can be read
or changed until an owner exists.

`npm run dev` (and `npm run build` / `npm start`) first runs `scripts/setup-env.mjs` (`npm run setup`), which:

1. creates `data/` (SQLite lives at `data/devxtrades.db`);
2. if `.env.local` does **not** exist: creates it from `.env.example` (all sections and comments, every
   key empty) and fills in a random 32-byte `APP_ENCRYPTION_KEY`;
3. if `.env.local` exists: never rewrites it — only appends `APP_ENCRYPTION_KEY` when that line is missing or
   empty. **An existing key is never replaced** (a different key makes keys saved in Settings unreadable);
4. if `AUTH_SESSION_SECRET` is empty (or missing while `AUTH_USERNAME` / `AUTH_PASSWORD` are set): fills it with
   64 random characters in place (the value is not printed). A secret that is already set is never changed.
   Every other line of `.env.local` stays byte-for-byte the same. (Skipped on Vercel.)

On server start `src/instrumentation.ts` opens the database, applies migrations, validates the environment (encryption
key format **and** that it decrypts the saved credentials, `DATA_MODE`, provider flags), logs one line per provider
source (`[devxtrades] providers: binance=public, twelvedata=.env.local, …` — names only, never values) and starts
the background alert worker. Nothing there blocks startup: a missing optional key only means "Not configured".

## 3. Environment variables (`.env.local`)

`.env.example` is the commented template (safe to commit, no secrets). `.env.local` holds your values and is
git-ignored (`.env*.local`). Single source of truth in code: `src/lib/config/envSpec.ts`. Only variables listed
here are read; DEVXTRADES does not use DhanHQ or any other provider not listed.

### 3.1 Where values come from (precedence)

| Order | Source | Shown in Settings → Data Providers as |
|---|---|---|
| 1 | `.env.local` (or a real process environment variable) | **Configured through .env.local** |
| 2 | Key saved in Settings (AES-256-GCM in SQLite, decrypted with `APP_ENCRYPTION_KEY`) | **Encrypted app settings** |
| 3 | Nothing needed | **Public API · no key** |
| — | Nothing configured | **Not configured** (the app still runs) |

- Resolved **per field**: e.g. `OANDA_API_KEY` from `.env.local` + Account ID saved in Settings works.
- A key saved in Settings stays as the **fallback**: delete the variable from `.env.local`, restart, and the saved key is
  used again. Settings shows "fallback stored ••••1234" while `.env.local` overrides it.
- `X_ENABLED=true|false` overrides the on/off toggle in Settings (the toggle is then locked and says so). Empty = the
  Settings toggle decides (default on). Any other value is reported and ignored.
- `OANDA_ENV` overrides the Practice/Live selector in Settings the same way.
- Values typed in Settings and tested **before saving** are what that test uses (they are never written to disk).
- Next.js loads, first match wins: process environment → `.env.development.local`/`.env.production.local` →
  `.env.local` → `.env.development`/`.env.production` → `.env`. Changes need a **restart** (Ctrl+C, `npm run dev`).
- No secret ever reaches the browser or an API response: Settings receives only the source, the variable name and,
  for keys saved in Settings, a masked hint (`••••1234`). Messages from providers are scrubbed of the key.

### 3.2 A. Application

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `APP_ENCRYPTION_KEY` | **yes** — auto-created by `npm run setup` | — | 32-byte key (base64, or 64 hex characters) that encrypts keys saved in Settings. **Never change it once keys are saved; back it up with the database.** A passphrase still works (SHA-256 derived) and is kept for compatibility. |
| `SQLITE_DATABASE_PATH` | no | `data/devxtrades.db` | Database file (created automatically) |
| `DATA_MODE` | no | `live` | `live` = real providers only; `demo` = simulated data everywhere, labelled DEMO |
| `APP_URL` | no | `http://127.0.0.1:3000` | Address of the running app, used by `npm run providers:check`. On Vercel: the production `https://` address (the app never builds links from it, so a wrong value cannot break sign-in) |
| `NODE_ENV` | **do not set** | automatic | `npm run dev` → development, `npm start` → production. `env:check` warns if it is in `.env.local` |
| `PORT` | **not supported** | 3000 | The npm scripts pass `-p 3000`. Other port: `npx next dev -H 127.0.0.1 -p 3001` (or `npx next start …` after a build) and set `APP_URL` to match |

### 3.2a Owner sign-in

You write these yourself in `.env.local` (on Vercel: Project → Settings → Environment Variables) and restart; they
are read only on the server (`process.env`, never a `NEXT_PUBLIC_` variable) and never sent to the browser, an API
response, a log or the database. Details and Hinglish walkthrough: [`AUTH_SETUP_HINGLISH.md`](./AUTH_SETUP_HINGLISH.md).

```
AUTH_USERNAME=ramkumar
AUTH_PASSWORD=your-own-password-10-plus-characters
AUTH_SESSION_SECRET=
AUTH_REMEMBER_DAYS=30
AUTH_SESSION_VERSION=1
AUTH_LOGIN_MAX_ATTEMPTS=5
AUTH_LOGIN_LOCKOUT_MINUTES=15
```

| Variable | Required | Secret | Default | Purpose |
|---|---|---|---|---|
| `AUTH_USERNAME` | **yes** | no (keep private) | — | The single owner's username |
| `AUTH_PASSWORD` | **yes** | **yes** | — | The owner's password, ≥ 10 characters (max 1024). Compared in constant time (HMAC-SHA256 + `crypto.timingSafeEqual`). In `.env.local` write `$` as `\$` (Next expands `$NAME` even inside quotes) and put a password containing `#` in double quotes (unquoted, everything from `#` on is a comment). On Vercel paste it as is |
| `AUTH_SESSION_SECRET` | **yes** | **yes** | — | ≥ 32 random characters; signs session cookies and CSRF tokens. Leave it **empty** locally: `npm run dev` / `npm start` fill it. On Vercel set it yourself. Changing it signs every device out |
| `AUTH_PASSWORD_HASH` | no | **yes** | — | Optional alternative to `AUTH_PASSWORD`: a `scrypt:N:r:p:salt:hash` written by `npm run auth:setup`, for keeping no plain password on disk. Setting both is refused (setup notice, `env:check` FAIL) |
| `AUTH_REMEMBER_DAYS` | no | no | `30` | Lifetime of "Remember this device" (1–365), renewed while the app is used |
| `AUTH_SESSION_VERSION` | no | no | `1` | Change it to sign every device out at the next request |
| `AUTH_LOGIN_MAX_ATTEMPTS` | no | no | `5` | Failed sign-ins per address before a lockout (1–100); a global counter allows 4× this |
| `AUTH_LOGIN_LOCKOUT_MINUTES` | no | no | `15` | Lockout length (1–1440) |

Changing the username or password (then restarting) also signs every device out: each session stores a keyed
fingerprint of them (an HMAC over a scrypt of the password, never the password). `npm run env:check` validates the three
required variables (presence, length, `#` / `$` pitfalls, example passwords) without printing any value.

### 3.2b Database mode

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_MODE` | empty = automatic | `sqlite` = the local file (`SQLITE_DATABASE_PATH`); `turso` = Turso / libSQL. Empty: `turso` when `TURSO_DATABASE_URL` is set, else `sqlite`. Any other value is an error |
| `TURSO_DATABASE_URL` | — | `libsql://<db>-<org>.turso.io`. Put it in **Vercel**, not in `.env.local` (otherwise `npm run dev` uses the cloud database too). For `npm run db:turso` put it in `.env.turso.local` (git-ignored) |
| `TURSO_AUTH_TOKEN` | — | **Secret.** Database token; never printed, scrubbed from error messages |

On Vercel (`VERCEL=1`, set by Vercel) the `sqlite` mode is **refused** — even when set explicitly — because a Vercel
Function has no persistent disk: the app answers `503 DB_NOT_CONFIGURED` with instructions and creates no file. An
outdated Turso schema answers `503 DB_SCHEMA_OUTDATED` until `npm run db:turso -- migrate` has run; migrations are
never applied automatically to Turso, and a migration marked destructive is refused unless explicitly allowed
(`--allow-destructive`, `DEVX_ALLOW_DESTRUCTIVE_MIGRATIONS=1` for the local file). Deployment walkthrough:
[`VERCEL_DEPLOYMENT_HINGLISH.md`](./VERCEL_DEPLOYMENT_HINGLISH.md).

| Mode | Where data lives | Backups |
|---|---|---|
| `sqlite` (your PC) | `data/devxtrades.db` | Settings → Data & backup (files in `data/backups/`), `npm run db:backup` |
| `turso` (Vercel) | Turso cloud database | `npm run db:turso -- export` (JSON to `data/backups/` on your PC), Settings → Export JSON, Turso point-in-time restore (Free: 1 day) |

### 3.3 B. Cryptocurrency — public, no keys

| Variable | Default | Provider |
|---|---|---|
| `BINANCE_ENABLED` | empty (= on) | Binance Spot (REST + WebSocket) |
| `BINANCE_FUTURES_ENABLED` | empty (= on) | Binance USDⓈ-M perpetuals (USDT-settled; includes metal/energy-linked perpetuals, which are crypto derivatives — not spot metals or CME/ICE futures) |
| `BINANCE_COINM_ENABLED` | empty (= on) | Binance COIN-M perpetuals |
| `COINBASE_ENABLED` | empty (= on) | Coinbase spot (REST, polled ~10 s) |
| `KRAKEN_ENABLED` | empty (= on) | Kraken spot (REST, polled ~10 s) |

No API keys exist for these in DEVXTRADES: only public market-data endpoints are used.

### 3.4 C. Forex

| Variable | Secret | Purpose |
|---|---|---|
| `OANDA_ENABLED` | no | on/off override for OANDA |
| `OANDA_ENV` | no | `practice` (free demo account) or `live` (real-money account). Empty = Settings selector (default practice). The token must belong to the same environment |
| `OANDA_API_KEY` | **yes** | Personal access token (OANDA → My Account → My Services → Manage API Access) |
| `OANDA_ACCOUNT_ID` | no | v20 account ID, format `101-001-1234567-001` — **required together with the token** |
| `TWELVEDATA_ENABLED` | no | on/off override for Twelve Data |
| `TWELVEDATA_API_KEY` | **yes** | Twelve Data key (twelvedata.com → Account → API Keys). Forex. Gold/silver only on paid Grow+ plans, and only after Settings → Test connection has recorded the plan — a Basic key is never used for commodities |
| `FRANKFURTER_ENABLED` | no | on/off override for Frankfurter / ECB reference rates (public, no key, daily → HISTORICAL) |

### 3.5 D. Commodities

OANDA (metal/energy/agri CFDs) uses the section-C variables — set them once. (Twelve Data serves gold/silver only on paid Grow+ plans.)

| Variable | Secret | Purpose |
|---|---|---|
| `ALPHAVANTAGE_ENABLED` | no | on/off override for Alpha Vantage |
| `ALPHAVANTAGE_API_KEY` | **yes** | Alpha Vantage free key: gold/silver, WTI/Brent/natural gas, agri/copper, FX end-of-day (25 requests/day) |
| `BIQUOTE_ENABLED` | no | on/off override for BiQuote (public, **no key**). Live broker CFD quotes for gold, silver, platinum, palladium, WTI/Brent/natural gas, base metals and 19 forex pairs, 1m to 1D, with a live SignalR stream in the browser. Empty = on (Settings toggle). See BIQUOTE_INTEGRATION_REPORT.md |

### 3.6 E. Economic calendar & news — unavailable

There are **no** variables: no free calendar API is integrated (Twelve Data's `/economic_calendar` returns 404,
checked 2026-12-06) and news is not implemented (Alpha Vantage `NEWS_SENTIMENT` is premium). The Calendar panel and
Settings say "unavailable"; no events are invented.

### 3.7 F. Web Push & background worker

| Variable | Secret | Purpose |
|---|---|---|
| `WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY` | private: **yes** | VAPID pair. Generate with `npm run vapid` (writes both into `.env.local`; rotate with `npm run vapid -- --force`, which invalidates existing subscriptions) |
| `WEB_PUSH_SUBJECT` | no | `mailto:you@example.com` or an `https://` URL (default `mailto:devxtrades@localhost`) |
| `DEVXTRADES_DISABLE_WORKER` | no | `true` stops the in-process alert worker (default `false`, checks every 30 s). On Vercel the loop is never started |
| `CRON_SECRET` | **yes** | 16+ random characters. `GET /api/cron/alerts` runs one alert cycle when called with `Authorization: Bearer <CRON_SECRET>` (constant-time compare; a database lock prevents overlapping runs). Empty = the endpoint answers 503. Needed only on Vercel / without the in-process worker |

Email notifications are not implemented, so there are no SMTP variables.

### 3.8 Never

- Never put secrets in `NEXT_PUBLIC_*` variables (they are compiled into the browser bundle). `env:check` fails if
  one looks like a key/secret/token.
- Never commit `.env.local`; never put real values in `.env.example`.

### 3.9 Checking the configuration

```powershell
npm run env:check          # validates .env.local + database WITHOUT starting the app; prints no secret values
npm run providers:check    # tests every enabled provider THROUGH the running app (start it first)
```

`env:check` reports, per section: files found and git-ignored; `APP_ENCRYPTION_KEY` format **and** whether it decrypts
every credential saved in Settings; database folder, file and pending migrations; `DATA_MODE` / `APP_URL` validity;
`NODE_ENV` / `PORT` set by mistake; every provider's flag and credential source; invalid combinations (token without
account ID, invalid `OANDA_ENV` or flags, `X_ENABLED=true` without a key, a key on a disabled provider, placeholder values
such as `your-key-here`); only one of the two VAPID keys; `NEXT_PUBLIC_*` secrets; unused variables (e.g. `DHAN_*`).
Exit code 1 only for real problems; unconfigured optional providers are notes.

`providers:check` first checks `/api/health`, then signs in as the owner (asks for the password with hidden input;
username defaults to `AUTH_USERNAME`; for scripts `DEVX_USERNAME` / `DEVX_PASSWORD`), without "remember this device",
and signs that session out at the end. It calls `APP_URL` (or `--url=`) → `/api/v1/settings/providers` and, for each enabled + configured
provider, the same **Test connection** the Settings page uses. Results: **CONNECTED**, **NOT CONFIGURED** (keyed
provider without a key → *NOT TESTED*, no request made), **AUTHENTICATION FAILED**, **RATE LIMITED**,
**DATA UNAVAILABLE**, **PROVIDER DISCONNECTED**, **DISABLED**. Options: `--public-only` (spends no API credits),
`--only=oanda,twelvedata`. A Twelve Data test uses 2 of 800 daily credits, an Alpha Vantage test 1 of 25 daily
requests. Exit code 1 only when a provider **you configured with a key** fails or the app is not reachable. Results
are also stored and shown in Settings (Last test).

## 4. Network exposure

`npm run dev` and `npm start` bind to **127.0.0.1** (this PC only). `npm run dev:lan` binds to all interfaces so a
phone on the same Wi-Fi can open `http://<PC-IP>:3000` — anyone on that network could then use the app, and
browsers will not allow PWA install / Web Push over plain HTTP from a LAN IP. Every page and API route requires the
owner's session (checked on the server against the database); mutating routes also reject cross-site requests
(Origin / Sec-Fetch-Site check) and require the CSRF token.

## 5. Web Push (optional)

```powershell
npm run vapid
```

Restart DEVXTRADES, open **Settings → Notifications → Enable push on this device**. Works on `http://localhost`.
Phones need HTTPS: not provided by this local setup, provided by a Vercel deployment (put the same `WEB_PUSH_*` values
in Vercel and set `WEB_PUSH_SUBJECT` to a real `mailto:` address).

## 6. Background alerts — honest limits

The alert worker runs **inside the DEVXTRADES Node process** every 30 s, independent of open browser tabs. It stops
when the process stops, when you close the terminal, or when Windows sleeps/hibernates. Nothing runs while the PC
is off.

On **Vercel** there is no long-running process, so this loop is not started. Alerts are checked by the open browser
and by `GET /api/cron/alerts` whenever a scheduler calls it. Vercel Cron on Hobby runs at most once a day (more often
fails the deployment), so the free option for frequent checks is an external scheduler (every 5 min ≈ 8,640
invocations / month of the 1,000,000 included). Vercel Pro would allow per-minute cron — not required and not
configured. Details: [`VERCEL_DEPLOYMENT_HINGLISH.md`](./VERCEL_DEPLOYMENT_HINGLISH.md) section 11.

### Optional: start DEVXTRADES automatically at logon (Task Scheduler)

1. Build once: `npm run build`.
2. Open **Task Scheduler → Create Task…**
3. *General*: name `DEVXTRADES`, "Run only when user is logged on".
4. *Triggers*: **At log on** (your user).
5. *Actions*: Start a program
   - Program: `powershell.exe`
   - Arguments: `-NoProfile -WindowStyle Minimized -ExecutionPolicy Bypass -Command "cd 'E:\trade-a2'; npm start"`
6. *Conditions*: untick "Start only if on AC power" if you use a laptop.
7. *Settings*: tick "If the task fails, restart every 1 minute".

To keep alerts running, set **Settings → System → Power → Sleep = Never** while plugged in (your choice — it uses
more power).

## 7. Backups

- In the app: **Settings → Data & backup → Create backup / Restore** (a safety backup is taken before restore,
  import and reset).
- From PowerShell: `npm run db:backup` → `data\backups\devxtrades-<timestamp>-cli.db`.
- Also copy **`.env.local`**: without the same `APP_ENCRYPTION_KEY` the saved API keys in a backup cannot be
  decrypted (everything else restores fine; you would re-enter the keys).
- **Export JSON** (Settings) gives a portable copy of the workspace without any API keys.

## 8. Moving to another PC

Copy the project folder **including `data\` and `.env.local`**, run `npm install`, then `npm start`.

## 9. Troubleshooting

| Symptom | Fix |
|---|---|
| `APP_ENCRYPTION_KEY is not set` | `npm run setup`, restart (`npm run env:check` to confirm) |
| Settings shows "Configured through .env.local" but you want the Settings key | Delete that variable from `.env.local` and restart |
| A provider says AUTHENTICATION FAILED | Key/token wrong or (OANDA) token and `OANDA_ENV` / account ID do not match — re-copy it, restart, `npm run providers:check` |
| Saved keys show "re-enter: encryption key changed" | `.env.local` key changed; restore the old file or re-enter keys |
| Port 3000 busy | `npx next start -H 127.0.0.1 -p 3001` and `APP_URL=http://127.0.0.1:3001` |
| Stale UI after an update | The app shows "A new version is available → Reload"; or hard-reload (Ctrl+Shift+R) |
| `node:sqlite` error | Node.js older than 22.13 — upgrade Node |
| "Sign-in is not set up yet" / `503 AUTH_NOT_CONFIGURED` | The notice names the variable. Set `AUTH_USERNAME`, `AUTH_PASSWORD`, `AUTH_SESSION_SECRET` (empty is fine locally) in `.env.local`, restart |
| "AUTH_SESSION_SECRET must be at least 32 characters" | Delete its value (`AUTH_SESSION_SECRET=`) and run `npm run dev`: a new one is generated |
| "Incorrect username or password" with the right password | Restarted after editing `.env.local`? `#` or `$` in the password (see §3.2a)? `npm run env:check` → Owner sign-in section |
| "Too many failed sign-in attempts" | Wait for the lockout (`AUTH_LOGIN_LOCKOUT_MINUTES`, default 15) |
| "This deployment has no production database" | Vercel without `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` — add them, redeploy |
| "Production database schema is at version …" | `npm run db:turso -- migrate` |
