# Mr. Crumbs — Workstation (CachyOS) Production Setup Guide

Mr. Crumbs runs natively on **`workstation`** (CachyOS Linux, Tailscale node `workstation-1` at `100.64.0.10`) using Docker Compose, host **`tailscale serve`** for private HTTPS/WSS ingress (no sidecar container or `TS_AUTHKEY` needed), and a **`systemd`** unit for auto-start on boot.

To monitor your Unraid server (**Homeserver**, `100.64.0.20`), `mcp-homeserver` connects over Tailscale to a standalone scoped `tecnativa/docker-socket-proxy` deployed on Homeserver.

---

## 1. Enable Docker & Verify Tailscale on `workstation`

```bash
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"   # log out/in once if not already in the docker group
docker info >/dev/null && echo "Docker OK"
tailscale status
```

---

## 2. Configure `.env` and Personal Profile

```bash
cd /path/to/mr-crumbs
cp .env.example .env
chmod 600 .env
```

Edit `.env` and fill in:
- `TS_ALLOWED_USERS` — your Tailscale login email (e.g. `you@example.com`)
- `GEMINI_API_KEY` — Gemini API key
- `HERMES_API_KEY` — generate with `openssl rand -hex 32`
- `APPROVAL_GATE_SECRET` — generate with `openssl rand -hex 32`
- `HOMESERVER_DOCKER_PROXY_URL` — defaults to `http://100.64.0.20:2375`
- Google Workspace OAuth vars (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`) when ready

Optionally personalize Hermes's principal profile (gitignored):
```bash
cp hermes/USER.md.example hermes/USER.md
```

Run the preflight check:
```bash
./deploy/workstation/preflight.sh
```

---

## 3. Build and Start the Stack

```bash
cd /path/to/mr-crumbs
docker compose build
docker compose up -d
docker compose ps
```

All services bind strictly to `127.0.0.1` loopback (`crumbs-web` on `127.0.0.1:3000`, `hermes-live-voice` on `127.0.0.1:8710`) with zero LAN/public ports and zero `/var/run/docker.sock` mounts.

---

## 4. Configure Host `tailscale serve` on `workstation-1`

Expose Mr. Crumbs privately to your Tailnet over MagicDNS HTTPS/WSS:

```bash
./deploy/workstation/tailscale-serve.sh
```

This configures:
- `/` -> `http://127.0.0.1:3000` (`crumbs-web`)
- `/voice` -> `http://127.0.0.1:8710` (`hermes-live-voice`)

Check or reset routes anytime:
```bash
./deploy/workstation/tailscale-serve.sh --status
./deploy/workstation/tailscale-serve.sh --reset
```

Access Mr. Crumbs from any device on your Tailnet at `https://workstation-1.<your-tailnet>.ts.net`.

---

## 5. Install `systemd` Auto-Start on Boot

```bash
sudo cp deploy/workstation/mr-crumbs.service /etc/systemd/system/mr-crumbs.service
sudo systemctl daemon-reload
sudo systemctl enable --now mr-crumbs.service
systemctl status mr-crumbs.service
```

> **Safety note:** `mr-crumbs.service` uses `docker compose down` on stop — **never** `down -v`. Persistent named volumes (`mr-crumbs-hermes-data`, `mr-crumbs-approval-data`, `mr-crumbs-google-mcp-data`) survive reboots and upgrades.

---

## 6. Deploy Remote `docker-socket-proxy` on Homeserver (Unraid)

Copy [`deploy/homeserver/docker-socket-proxy.compose.yml`](../homeserver/docker-socket-proxy.compose.yml) to Homeserver (e.g. `/mnt/user/appdata/mr-crumbs-proxy/docker-compose.yml`) and start it via Unraid Compose Manager or SSH:

```bash
docker compose -f docker-socket-proxy.compose.yml up -d
```

This binds `tecnativa/docker-socket-proxy` **strictly to Homeserver's Tailscale IP** (`100.64.0.20:2375`) with `/var/run/docker.sock:ro` and minimal API permissions (`CONTAINERS`, `INFO`, `VERSION`, `PING`, `POST`; all dangerous APIs disabled).

Verify from `workstation`:
```bash
curl -fsS http://100.64.0.20:2375/_ping
# Expected: OK
```

---

## 7. Backups

Preview or run a non-destructive backup to `$HOME/backups/mr-crumbs`:

```bash
./deploy/workstation/backup.sh --dry-run
./deploy/workstation/backup.sh
```
