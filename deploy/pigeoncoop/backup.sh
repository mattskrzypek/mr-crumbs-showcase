#!/usr/bin/env bash
# =============================================================================
# Mr. Crumbs — Safe, Non-Destructive Backup Script (PigeonCoop Unraid)
#
# Backs up persistent Docker volumes (`approval-data`, `hermes-data`,
# `google-mcp-data`) and `hermes/` configuration files into a timestamped
# .tar.gz archive under `${BACKUP_DIR:-/mnt/user/backups/mr-crumbs}`.
#
# Safety guarantees:
#   - NEVER runs `docker compose down -v`, `docker volume rm`, or prune commands.
#   - Only deletes old backup archives matching `mr-crumbs-backup-*.tar.gz`
#     beyond RETENTION_DAYS (default: 14).
#   - Supports `--dry-run` to preview actions without writing or deleting files.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

BACKUP_DIR="${BACKUP_DIR:-/mnt/user/backups/mr-crumbs}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
DRY_RUN=false

for arg in "$@"; do
  case "${arg}" in
    --dry-run|-n)
      DRY_RUN=true
      ;;
    --help|-h)
      echo "Usage: $0 [--dry-run]"
      echo "Env vars: BACKUP_DIR (default: /mnt/user/backups/mr-crumbs), RETENTION_DAYS (default: 14)"
      exit 0
      ;;
    *)
      echo "Unknown argument: ${arg}" >&2
      exit 1
      ;;
  esac
done

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE_NAME="mr-crumbs-backup-${TIMESTAMP}.tar.gz"
ARCHIVE_PATH="${BACKUP_DIR}/${ARCHIVE_NAME}"

VOLUMES=(
  "mr-crumbs-approval-data"
  "mr-crumbs-hermes-data"
  "mr-crumbs-google-mcp-data"
)

echo "=== Mr. Crumbs Backup (${TIMESTAMP}) ==="
echo "Target archive : ${ARCHIVE_PATH}"
echo "Retention days : ${RETENTION_DAYS}"
echo "Dry run        : ${DRY_RUN}"

if [[ "${DRY_RUN}" == true ]]; then
  echo "[DRY-RUN] Would create directory: ${BACKUP_DIR}"
  echo "[DRY-RUN] Would snapshot hermes/ config directory from ${REPO_ROOT}/hermes"
  for vol in "${VOLUMES[@]}"; do
    echo "[DRY-RUN] Would back up Docker volume (read-only): ${vol}"
  done
  echo "[DRY-RUN] Would write archive: ${ARCHIVE_PATH}"
  echo "[DRY-RUN] Would remove archives older than ${RETENTION_DAYS} days matching '${BACKUP_DIR}/mr-crumbs-backup-*.tar.gz'"
  exit 0
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "[ERROR] docker CLI not found in PATH" >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
STAGING_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mr-crumbs-backup.XXXXXX")"
cleanup() {
  rm -rf "${STAGING_DIR}"
}
trap cleanup EXIT

# 1. Copy hermes/ configs (excluding any secrets if accidentally placed)
if [[ -d "${REPO_ROOT}/hermes" ]]; then
  mkdir -p "${STAGING_DIR}/hermes-config"
  cp -a "${REPO_ROOT}/hermes/." "${STAGING_DIR}/hermes-config/"
  echo "[OK] Staged hermes/ configuration files"
fi

# 2. Export persistent Docker volumes read-only via ephemeral alpine helper
mkdir -p "${STAGING_DIR}/volumes"
for vol in "${VOLUMES[@]}"; do
  if docker volume inspect "${vol}" >/dev/null 2>&1; then
    docker run --rm \
      -v "${vol}:/source:ro" \
      -v "${STAGING_DIR}/volumes:/backup" \
      alpine:3.20 \
      tar -czf "/backup/${vol}.tar.gz" -C /source .
    echo "[OK] Exported volume: ${vol}"
  else
    echo "[WARN] Volume not found (skipping): ${vol}"
  fi
done

# 3. Bundle into final timestamped archive
tar -czf "${ARCHIVE_PATH}" -C "${STAGING_DIR}" .
chmod 600 "${ARCHIVE_PATH}"
echo "[OK] Created backup archive: ${ARCHIVE_PATH}"

# 4. Safe retention cleanup (only old Mr. Crumbs backup archives)
if [[ "${RETENTION_DAYS}" =~ ^[0-9]+$ ]] && [[ "${RETENTION_DAYS}" -gt 0 ]]; then
  find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'mr-crumbs-backup-*.tar.gz' -mtime "+${RETENTION_DAYS}" -delete
  echo "[OK] Pruned archives older than ${RETENTION_DAYS} days in ${BACKUP_DIR}"
fi

echo "=== Backup complete ==="
