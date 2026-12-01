# Deployment

MarketPulse is a single Node process. A 1 vCPU / 1 GB VPS is sufficient; there is no database or queue to
operate. The only persistent state is `.env.local` plus (optionally) Caddy's certificate volume.

> This build has **no database**, so the usual "run migrations / back up Postgres" steps do not apply.
> User data (drawings, watchlists, alerts, paper account) lives in each browser's localStorage.

---

## 1. VPS requirements

| Item | Minimum | Recommended |
|---|---|---|
| CPU / RAM | 1 vCPU / 1 GB | 2 vCPU / 2 GB |
| Disk | 5 GB | 20 GB |
| OS | Ubuntu 22.04/24.04, Debian 12 | same |
| Software | Docker + Compose plugin, or Node 22 + npm | Docker |
| Ports | 22, 80, 443 | same |

```bash
# Ubuntu
sudo apt update && sudo apt install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker   # re-login afterwards
```

## 2. Domain and DNS

1. Buy/own a domain.
2. Create an **A** record → `marketpulse.example.com` → your VPS IPv4.
3. Optionally an **AAAA** record for IPv6.
4. Wait for propagation: `dig +short marketpulse.example.com`.

## 3. Upload the project

```bash
sudo mkdir -p /srv/marketpulse && sudo chown $USER:$USER /srv/marketpulse
cd /srv/marketpulse
git clone <your-repo-url> .
cp .env.example .env.local
nano .env.local
```

Set `NODE_ENV=production`, `APP_URL=https://marketpulse.example.com`, and any provider credentials.
Keep `DATA_MODE=live` for real data.

## 4. Run with Docker Compose

```bash
# app only, on 127.0.0.1:3000 (safe behind a proxy)
docker compose up -d --build

# app + automatic HTTPS reverse proxy
sed -i 's/marketpulse.example.com/YOUR_DOMAIN/' Caddyfile
docker compose --profile proxy up -d --build
```

Check:

```bash
docker compose ps
docker compose logs -f web
curl -fsS http://127.0.0.1:3000/api/v1/market/status | head -c 300
```

Open `https://YOUR_DOMAIN` — the install icon should appear in Chrome/Edge.

## 5. Without Docker (systemd)

```bash
sudo apt install -y nodejs npm        # Node 22+
cd /srv/marketpulse
npm ci --omit=dev=false
npm run build
sudo tee /etc/systemd/system/marketpulse.service >/dev/null <<'EOF'
[Unit]
Description=MarketPulse
After=network.target

[Service]
Type=simple
WorkingDirectory=/srv/marketpulse
EnvironmentFile=/srv/marketpulse/.env.local
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5
User=www-data

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload && sudo systemctl enable --now marketpulse
sudo systemctl status marketpulse
```

Put Nginx or Caddy in front for TLS. Example Nginx snippet:

```nginx
server {
  listen 443 ssl http2;
  server_name marketpulse.example.com;
  ssl_certificate     /etc/letsencrypt/live/marketpulse.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/marketpulse.example.com/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

## 6. Updates

```bash
cd /srv/marketpulse
git pull
docker compose up -d --build       # Docker path
# or: npm ci && npm run build && sudo systemctl restart marketpulse
```

The service worker is versioned (`mp-v3`). After a deploy, open clients show "A new version is available".

## 7. Backups

- **`.env.local`** — the only server-side secret store. Back it up encrypted.
- **Caddy volume** — certificates; reissuable automatically, optional backup.
- **User data** — browser localStorage. There is no server copy to back up. If you later add a database,
  adopt `pg_dump` on a cron and test restores.

```bash
# simple encrypted env backup
tar czf - .env.local Caddyfile docker-compose.yml | age -p > marketpulse-config-$(date +%F).tar.age
```

## 8. Monitoring feed health

- `GET /api/v1/market/status` — provider configuration and capability matrix (works as a health endpoint;
  the Docker healthcheck uses it).
- `/status` page — per-provider probes with timestamps and sample counts.
- `docker compose logs -f web` — server errors, provider failures.
- Browser DevTools → Network → WS to inspect Binance stream reconnects.

There is no Prometheus/Grafana integration, no persisted feed-health history, and no alerting on feed loss.
For a production deployment, put an external uptime monitor on `/api/v1/market/status`.

## 9. Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp
sudo ufw enable
```

Port 3000 is bound to `127.0.0.1` in `docker-compose.yml` on purpose.

## 10. Scaling notes

The chart, indicators, backtests and alerts are browser-side, so the server mostly proxies provider REST calls.
Vertical scaling is enough. If you grow to multiple instances:

- the in-process TTL cache is per instance (fine, only affects upstream request volume);
- provider rate limits are shared across instances — add a shared cache (Redis) before adding replicas;
- do **not** put this behind a serverless platform: the PWA expects long-lived HTTP responses and
  server-side provider calls with timeouts.