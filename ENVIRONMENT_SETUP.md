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

`npm run dev` first runs `scripts/setup-env.mjs`, which:

1. creates `data/` (SQLite lives at `data/devxtrades.db`);
2. creates `.env.local` with a random 32-byte `APP_ENCRYPTION_KEY` (never overwritten once it exists).

On server start `src/instrumentation.ts` opens the database, applies migrations and starts the background alert
worker.

## 3. Environment variables (`.env.local`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `APP_ENCRYPTION_KEY` | yes (auto-created) | — | AES-256-GCM key for saved provider credentials. **Back it up with the database.** |
| `SQLITE_DATABASE_PATH` | no | `data/devxtrades.db` | Database file |
| `APP_URL` | no | `http://localhost:3000` | Informational |
| `DATA_MODE` | no | `live` | `demo` = simulated data everywhere (clearly badged) |
| `WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY` / `WEB_PUSH_SUBJECT` | no | — | Web Push; create with `npm run vapid` |
| `DEVXTRADES_DISABLE_WORKER` | no | `false` | `true` stops the background alert worker |

Provider API keys are **not** env variables — enter them in **Settings → Data Providers** (stored encrypted in
SQLite). Legacy `OANDA_API_KEY`, `OANDA_ACCOUNT_ID`, `OANDA_ENV`, `TWELVEDATA_API_KEY`, `ALPHAVANTAGE_API_KEY` are
still read as a fallback when no key is saved in Settings. Never use `NEXT_PUBLIC_*` for secrets.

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
| `APP_ENCRYPTION_KEY is not set` | `npm run setup`, restart |
| Saved keys show "re-enter: encryption key changed" | `.env.local` key changed; restore the old file or re-enter keys |
| Port 3000 busy | `npx next start -H 127.0.0.1 -p 3001` |
| Stale UI after an update | The app shows "A new version is available → Reload"; or hard-reload (Ctrl+Shift+R) |
| `node:sqlite` error | Node.js older than 22.13 — upgrade Node |
