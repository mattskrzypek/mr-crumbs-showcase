#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ELECTRON_DIR="${SCRIPT_DIR}/widget-electron"
ELECTRON_BIN="${ELECTRON_DIR}/node_modules/.bin/electron"

WIDGET_URL="${MR_CRUMBS_WIDGET_URL:-https://your-host.your-tailnet.ts.net/widget}"
WINDOW_SIZE="${MR_CRUMBS_WIDGET_SIZE:-460,840}"
WM_CLASS="mr-crumbs-widget"

if [[ -x "${ELECTRON_BIN}" ]]; then
  exec "${ELECTRON_BIN}" "${ELECTRON_DIR}" \
    --ozone-platform-hint=auto \
    --enable-transparent-visuals \
    --class="${WM_CLASS}" \
    "$@"
fi

COMMON_ARGS=(
  "--app=${WIDGET_URL}"
  "--window-size=${WINDOW_SIZE}"
  "--class=${WM_CLASS}"
)

if command -v brave-origin >/dev/null 2>&1; then
  exec brave-origin "${COMMON_ARGS[@]}" "$@"
elif command -v google-chrome >/dev/null 2>&1; then
  exec google-chrome "${COMMON_ARGS[@]}" "$@"
elif command -v chromium >/dev/null 2>&1; then
  exec chromium "${COMMON_ARGS[@]}" "$@"
elif command -v flatpak >/dev/null 2>&1 && flatpak info com.google.Chrome >/dev/null 2>&1; then
  exec flatpak run com.google.Chrome "${COMMON_ARGS[@]}" "$@"
else
  echo "Error: No supported browser found (tried electron, brave-origin, google-chrome, chromium, flatpak com.google.Chrome)." >&2
  exit 1
fi
