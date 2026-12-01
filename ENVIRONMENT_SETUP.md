# Environment setup

## 1. Which file do I edit?

Create `.env.local` in the project root (same folder as `package.json`):

```powershell
Copy-Item .env.example .env.local
notepad .env.local
```

`.env.local` is git-ignored. Templates are safe to share; real values are not.

## 2. Mandatory vs optional

| Variable | Mandatory | Default if absent | Effect |
|---|---|---|---|
| `DATA_MODE` | no | `live` | `demo` = simulated data everywhere (badged) |
| `BINANCE_ENABLED` | no | enabled | `false` hides Binance spot |
| `BINANCE_FUTURES_ENABLED` | no | enabled | `false` hides Binance perpetuals |
| `COINBASE_ENABLED` | no | enabled | `false` hides Coinbase |
| `KRAKEN_ENABLED` | no | enabled | `false` hides Kraken |
| `OANDA_ENABLED` | no | `false` | needs both `OANDA_API_KEY` and `OANDA_ACCOUNT_ID` |
| `OANDA_ENV` | no | `practice` | `live` switches host to `api-fxtrade.oanda.com` |
| `TWELVEDATA_ENABLED` | no | `false` | needs `TWELVEDATA_API_KEY` |
| `APP_URL` | no | `http://localhost:3000` | used in deployment docs/links |
| `DHAN_*`, `WEB_PUSH_*`, `EMAIL_*`, `DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET` | no | empty | reserved, unused by this build |

**There are no mandatory secrets.** The app runs with zero configuration and serves live Binance,
Coinbase and Kraken public market data.

## 3. Example `.env.local`

```env
NODE_ENV=development
APP_URL=http://localhost:3000
DATA_MODE=live

BINANCE_ENABLED=true
BINANCE_FUTURES_ENABLED=true
COINBASE_ENABLED=true
KRAKEN_ENABLED=true

# Forex / commodities (optional)
OANDA_ENABLED=false
OANDA_ENV=practice
OANDA_API_KEY=
OANDA_ACCOUNT_ID=

TWELVEDATA_ENABLED=false
TWELVEDATA_API_KEY=
```

## 4. Validation

Startup does not crash on missing optional providers by design. Instead:

```powershell
curl "http://localhost:3000/api/v1/market/status"
```

- `providers[].configured` — whether the adapter has everything it needs.
- `providers[].missing` — exact env var names to add.
- `dataMode` — server mode actually in use.

The **Status** page in the app renders the same information and can probe an instrument per provider.

## 5. Troubleshooting authentication failures

| Symptom | Cause | Fix |
|---|---|---|
| `status: "not_configured"`, note lists `OANDA_*` | flag off or key/account missing | set `OANDA_ENABLED=true`, add both values, restart |
| OANDA returns `401/403` | token revoked, wrong environment (practice token against live host) | regenerate token at my.oanda.com; match `OANDA_ENV` |
| Twelve Data returns `status: "error"` with a message | invalid key or plan limitation | confirm the key on the dashboard; check plan quotas |
| Everything shows NOT CONFIGURED after editing `.env.local` | dev server not restarted | stop and start `npm run dev` |
| `provider: "demo"` while `DATA_MODE=live` | you toggled DEMO in the top bar (client setting persists) | switch back to LIVE |
| Values appear stale | provider throttling / market closed | Status page → Test button; check `note` |

## 6. Where settings live

- **Server/provider config**: `.env.local` only.
- **User settings** (theme, layout, watchlists, drawings, alerts, paper account, journal): browser
  `localStorage` under `marketpulse-v1`. Clearing site data resets them — export is not implemented, so take
  screenshots of anything you need to keep.
- **No secrets** are ever written to the browser store.