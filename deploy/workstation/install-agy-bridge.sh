#!/usr/bin/env bash
# =============================================================================
# Install & enable the Mr. Crumbs Antigravity Ultra Host Bridge (systemd --user)
#
# - Builds `services/mcp-agy-ultra`
# - Detects the `mr-crumbs` Docker bridge gateway IP (`mr-crumbs_crumbs-edge`,
#   falling back to `bridge` / `docker0`) so the host bridge binds ONLY to
#   `127.0.0.1,<gateway_ip>` (never `0.0.0.0`)
# - Writes `~/.config/mr-crumbs/agy-bridge.env` (0600)
# - Installs and enables `~/.config/systemd/user/mr-crumbs-agy-bridge.service`
# =============================================================================
set -euo pipefail

REPO_ROOT="/path/to/mr-crumbs"
BRIDGE_DIR="${REPO_ROOT}/services/mcp-agy-ultra"
UNIT_SRC="${REPO_ROOT}/deploy/workstation/mr-crumbs-agy-bridge.service"
USER_SYSTEMD_DIR="${HOME}/.config/systemd/user"
CONFIG_DIR="${HOME}/.config/mr-crumbs"
ENV_OVERRIDE_FILE="${CONFIG_DIR}/agy-bridge.env"
BRIDGE_PORT="${AGY_BRIDGE_PORT:-8740}"

if [[ ! -d "${BRIDGE_DIR}" ]]; then
  echo "ERROR: Bridge directory not found at ${BRIDGE_DIR}" >&2
  exit 1
fi

if [[ ! -f "${UNIT_SRC}" ]]; then
  echo "ERROR: Service unit not found at ${UNIT_SRC}" >&2
  exit 1
fi

echo "[1/4] Building mcp-agy-ultra..."
(
  cd "${BRIDGE_DIR}"
  if [[ ! -d node_modules ]]; then
    npm install --no-audit --no-fund
  fi
  npm run build
)

echo "[2/4] Detecting Docker bridge gateway IP for mr-crumbs..."
GATEWAY_IP=""
if command -v docker >/dev/null 2>&1; then
  for net in mr-crumbs_crumbs-edge bridge; do
    ip="$(docker network inspect "${net}" --format '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null || true)"
    if [[ -n "${ip}" ]]; then
      GATEWAY_IP="${ip}"
      echo "  Found Docker gateway IP ${GATEWAY_IP} on network '${net}'."
      break
    fi
  done
fi

if [[ -z "${GATEWAY_IP}" ]] && command -v ip >/dev/null 2>&1; then
  ip_addr="$(ip -4 -o addr show dev docker0 2>/dev/null | awk '{print $4}' | cut -d/ -f1 || true)"
  if [[ -n "${ip_addr}" ]]; then
    GATEWAY_IP="${ip_addr}"
    echo "  Found fallback docker0 gateway IP ${GATEWAY_IP}."
  fi
fi

if [[ -n "${GATEWAY_IP}" ]]; then
  BIND_HOSTS="127.0.0.1,${GATEWAY_IP}"
else
  BIND_HOSTS="127.0.0.1"
  echo "  WARNING: Could not detect Docker bridge gateway IP; binding to 127.0.0.1 only."
  echo "           Re-run this script after 'docker compose up -d' creates mr-crumbs_crumbs-edge."
fi

echo "[3/4] Writing ${ENV_OVERRIDE_FILE} (AGY_BRIDGE_BIND_HOSTS=${BIND_HOSTS})..."
mkdir -p "${CONFIG_DIR}" "${USER_SYSTEMD_DIR}"
chmod 700 "${CONFIG_DIR}"
cat > "${ENV_OVERRIDE_FILE}" <<EOF
# Managed by deploy/workstation/install-agy-bridge.sh
AGY_BRIDGE_PORT=${BRIDGE_PORT}
AGY_BRIDGE_BIND_HOSTS=${BIND_HOSTS}
AGY_BRIDGE_SOCKET_PATH=${CONFIG_DIR}/agy-bridge.sock
EOF
chmod 600 "${ENV_OVERRIDE_FILE}"

echo "[4/4] Installing and starting systemd --user service..."
install -m 644 "${UNIT_SRC}" "${USER_SYSTEMD_DIR}/mr-crumbs-agy-bridge.service"
systemctl --user daemon-reload
systemctl --user enable --now mr-crumbs-agy-bridge.service
systemctl --user restart mr-crumbs-agy-bridge.service

sleep 1
if command -v curl >/dev/null 2>&1; then
  echo "Health check (http://127.0.0.1:${BRIDGE_PORT}/health):"
  curl -fsS "http://127.0.0.1:${BRIDGE_PORT}/health"
  echo ""
fi

echo "Done. Check status with: systemctl --user status mr-crumbs-agy-bridge.service"
