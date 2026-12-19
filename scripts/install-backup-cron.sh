#!/usr/bin/env bash
# Install/remove the Applizor scheduled backup + restore drill cron entries.
#
# Usage:
#   bash scripts/install-backup-cron.sh [--print|--install|--remove]
#
#   --print    (default) show the cron lines that would be installed; touches nothing
#   --install  idempotently add/replace the two tagged entries in the current crontab
#   --remove   remove only the tagged entries, leaving all other crontab lines intact
#
# Entries carry the tag comment "# applizor-backup", so install/remove only ever
# touch lines that this script owns. Re-running --install never duplicates them.
#
# Env overrides:
#   BACKUP_TIME   cron schedule for the daily backup   (default: 17 2 * * *, i.e. 02:17 daily)
#   DRILL_TIME    cron schedule for the restore drill  (default: 17 3 * * 0, i.e. Sunday 03:17)
#   BACKUP_ENV    extra env prefix for backend/scripts/backup.sh,
#                 e.g. BACKUP_ENV="BACKUP_S3_BUCKET=my-bucket"
#   CRONTAB_CMD   crontab binary to use                (default: crontab; override for testing)
#
# Works on Linux and macOS (no GNU-only flags).

set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/.." && pwd)

TAG="# applizor-backup"
BACKUP_TIME="${BACKUP_TIME:-17 2 * * *}"
DRILL_TIME="${DRILL_TIME:-17 3 * * 0}"
CRONTAB_CMD="${CRONTAB_CMD:-crontab}"
BACKUP_ENV="${BACKUP_ENV:-}"

usage() {
    echo "Usage: bash scripts/install-backup-cron.sh [--print|--install|--remove]" >&2
}

# Env prefix for backup.sh, e.g. "BACKUP_S3_BUCKET=my-bucket " (empty when unset).
backup_env_prefix=""
if [ -n "$BACKUP_ENV" ]; then
    backup_env_prefix="$BACKUP_ENV "
fi

BACKUP_LINE="$BACKUP_TIME cd \"$REPO_ROOT\" && mkdir -p logs && ${backup_env_prefix}bash backend/scripts/backup.sh >> logs/backup.log 2>&1 $TAG"
DRILL_LINE="$DRILL_TIME cd \"$REPO_ROOT\" && mkdir -p logs && bash scripts/restore-drill.sh >> logs/restore-drill.log 2>&1 $TAG"

MODE="--print"
case "${1:-}" in
    ""|--print) MODE="--print" ;;
    --install)  MODE="--install" ;;
    --remove)   MODE="--remove" ;;
    -h|--help)  usage; exit 0 ;;
    *)          usage; exit 2 ;;
esac

# Current crontab lines; no crontab (or empty) is just an empty string.
read_crontab() {
    "$CRONTAB_CMD" -l 2>/dev/null || true
}

# Everything except lines carrying our tag.
strip_tagged() {
    printf '%s\n' "$1" | grep -vF "$TAG" || true
}

print_entries() {
    printf '%s\n' "$BACKUP_LINE"
    printf '%s\n' "$DRILL_LINE"
}

install_entries() {
    current=$(read_crontab)
    kept=$(strip_tagged "$current")

    # Drop trailing blank lines command substitution already handles; join cleanly.
    if [ -n "$kept" ]; then
        new_crontab="$kept
$BACKUP_LINE
$DRILL_LINE"
    else
        new_crontab="$BACKUP_LINE
$DRILL_LINE"
    fi

    printf '%s\n' "$new_crontab" | "$CRONTAB_CMD" -
    echo "Installed tagged backup + restore drill entries." >&2
}

remove_entries() {
    current=$(read_crontab)
    kept=$(strip_tagged "$current")

    if [ "$kept" = "$current" ]; then
        echo "No tagged entries found; crontab unchanged." >&2
        return 0
    fi

    # Empty crontab when only our entries existed; otherwise keep the rest.
    if [ -n "$kept" ]; then
        printf '%s\n' "$kept" | "$CRONTAB_CMD" -
    else
        "$CRONTAB_CMD" - < /dev/null
    fi
    echo "Removed tagged backup + restore drill entries." >&2
}

case "$MODE" in
    --print)   print_entries ;;
    --install) install_entries ;;
    --remove)  remove_entries ;;
esac
