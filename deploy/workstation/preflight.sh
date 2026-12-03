#!/usr/bin/env bash
# =============================================================================
# Mr. Crumbs — Workstation Production Preflight Check
#
# Verifies host prerequisites (docker, tailscale), `.env` keys (redacted),
# security invariants (loopback-only 127.0.0.1 ports, zero docker.sock mounts),
# Docker Compose validity, and remote Homeserver proxy reachability.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${REPO_ROOT}/docker-compose.yml"
ENV_FILE="${REPO_ROOT}/.env"

PASS_COUNT=0
FAIL_COUNT=0
WARN_COUNT=0

pass() { printf '[PASS] %s\n' "$1"; PASS_COUNT=$((PASS_COUNT + 1)); }
fail() { printf '[FAIL] %s\n' "$1" >&2; FAIL_COUNT=$((FAIL_COUNT + 1)); }
warn() { printf '[WARN] %s\n' "$1"; WARN_COUNT=$((WARN_COUNT + 1)); }

read_env_value() {
  local key="$1"
  local line val
  line="$(grep -E "^[[:space:]]*${key}=" "${ENV_FILE}" | tail -n 1 || true)"
  val="${line#*=}"
  printf '%s' "${val}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

echo "=== Mr. Crumbs Workstation Preflight Check (${REPO_ROOT}) ==="

# 1. Required config files
REQUIRED_FILES=(
  "docker-compose.yml"
  "hermes/SOUL.md"
  "services/approval-gate/policy.yaml"
  "deploy/workstation/tailscale-serve.sh"
  "deploy/workstation/mr-crumbs.service"
)

for rel in "${REQUIRED_FILES[@]}"; do
  if [[ -f "${REPO_ROOT}/${rel}" ]]; then
    pass "Required file present: ${rel}"
  else
    fail "Missing required file: ${rel}"
  fi
done

# 2. .env presence & required non-placeholder keys (NEVER echo values; no TS_AUTHKEY needed)
HOMESERVER_PROXY_URL="${HOMESERVER_DOCKER_PROXY_URL:-http://100.64.0.20:2375}"

if [[ ! -f "${ENV_FILE}" ]]; then
  fail "Missing .env file (copy .env.example to .env and populate secrets)"
else
  pass ".env file present"

  REQUIRED_KEYS=(
    "GEMINI_API_KEY"
    "APPROVAL_GATE_SECRET"
    "HERMES_API_KEY"
    "TS_ALLOWED_USERS"
  )

  for key in "${REQUIRED_KEYS[@]}"; do
    val="$(read_env_value "${key}")"
    if [[ -z "${val}" ]]; then
      fail "Required key ${key} is missing or empty in .env"
    elif [[ "${val}" == *REPLACE* || "${val}" == *CHANGEME* || "${val}" == "matt@example.com" ]]; then
      fail "Required key ${key} still contains a placeholder value in .env"
    else
      pass "Required key ${key} is set (value redacted)"
    fi
  done

  env_proxy="$(read_env_value "HOMESERVER_DOCKER_PROXY_URL")"
  if [[ -n "${env_proxy}" ]]; then
    HOMESERVER_PROXY_URL="${env_proxy}"
  fi
fi

# 3. Security invariant: EVERY port mapping in docker-compose.yml must be strictly 127.0.0.1 loopback-bound
if [[ -f "${COMPOSE_FILE}" ]]; then
  IN_PORTS=false
  PORTS_INDENT=0
  PORT_COUNT=0
  BAD_PORTS=0

  while IFS= read -r raw_line; do
    # Strip trailing CR and skip blank/comment lines
    line="${raw_line%$'\r'}"
    trimmed="${line#"${line%%[![:space:]]*}"}"
    [[ -z "${trimmed}" || "${trimmed}" == \#* ]] && continue

    indent=$(( ${#line} - ${#trimmed} ))

    if [[ "${IN_PORTS}" == true ]]; then
      if [[ "${indent}" -le "${PORTS_INDENT}" ]]; then
        IN_PORTS=false
      elif [[ "${trimmed}" == -* ]]; then
        entry="${trimmed#-}"
        entry="$(printf '%s' "${entry}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
        PORT_COUNT=$((PORT_COUNT + 1))
        if [[ "${entry}" != 127.0.0.1:* ]]; then
          fail "Security violation: non-loopback port mapping in docker-compose.yml: '${entry}' (must start with 127.0.0.1:)"
          BAD_PORTS=$((BAD_PORTS + 1))
        fi
      fi
    fi

    if [[ "${trimmed}" == "ports:" ]]; then
      IN_PORTS=true
      PORTS_INDENT="${indent}"
    fi
  done < "${COMPOSE_FILE}"

  if [[ "${BAD_PORTS}" -eq 0 ]]; then
    pass "Security invariant: all ${PORT_COUNT} port mapping(s) in docker-compose.yml are strictly 127.0.0.1 loopback-bound"
  fi

  # 4. Security invariant: ZERO /var/run/docker.sock mounts in docker-compose.yml (ignore comments)
  SOCK_MOUNTS="$(grep -Ev '^[[:space:]]*#' "${COMPOSE_FILE}" | grep -c '/var/run/docker.sock' || true)"
  if [[ "${SOCK_MOUNTS}" -eq 0 ]]; then
    pass "Security invariant: zero /var/run/docker.sock mounts in docker-compose.yml"
  else
    fail "Security violation: found ${SOCK_MOUNTS} reference(s) to /var/run/docker.sock in docker-compose.yml (forbidden on workstation)"
  fi
fi

# 5. Host Tailscale binary & daemon readiness
if command -v tailscale >/dev/null 2>&1; then
  if tailscale status --json >/dev/null 2>&1; then
    pass "Host tailscale CLI & tailscaled daemon are reachable"
  else
    fail "tailscale CLI found, but tailscaled is not running or not logged in"
  fi
else
  fail "tailscale CLI is not installed or not in PATH"
fi

# 6. Docker binary, daemon reachability & compose config validation
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then
    pass "Docker daemon is reachable"
  else
    fail "Docker CLI found, but Docker daemon is not reachable (run: sudo systemctl enable --now docker)"
  fi

  if (cd "${REPO_ROOT}" && docker compose -f docker-compose.yml config -q 2>/dev/null); then
    pass "docker compose config is valid"
  else
    fail "docker compose config validation failed (run 'docker compose config' to inspect)"
  fi
else
  fail "Docker CLI is not installed or not in PATH"
fi

# 7. Non-fatal reachability check to remote Homeserver docker-socket-proxy over Tailscale
PING_URL="${HOMESERVER_PROXY_URL%/}/_ping"
if command -v curl >/dev/null 2>&1; then
  if curl -fsS --max-time 3 "${PING_URL}" 2>/dev/null | grep -q "OK"; then
    pass "Remote Homeserver docker-socket-proxy is reachable (${HOMESERVER_PROXY_URL})"
  else
    warn "Remote Homeserver docker-socket-proxy not yet reachable at ${HOMESERVER_PROXY_URL} (deploy deploy/homeserver/docker-socket-proxy.compose.yml on Homeserver)"
  fi
elif command -v wget >/dev/null 2>&1; then
  if wget -qO- --timeout=3 "${PING_URL}" 2>/dev/null | grep -q "OK"; then
    pass "Remote Homeserver docker-socket-proxy is reachable (${HOMESERVER_PROXY_URL})"
  else
    warn "Remote Homeserver docker-socket-proxy not yet reachable at ${HOMESERVER_PROXY_URL} (deploy deploy/homeserver/docker-socket-proxy.compose.yml on Homeserver)"
  fi
else
  warn "Neither curl nor wget found; skipping reachability check for ${HOMESERVER_PROXY_URL}"
fi

echo "=== Preflight Summary: ${PASS_COUNT} passed, ${WARN_COUNT} warnings, ${FAIL_COUNT} failed ==="
if [[ "${FAIL_COUNT}" -gt 0 ]]; then
  exit 1
fi
