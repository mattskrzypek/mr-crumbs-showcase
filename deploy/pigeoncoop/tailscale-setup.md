# Mr. Crumbs — Tailscale Serve Setup (PigeonCoop Unraid)

Mr. Crumbs exposes **zero public host ports** in production. All web UI (`/` -> `crumbs-web:3000`) and Live Voice WebSocket (`/voice` -> `hermes-live-voice:8710`) traffic enters exclusively through the `tailscale` sidecar over Tailscale MagicDNS HTTPS/WSS.

---

## 1. Enable MagicDNS & HTTPS Certificates

In the [Tailscale Admin Console](https://login.tailscale.com/admin/dns):
1. Navigate to **DNS**.
2. Enable **MagicDNS**.
3. Under **HTTPS Certificates**, click **Enable HTTPS**.
   - This allows the `tailscale` container to automatically provision and renew a TLS certificate for `mr-crumbs.<your-tailnet>.ts.net` using `${TS_CERT_DOMAIN}` in `deploy/pigeoncoop/tailscale-serve.json`.

---

## 2. Create a Tagged, Reusable `TS_AUTHKEY`

1. In Tailscale Admin Console -> **Access Controls (ACL)**, ensure a tag exists (e.g. `"tag:mr-crumbs"` owned by your user/group).
2. Navigate to **Settings -> Keys -> Auth keys** and click **Generate auth key**.
   - **Reusable**: Enabled (recommended for container restarts/rebuilds).
   - **Ephemeral**: Disabled (so the node identity and certs persist in `mr-crumbs-tailscale-state`).
   - **Pre-approved**: Enabled.
   - **Tags**: `tag:mr-crumbs`.
3. Copy the generated `tskey-auth-...` key into your local `.env` file as `TS_AUTHKEY` (never commit `.env`).

---

## 3. Configure `TS_ALLOWED_USERS`

Set `TS_ALLOWED_USERS` in `.env` to your Tailscale login email (comma-separated if allowing more than one user):

```env
TS_HOSTNAME=mr-crumbs
TS_ALLOWED_USERS=matt@example.com
```

Tailscale Serve automatically injects the authenticated `Tailscale-User-Login` header on every proxied HTTP/WSS request, and `crumbs-web` validates it against `TS_ALLOWED_USERS`.

---

## 4. Verify Ingress & Zero Public Ports

1. Run preflight checks before starting:
   ```bash
   ./deploy/pigeoncoop/preflight.sh
   ```
2. Start the stack:
   ```bash
   docker compose up -d
   ```
3. Confirm Tailscale Serve is active and Funnel is disabled:
   ```bash
   docker exec mr-crumbs-tailscale tailscale serve status
   ```
   Expected routes:
   - `https://mr-crumbs.<tailnet>.ts.net/` -> `http://crumbs-web:3000`
   - `https://mr-crumbs.<tailnet>.ts.net/voice` -> `http://hermes-live-voice:8710`
4. Confirm `Tailscale-User-Login` identity propagation by opening `https://mr-crumbs.<tailnet>.ts.net` from a device on your Tailnet.
5. Confirm **zero** host ports are published:
   ```bash
   docker compose ps --format "table {{.Name}}\t{{.Status}}\t{{.Ports}}"
   ```
   The `PORTS` column must be empty for all 8 containers.
