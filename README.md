# Mr. Crumbs — Personal Jarvis-Style AI Butler

<p align="center">
  <img src="apps/web/public/images/mr-crumbs-avatar.jpg" alt="Mr. Crumbs — Neo-Noir Ink & Brass Portrait" width="220" style="border-radius: 50%;" />
</p>

**Mr. Crumbs** is a self-hosted, private-by-default AI butler pairing **Hermes Agent** (`NousResearch/hermes-agent`), **Gemini 3.8 Live** full-duplex voice, a **fail-closed Human-in-the-Loop Approval Gate**, scoped **MCP servers**, a **Next.js dark-mode PWA**, and a **frameless transparent Electron desktop widget**—reachable exclusively over **Tailscale**.

---

## Highlights

- **Private-Only Ingress (Zero Public Ports):** Runs behind host `tailscale serve` (automatic MagicDNS HTTPS/WSS + `Tailscale-User-Login` identity verification). Containers bind strictly to `127.0.0.1` loopback.
- **Full-Duplex Live Voice (`gemini-3.8-live`):** Bidirectional 16 kHz / 24 kHz PCM16 audio over `/ws/voice` with British RP (`en-GB`, `Orus`) voice lock, instant barge-in interruption, live transcripts, tool/approval handoff, and automatic 240s silence timeout.
- **Fail-Closed Human-in-the-Loop Approval Gate (`services/approval-gate`):** *"Read freely, ask before acting externally."* Read-only tools auto-run and log to an immutable SQLite audit trail; mutating or unknown tools block in SQLite with TTL expiry until explicitly approved, edited, or rejected from the UI.
- **Scoped Remote Homelab Ops (`services/mcp-homeserver`):** Monitors and maintains a remote Unraid/Docker server over Tailscale via a standalone `tecnativa/docker-socket-proxy` (zero raw Docker socket mounts, bounded logs, protected container guardrails, `v=0` volume-preserving removals).
- **Local CLI Delegation over `0600` Unix Socket (`services/mcp-agy-ultra`):** Optional host bridge behind `approval-gate` for delegating heavy coding/debugging to a local CLI agent over a private Unix domain socket (zero LAN exposure, sandboxed `cwd`).
- **Animated 5-State Command Deck & Transparent Desktop Widget (`apps/web`, `apps/desktop`):**
  - 5 GPU-composited (`transform`/`opacity`) avatar states (`idle`, `thinking`, `listening`, `speaking`, `awaiting_approval`) with `prefers-reduced-motion` support.
  - Morning Briefing, SSE Chat with `hermes.tool.progress` pills, Approval Queue, Cron Routines, Memory Inspector, Homelab Health, full-screen `/voice`, and a frameless per-pixel transparent `/widget` Electron desktop companion.

---

## Architecture

```mermaid
flowchart LR
  User["Browser / Mobile PWA / Desktop Widget"] -->|Tailnet HTTPS & WSS| TS["Host Tailscale Serve\n(MagicDNS + Tailscale-User-Login)"]
  TS -->|"/"| Web["crumbs-web\nNext.js PWA (127.0.0.1:3000)"]
  TS -->|"/ws/voice"| Voice["hermes-live-voice\nGemini 3.8 Live (127.0.0.1:8710)"]
  Web --> Hermes["hermes-agent\nOpenAI SSE + Memory + Cron"]
  Voice --> Hermes
  Hermes --> Gate["approval-gate\nFail-Closed Policy + SQLite Audit"]
  Voice --> Gate
  Web --> Gate
  Gate --> Coop["mcp-homeserver"]
  Gate --> GWS["mcp-google-workspace"]
  Gate -->|0600 Unix Socket| Ultra["mcp-agy-ultra\nHost CLI Bridge"]
  Coop -->|Tailscale| Proxy["Remote docker-socket-proxy\n(Tailscale IP only, :ro socket)"]
```

---

## Security Invariants

1. **Zero secrets in Git** — `.env`, `hermes/USER.md`, `hermes/MEMORY.md`, OAuth tokens, and SQLite databases are gitignored.
2. **Loopback-only host bindings** — Production `docker-compose.yml` never publishes `0.0.0.0` or LAN/WAN ports.
3. **No raw Docker socket** — App containers never mount `/var/run/docker.sock`; only the remote scoped proxy mounts it `:ro` with `EXEC`, `IMAGES`, `VOLUMES`, `NETWORKS`, `SWARM`, and `SECRETS` disabled.
4. **Fail-closed approvals** — Unknown or unmapped MCP tools default to `require_approval`, never `allow`.
5. **Prompt-injection hygiene** — External emails, calendar invites, Drive docs, and container logs are treated strictly as untrusted data.

---

## Quick Local Preview (Mock Mode — No API Keys Required)

Explore the Command Deck, 5-state animated `CrumbsAvatar`, Approval Card flow, and `/widget` standalone:

```bash
cd apps/web
npm install
NEXT_PUBLIC_MOCK_MODE=true npm run dev
```

Open `http://localhost:3000`, `http://localhost:3000/voice`, or `http://localhost:3000/widget`.

---

## Production Deployment

1. Copy the templates and fill in your keys/identity:
   ```bash
   cp .env.example .env
   cp hermes/USER.md.example hermes/USER.md
   ```
2. Run preflight, build, and start:
   ```bash
   ./deploy/workstation/preflight.sh
   docker compose build
   docker compose up -d
   ./deploy/workstation/tailscale-serve.sh
   ```
3. See [`deploy/workstation/SETUP.md`](deploy/workstation/SETUP.md) for `systemd` auto-start, [`deploy/homeserver/docker-socket-proxy.compose.yml`](deploy/homeserver/docker-socket-proxy.compose.yml) for remote Docker monitoring, and [`services/mcp-google-workspace/OAUTH_SETUP.md`](services/mcp-google-workspace/OAUTH_SETUP.md) for optional Gmail/Calendar/Drive setup.

---

## Repository Structure

| Path | Description |
| :--- | :--- |
| `packages/contracts/` | Shared TypeScript types & JSON Schemas (chat/SSE, approvals, voice WS, homelab health) |
| `services/approval-gate/` | Fail-closed MCP policy proxy, SQLite store, TTL expiry, and immutable audit log |
| `services/hermes-live-voice/` | Full-duplex WebSocket `/ws/voice` ↔ Gemini 3.8 Live bridge with barge-in & idle timeout |
| `services/mcp-homeserver/` | Scoped remote Docker proxy MCP server (health, bounded logs, inspect, gated lifecycle ops) |
| `services/mcp-google-workspace/` | Gmail, Calendar, and Drive MCP server behind `approval-gate` |
| `services/mcp-agy-ultra/` | Optional host CLI delegation bridge over a `0600` Unix domain socket |
| `apps/web/` | Next.js 15 + Tailwind dark-mode PWA, animated `CrumbsAvatar`, `/voice`, and `/widget` |
| `apps/desktop/` | Frameless transparent Electron desktop widget shell & Bash CLI |
| `hermes/` | Persona (`SOUL.md`), `USER.md.example`, `config.yaml`, and briefing cron prompts |
| `deploy/` | Host deployment scripts, `systemd` units, `tailscale-serve.sh`, preflight & non-destructive backups |
