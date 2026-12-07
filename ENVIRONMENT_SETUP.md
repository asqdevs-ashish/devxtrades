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

`npm run dev` (and `npm run build` / `npm start`) first runs `scripts/setup-env.mjs` (`npm run setup`), which:

1. creates `data/` (SQLite lives at `data/devxtrades.db`);
2. if `.env.local` does **not** exist: creates it from `.env.example` (all sections and comments, every
   key empty) and fills in a random 32-byte `APP_ENCRYPTION_KEY`;
3. if `.env.local` exists: never rewrites it — only appends `APP_ENCRYPTION_KEY` when that line is missing or
   empty. **An existing key is never replaced** (a different key makes keys saved in Settings unreadable).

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
| `APP_URL` | no | `http://127.0.0.1:3000` | Address of the running app, used by `npm run providers:check` |
| `NODE_ENV` | **do not set** | automatic | `npm run dev` → development, `npm start` → production. `env:check` warns if it is in `.env.local` |
| `PORT` | **not supported** | 3000 | The npm scripts pass `-p 3000`. Other port: `npx next dev -H 127.0.0.1 -p 3001` (or `npx next start …` after a build) and set `APP_URL` to match |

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
| `DEVXTRADES_DISABLE_WORKER` | no | `true` stops the in-process alert worker (default `false`, checks every 30 s) |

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

`providers:check` calls `APP_URL` (or `--url=`) → `/api/v1/settings/providers` and, for each enabled + configured
provider, the same **Test connection** the Settings page uses. Results: **CONNECTED**, **NOT CONFIGURED** (keyed
provider without a key → *NOT TESTED*, no request made), **AUTHENTICATION FAILED**, **RATE LIMITED**,
**DATA UNAVAILABLE**, **PROVIDER DISCONNECTED**, **DISABLED**. Options: `--public-only` (spends no API credits),
`--only=oanda,twelvedata`. A Twelve Data test uses 2 of 800 daily credits, an Alpha Vantage test 1 of 25 daily
requests. Exit code 1 only when a provider **you configured with a key** fails or the app is not reachable. Results
are also stored and shown in Settings (Last test).

## 4. Network exposure

`npm run dev` and `npm start` bind to **127.0.0.1** (this PC only). `npm run dev:lan` binds to all interfaces so a
phone on the same Wi-Fi can open `http://<PC-IP>:3000` — anyone on that network could then use the app, and
browsers will not allow PWA install / Web Push over plain HTTP from a LAN IP. Mutating API routes reject
cross-site requests (Origin / Sec-Fetch-Site check).

## 5. Web Push (optional)

```powershell
npm run vapid
```

Restart DEVXTRADES, open **Settings → Notifications → Enable push on this device**. Works on `http://localhost`.
Phones need HTTPS (not provided by this local setup).

## 6. Background alerts — honest limits

The alert worker runs **inside the DEVXTRADES Node process** every 30 s, independent of open browser tabs. It stops
when the process stops, when you close the terminal, or when Windows sleeps/hibernates. Nothing runs while the PC
is off.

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
