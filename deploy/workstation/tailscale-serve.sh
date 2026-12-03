#!/usr/bin/env bash
# =============================================================================
# Mr. Crumbs — Host Tailscale Serve Configuration (Workstation / workstation-1)
#
# Proxies Tailnet-only HTTPS/WSS requests on `workstation-1` to Mr. Crumbs
# loopback-bound services:
#   /       -> http://127.0.0.1:${WEB_PORT:-3000}   (crumbs-web PWA)
#   /voice  -> http://127.0.0.1:${VOICE_PORT:-8710} (hermes-live-voice WS)
#
# Tailscale automatically terminates TLS via MagicDNS and injects the
# `Tailscale-User-Login` identity header. No sidecar container or TS_AUTHKEY
# is required.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${REPO_ROOT}/.env"

# Load WEB_PORT / VOICE_PORT from .env if present (without overriding explicit env)
read_env_var() {
  local key="$1"
  local default_val="$2"
  if [[ -f "${ENV_FILE}" ]]; then
    local line val
    line="$(grep -E "^[[:space:]]*${key}=" "${ENV_FILE}" | tail -n 1 || true)"
    if [[ -n "${line}" ]]; then
      val="${line#*=}"
      val="$(printf '%s' "${val}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
      if [[ -n "${val}" ]]; then
        printf '%s' "${val}"
        return
      fi
    fi
  fi
  printf '%s' "${default_val}"
}

WEB_PORT="${WEB_PORT:-$(read_env_var WEB_PORT 3000)}"
VOICE_PORT="${VOICE_PORT:-$(read_env_var VOICE_PORT 8710)}"

ACTION="apply"
for arg in "$@"; do
  case "${arg}" in
    --status)
      ACTION="status"
      ;;
    --reset)
      ACTION="reset"
      ;;
    --help|-h)
      echo "Usage: $0 [--status | --reset]"
      echo ""
      echo "Default (no flags): configure background Tailscale Serve routes on this host:"
      echo "  /      -> http://127.0.0.1:${WEB_PORT}"
      echo "  /voice -> http://127.0.0.1:${VOICE_PORT}"
      echo ""
      echo "Options:"
      echo "  --status   Show current 'tailscale serve status'"
      echo "  --reset    Reset all Tailscale Serve routes on this host"
      exit 0
      ;;
    *)
      echo "Unknown argument: ${arg}" >&2
      exit 1
      ;;
  esac
done

if ! command -v tailscale >/dev/null 2>&1; then
  echo "[ERROR] tailscale CLI not found in PATH" >&2
  exit 1
fi

case "${ACTION}" in
  status)
    tailscale serve status
    ;;
  reset)
    echo "Resetting host Tailscale Serve configuration..."
    tailscale serve reset
    echo "[OK] Tailscale Serve configuration reset."
    ;;
  apply)
    echo "Configuring host Tailscale Serve on $(hostname)..."
    echo "  /         -> http://127.0.0.1:${WEB_PORT}"
    echo "  /ws/voice -> http://127.0.0.1:${VOICE_PORT}"
    tailscale serve --bg --set-path / "http://127.0.0.1:${WEB_PORT}"
    tailscale serve --bg --set-path /ws/voice "http://127.0.0.1:${VOICE_PORT}"
    echo ""
    echo "[OK] Tailscale Serve routes active:"
    tailscale serve status
    ;;
esac
