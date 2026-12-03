#!/usr/bin/env bash
# =============================================================================
# Mr. Crumbs — Lightweight Desktop CLI Bridge (`crumbs-cli.sh`)
# Talks to Mr. Crumbs over Tailscale Serve HTTPS using `curl`.
#
# Usage:
#   crumbs-cli.sh ask "<prompt>"
#   crumbs-cli.sh approvals
#   crumbs-cli.sh approve <id> [note]
#   crumbs-cli.sh reject <id> [reason]
#   crumbs-cli.sh status
#   crumbs-cli.sh voice
# =============================================================================

set -euo pipefail

MR_CRUMBS_URL="${MR_CRUMBS_URL:-https://mr-crumbs.tailnet.ts.net}"
MR_CRUMBS_URL="${MR_CRUMBS_URL%/}"

usage() {
  cat <<'EOF'
Mr. Crumbs Desktop CLI Bridge

Usage:
  crumbs-cli.sh ask "<prompt>"         Stream a chat response from Mr. Crumbs (SSE)
  crumbs-cli.sh approvals              List pending approval requests
  crumbs-cli.sh approve <id> [note]    Approve a pending tool action
  crumbs-cli.sh reject <id> [reason]   Reject a pending tool action
  crumbs-cli.sh status                 Show Homeserver host & container health
  crumbs-cli.sh voice                  Open Live Voice (/voice) in default browser
  crumbs-cli.sh help                   Show this help message

Environment:
  MR_CRUMBS_URL   Base URL of Mr. Crumbs over Tailscale
                  (default: https://mr-crumbs.tailnet.ts.net)
EOF
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Error: required command '$1' is not installed." >&2
    exit 1
  fi
}

json_escape() {
  local raw="$1"
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$raw" | jq -Rs .
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json, sys; print(json.dumps(sys.stdin.read()))' <<<"$raw"
  else
    # Minimal fallback escaper for basic strings
    local escaped="${raw//\\/\\\\}"
    escaped="${escaped//\"/\\\"}"
    escaped="${escaped//$'\n'/\\n}"
    printf '"%s"' "$escaped"
  fi
}

curl_common_args() {
  CURL_ARGS=(--silent --show-error --fail-with-body)
  if [[ -n "${MR_CRUMBS_USER:-}" ]]; then
    CURL_ARGS+=(-H "Tailscale-User-Login: ${MR_CRUMBS_USER}")
  fi
}

cmd_ask() {
  if [[ $# -lt 1 ]]; then
    echo "Usage: crumbs-cli.sh ask \"<prompt>\"" >&2
    exit 1
  fi
  local prompt="$*"
  local escaped_prompt
  escaped_prompt="$(json_escape "$prompt")"
  local payload
  payload="{\"messages\":[{\"role\":\"user\",\"content\":${escaped_prompt}}],\"stream\":true,\"channel\":\"chat\"}"

  curl_common_args

  local event_type=""
  curl -N "${CURL_ARGS[@]}" \
    -X POST "${MR_CRUMBS_URL}/api/chat" \
    -H "Content-Type: application/json" \
    -H "Accept: text/event-stream" \
    -d "$payload" | while IFS= read -r line; do
      line="${line%$'\r'}"
      if [[ -z "$line" ]]; then
        event_type=""
        continue
      fi
      if [[ "$line" == event:* ]]; then
        event_type="${line#event:}"
        event_type="${event_type# }"
        continue
      fi
      if [[ "$line" == data:* ]]; then
        local data="${line#data:}"
        data="${data# }"
        if [[ "$data" == "[DONE]" ]]; then
          printf '\n'
          break
        fi

        if [[ "$event_type" == "hermes.tool.progress" ]]; then
          if command -v jq >/dev/null 2>&1; then
            local t_name t_status t_summary
            t_name="$(printf '%s' "$data" | jq -r '.tool_name // "tool"')"
            t_status="$(printf '%s' "$data" | jq -r '.status // "running"')"
            t_summary="$(printf '%s' "$data" | jq -r '.summary // ""')"
            printf '\n[%s: %s] %s\n' "$t_name" "$t_status" "$t_summary" >&2
          fi
          continue
        fi

        if command -v jq >/dev/null 2>&1; then
          local delta
          delta="$(printf '%s' "$data" | jq -r '.choices[0].delta.content // empty' 2>/dev/null || true)"
          if [[ -n "$delta" ]]; then
            printf '%s' "$delta"
          fi
        elif command -v python3 >/dev/null 2>&1; then
          python3 -c '
import json, sys
try:
    d = json.loads(sys.argv[1])
    c = (d.get("choices") or [{}])[0].get("delta", {}).get("content")
    if c:
        sys.stdout.write(c)
        sys.stdout.flush()
except Exception:
    pass
' "$data"
        else
          printf '%s\n' "$data"
        fi
      fi
    done
}

cmd_approvals() {
  curl_common_args
  local resp
  resp="$(curl "${CURL_ARGS[@]}" "${MR_CRUMBS_URL}/api/approvals?status=pending")"

  if command -v jq >/dev/null 2>&1; then
    local count
    count="$(printf '%s' "$resp" | jq '.approvals | length')"
    if [[ "$count" -eq 0 ]]; then
      echo "No pending approvals."
      return 0
    fi
    printf 'Pending approvals (%s):\n' "$count"
    printf '%s' "$resp" | jq -r '.approvals[] | "  [\(.risk_level | ascii_upcase)] \(.id) — \(.tool_name): \(.summary)"'
  else
    printf '%s\n' "$resp"
  fi
}

cmd_approve() {
  if [[ $# -lt 1 ]]; then
    echo "Usage: crumbs-cli.sh approve <id> [note]" >&2
    exit 1
  fi
  local id="$1"
  shift
  local note="${*:-Approved via crumbs-cli}"
  local escaped_note
  escaped_note="$(json_escape "$note")"

  curl_common_args
  local resp
  resp="$(curl "${CURL_ARGS[@]}" \
    -X POST "${MR_CRUMBS_URL}/api/approvals/${id}/approve" \
    -H "Content-Type: application/json" \
    -d "{\"note\":${escaped_note}}")"

  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$resp" | jq -r '"Approved \(.approval.id // "request") (status: \(.approval.status // "approved")) — \(.approval.summary // "")"'
  else
    printf '%s\n' "$resp"
  fi
}

cmd_reject() {
  if [[ $# -lt 1 ]]; then
    echo "Usage: crumbs-cli.sh reject <id> [reason]" >&2
    exit 1
  fi
  local id="$1"
  shift
  local reason="${*:-Rejected via crumbs-cli}"
  local escaped_reason
  escaped_reason="$(json_escape "$reason")"

  curl_common_args
  local resp
  resp="$(curl "${CURL_ARGS[@]}" \
    -X POST "${MR_CRUMBS_URL}/api/approvals/${id}/reject" \
    -H "Content-Type: application/json" \
    -d "{\"reason\":${escaped_reason}}")"

  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$resp" | jq -r '"Rejected \(.approval.id // "request") (status: \(.approval.status // "rejected"))"'
  else
    printf '%s\n' "$resp"
  fi
}

cmd_status() {
  curl_common_args
  local resp
  resp="$(curl "${CURL_ARGS[@]}" "${MR_CRUMBS_URL}/api/homeserver/health")"

  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$resp" | jq -r '
      "Homeserver Status: \(.status | ascii_upcase) (host: \(.metrics.hostname // "homeserver"))",
      "  CPU: \(.metrics.cpu_percent // 0)% | RAM: \(.metrics.memory_percent // 0)% | Containers: \(.metrics.containers_running // 0)/\(.metrics.containers_total // 0) running (\(.metrics.containers_unhealthy // 0) unhealthy)",
      ((.containers // []) | map(select(.health == "unhealthy" or .state != "running")) | if length > 0 then "  Attention:\n" + (map("    - \(.name): \(.state) (\(.health))") | join("\n")) else "  All monitored containers nominal." end)
    '
  else
    printf '%s\n' "$resp"
  fi
}

cmd_voice() {
  local voice_url="${MR_CRUMBS_URL}/voice"
  echo "Opening Mr. Crumbs Live Voice: ${voice_url}"

  if command -v open >/dev/null 2>&1; then
    open "$voice_url"
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$voice_url" >/dev/null 2>&1 &
  elif command -v wslview >/dev/null 2>&1; then
    wslview "$voice_url"
  elif command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -Command "Start-Process '$voice_url'" >/dev/null 2>&1
  else
    echo "Could not detect a browser opener. Visit: ${voice_url}"
  fi
}

main() {
  require_cmd curl

  local cmd="${1:-help}"
  shift || true

  case "$cmd" in
    ask)       cmd_ask "$@" ;;
    approvals) cmd_approvals "$@" ;;
    approve)   cmd_approve "$@" ;;
    reject)    cmd_reject "$@" ;;
    status)    cmd_status "$@" ;;
    voice)     cmd_voice "$@" ;;
    help|-h|--help)
      usage
      ;;
    *)
      echo "Unknown command: $cmd" >&2
      usage >&2
      exit 1
      ;;
  esac
}

main "$@"
