#!/usr/bin/env bash
# =============================================================================
# Mr. Crumbs — PigeonCoop Production Preflight Check
#
# Verifies environment, security invariants, config files, and Docker readiness
# without ever printing secret values.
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

echo "=== Mr. Crumbs Preflight Check (${REPO_ROOT}) ==="

# 1. Required config files
REQUIRED_FILES=(
  "docker-compose.yml"
  "hermes/SOUL.md"
  "deploy/pigeoncoop/tailscale-serve.json"
  "services/approval-gate/policy.yaml"
)

for rel in "${REQUIRED_FILES[@]}"; do
  if [[ -f "${REPO_ROOT}/${rel}" ]]; then
    pass "Required file present: ${rel}"
  else
    fail "Missing required file: ${rel}"
  fi
done

# 2. .env presence & required non-placeholder keys (NEVER echo values)
if [[ ! -f "${ENV_FILE}" ]]; then
  fail "Missing .env file (copy .env.example to .env and populate secrets)"
else
  pass ".env file present"

  REQUIRED_KEYS=(
    "TS_AUTHKEY"
    "TS_ALLOWED_USERS"
    "GEMINI_API_KEY"
    "HERMES_API_KEY"
    "APPROVAL_GATE_SECRET"
  )

  for key in "${REQUIRED_KEYS[@]}"; do
    # Extract value safely without printing it
    line="$(grep -E "^[[:space:]]*${key}=" "${ENV_FILE}" | tail -n 1 || true)"
    val="${line#*=}"
    # Strip surrounding quotes and whitespace
    val="$(printf '%s' "${val}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"

    if [[ -z "${val}" ]]; then
      fail "Required key ${key} is missing or empty in .env"
    elif [[ "${val}" == *REPLACE* || "${val}" == *CHANGEME* || "${val}" == "matt@example.com" ]]; then
      fail "Required key ${key} still contains a placeholder value in .env"
    else
      pass "Required key ${key} is set (value redacted)"
    fi
  done
fi

# 3. Security invariant: zero public host ports in docker-compose.yml
if [[ -f "${COMPOSE_FILE}" ]]; then
  if grep -Eq '^[[:space:]]+ports:[[:space:]]*$' "${COMPOSE_FILE}"; then
    fail "Security violation: docker-compose.yml defines host 'ports:' (production must be Tailscale-only)"
  else
    pass "Security invariant: zero host ports in docker-compose.yml"
  fi

  # 4. Security invariant: only docker-socket-proxy mounts /var/run/docker.sock
  SOCK_MOUNTS="$(grep -c '/var/run/docker.sock' "${COMPOSE_FILE}" || true)"
  if [[ "${SOCK_MOUNTS}" -eq 1 ]]; then
    # Verify it is mounted read-only
    if grep -q '/var/run/docker.sock:/var/run/docker.sock:ro' "${COMPOSE_FILE}"; then
      pass "Security invariant: single read-only /var/run/docker.sock mount (docker-socket-proxy)"
    else
      fail "Security violation: /var/run/docker.sock mount is not read-only (:ro)"
    fi
  elif [[ "${SOCK_MOUNTS}" -eq 0 ]]; then
    warn "No /var/run/docker.sock mount found in docker-compose.yml"
  else
    fail "Security violation: found ${SOCK_MOUNTS} references to /var/run/docker.sock (only docker-socket-proxy may mount it)"
  fi
fi

# 5. Docker daemon reachability & compose config validation
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then
    pass "Docker daemon is reachable"
  else
    fail "Docker CLI found, but Docker daemon is not reachable"
  fi

  if (cd "${REPO_ROOT}" && docker compose -f docker-compose.yml config -q 2>/dev/null); then
    pass "docker compose config is valid"
  else
    fail "docker compose config validation failed (run 'docker compose config' to inspect)"
  fi
else
  fail "Docker CLI is not installed or not in PATH"
fi

echo "=== Preflight Summary: ${PASS_COUNT} passed, ${WARN_COUNT} warnings, ${FAIL_COUNT} failed ==="
if [[ "${FAIL_COUNT}" -gt 0 ]]; then
  exit 1
fi
