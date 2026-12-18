#!/bin/bash
# Database backup for Applizor ERP (PostgreSQL via docker exec).
#
# Usage:
#   bash backend/scripts/backup.sh
#
# Env overrides:
#   BACKUP_DIR         (default: ./backups)
#   DB_CONTAINER       (default: applizor-postgres)
#   DB_USER            (default: applizor)
#   DB_NAME            (default: applizor_erp)
#   BACKUP_S3_BUCKET   (optional) S3 bucket to upload dumps to; upload skipped when empty
#   BACKUP_S3_PREFIX   (default: db-backups)
#
# Output: compressed custom-format dump (pg_dump -Fc) backup_<timestamp>.dump
#         + backup_<timestamp>.dump.sha256 checksum file.
#
# Retention (simple GFS by age, only backup_*.dump and their .sha256):
#   0-7 days    -> keep all (daily)
#   7-30 days   -> keep newest per calendar month (monthly)
#   30-365 days -> keep newest per calendar year (yearly)
#   >365 days   -> delete

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
DB_CONTAINER="${DB_CONTAINER:-applizor-postgres}"
DB_USER="${DB_USER:-applizor}"
DB_NAME="${DB_NAME:-applizor_erp}"
BACKUP_S3_BUCKET="${BACKUP_S3_BUCKET:-}"
BACKUP_S3_PREFIX="${BACKUP_S3_PREFIX:-db-backups}"

TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="$BACKUP_DIR/backup_${TIMESTAMP}.dump"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"

mkdir -p "$BACKUP_DIR"

sha256_cmd() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$@"
    else
        shasum -a 256 "$@"
    fi
}

echo "🔄 Creating database backup (${DB_NAME} from container ${DB_CONTAINER})..."

if ! docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$BACKUP_FILE"; then
    rm -f "$BACKUP_FILE"
    echo "❌ Backup failed: pg_dump error (container: ${DB_CONTAINER}, db: ${DB_NAME})"
    exit 1
fi

if [ ! -s "$BACKUP_FILE" ]; then
    rm -f "$BACKUP_FILE"
    echo "❌ Backup failed: dump file is empty"
    exit 1
fi

# Checksum file is written relative to BACKUP_DIR so it verifies with:
#   cd <BACKUP_DIR> && sha256sum -c backup_<ts>.dump.sha256   (or shasum -a 256 -c)
(cd "$BACKUP_DIR" && sha256_cmd "$(basename "$BACKUP_FILE")" > "$(basename "$CHECKSUM_FILE")")

FILE_SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
echo "✅ Backup created: $BACKUP_FILE ($FILE_SIZE)"
echo "🔐 Checksum:       $CHECKSUM_FILE"

# --- Optional S3 upload ---
if [ -n "$BACKUP_S3_BUCKET" ]; then
    if ! command -v aws >/dev/null 2>&1; then
        echo "❌ BACKUP_S3_BUCKET is set but the aws CLI is not installed; local dump kept at $BACKUP_FILE"
        exit 1
    fi
    echo "☁️  Uploading to s3://${BACKUP_S3_BUCKET}/${BACKUP_S3_PREFIX}/ ..."
    aws s3 cp "$BACKUP_FILE" "s3://${BACKUP_S3_BUCKET}/${BACKUP_S3_PREFIX}/$(basename "$BACKUP_FILE")"
    aws s3 cp "$CHECKSUM_FILE" "s3://${BACKUP_S3_BUCKET}/${BACKUP_S3_PREFIX}/$(basename "$CHECKSUM_FILE")"
    echo "✅ S3 upload complete"
fi

# --- Retention ---
echo "🗑️  Applying retention (7 daily / 30 monthly / 365 yearly)..."

file_mtime() {
    if stat --version >/dev/null 2>&1; then
        stat -c %Y "$1"   # GNU
    else
        stat -f %m "$1"   # BSD/macOS
    fi
}

format_epoch() { # $1=epoch $2=format
    if date -d "@0" +%s >/dev/null 2>&1; then
        date -d "@$1" "+$2"   # GNU
    else
        date -r "$1" "+$2"    # BSD/macOS
    fi
}

NOW=$(date +%s)
LAST_MONTH_KEPT=""
LAST_YEAR_KEPT=""

# Newest first, so each month/year appears in one contiguous block.
while IFS= read -r file; do
    [ -n "$file" ] || continue
    mtime=$(file_mtime "$file")
    age_days=$(( (NOW - mtime) / 86400 ))
    month_key=$(format_epoch "$mtime" %Y-%m)
    year_key=${month_key%%-*}

    if [ "$age_days" -le 7 ]; then
        continue # daily tier: keep
    elif [ "$age_days" -le 30 ]; then
        if [ "$month_key" != "$LAST_MONTH_KEPT" ]; then
            LAST_MONTH_KEPT=$month_key
            continue # monthly tier: keep newest of month
        fi
    elif [ "$age_days" -le 365 ]; then
        if [ "$year_key" != "$LAST_YEAR_KEPT" ]; then
            LAST_YEAR_KEPT=$year_key
            continue # yearly tier: keep newest of year
        fi
    fi

    echo "   deleting $(basename "$file") (${age_days}d old)"
    rm -f "$file" "${file}.sha256"
done < <(ls -1t "$BACKUP_DIR"/backup_*.dump 2>/dev/null)

echo "✅ Backup process completed!"
echo ""
echo "To restore this backup:"
echo "  CONFIRM_RESTORE=1 bash restore_db.sh <target_db> $BACKUP_FILE"
