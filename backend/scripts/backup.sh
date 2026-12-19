#!/bin/bash
# Database + uploads backup for Applizor ERP (PostgreSQL via docker exec).
#
# Usage:
#   bash backend/scripts/backup.sh
#
# Env overrides:
#   BACKUP_DIR               (default: ./backups)
#   DB_CONTAINER             (default: applizor-postgres)
#   DB_USER                  (default: applizor)
#   DB_NAME                  (default: applizor_erp)
#   BACKUP_S3_BUCKET         (optional) S3 bucket for the dump and the uploads
#                            archive; upload skipped when empty (aws CLI required
#                            when set, for both uploads)
#   BACKUP_S3_PREFIX         (default: db-backups)
#   UPLOADS_SOURCE           docker volume name or host path to archive; when
#                            empty it is auto-detected (see below)
#   UPLOADS_BACKUP_S3_PREFIX  (default: uploads-backups)
#   BACKUP_SKIP_UPLOADS      set to 1 to skip the uploads archive
#
# Uploads source auto-detection (UPLOADS_SOURCE empty): inspects the running
# backend container (applizor-backend-prod first, then applizor-backend-dev) for
# its /app/uploads mount and uses the mount's volume Name when it is a volume,
# else the mount's host Source path. Dev normally bind-mounts ./backend/uploads;
# prod uses the named `uploads` volume. If nothing is detected a warning is
# printed and only the DB dump is produced. An explicitly requested
# UPLOADS_SOURCE that fails to archive fails the whole run; an auto-detected one
# only warns and the DB dump stays valid.
#
# Output: compressed custom-format dump (pg_dump -Fc) backup_<timestamp>.dump
#         + backup_<timestamp>.dump.sha256 checksum file
#         uploads_<timestamp>.tar.gz + uploads_<timestamp>.tar.gz.sha256
#
# Retention (simple GFS by age, applied to backup_*.dump and uploads_*.tar.gz
# plus their .sha256 files):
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
UPLOADS_SOURCE="${UPLOADS_SOURCE:-}"
UPLOADS_BACKUP_S3_PREFIX="${UPLOADS_BACKUP_S3_PREFIX:-uploads-backups}"
BACKUP_SKIP_UPLOADS="${BACKUP_SKIP_UPLOADS:-}"

TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="$BACKUP_DIR/backup_${TIMESTAMP}.dump"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"
UPLOADS_FILE="$BACKUP_DIR/uploads_${TIMESTAMP}.tar.gz"
UPLOADS_CHECKSUM_FILE="${UPLOADS_FILE}.sha256"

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

# --- Uploads archive ---
# Sets UPLOADS_KIND (volume|path) and UPLOADS_SOURCE. Returns 1 when
# UPLOADS_SOURCE is empty and auto-detection finds no /app/uploads mount.
resolve_uploads_source() {
    if [ -n "$UPLOADS_SOURCE" ]; then
        case "$UPLOADS_SOURCE" in
            /*|.*|*/*) UPLOADS_KIND="path" ;;
            *)
                if [ -d "$UPLOADS_SOURCE" ]; then
                    UPLOADS_KIND="path"
                else
                    UPLOADS_KIND="volume"
                fi
                ;;
        esac
        return 0
    fi

    local container mount mount_type name source
    for container in applizor-backend-prod applizor-backend-dev; do
        [ "$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null || true)" = "true" ] || continue
        mount=$(docker inspect "$container" \
            --format '{{range .Mounts}}{{if eq .Destination "/app/uploads"}}{{.Type}}|{{.Name}}|{{.Source}}{{end}}{{end}}' \
            2>/dev/null || true)
        [ -n "$mount" ] || continue
        mount_type=${mount%%|*}
        name=${mount#*|}; name=${name%%|*}
        source=${mount##*|}
        if [ "$mount_type" = "volume" ] && [ -n "$name" ]; then
            UPLOADS_KIND="volume"
            UPLOADS_SOURCE="$name"
        else
            UPLOADS_KIND="path"
            UPLOADS_SOURCE="$source"
        fi
        return 0
    done
    return 1
}

archive_uploads() {
    if [ "$UPLOADS_KIND" = "volume" ]; then
        if ! docker volume inspect "$UPLOADS_SOURCE" >/dev/null 2>&1; then
            echo "❌ Uploads volume not found: $UPLOADS_SOURCE"
            return 1
        fi
        local backup_dir_abs
        backup_dir_abs=$(cd "$BACKUP_DIR" && pwd)
        # NOTE: the archive is written as root inside the helper container.
        docker run --rm \
            -v "${UPLOADS_SOURCE}:/data:ro" \
            -v "${backup_dir_abs}:/backup" \
            alpine:3 tar czf "/backup/$(basename "$UPLOADS_FILE")" -C /data .
    else
        if [ ! -d "$UPLOADS_SOURCE" ]; then
            echo "❌ Uploads source path not found: $UPLOADS_SOURCE"
            return 1
        fi
        tar czf "$UPLOADS_FILE" -C "$UPLOADS_SOURCE" .
    fi
}

UPLOADS_DONE=0
UPLOADS_EXPLICIT=0
if [ -n "$UPLOADS_SOURCE" ]; then
    UPLOADS_EXPLICIT=1
fi

if [ "$BACKUP_SKIP_UPLOADS" = "1" ]; then
    echo "⏭️  Uploads backup skipped (BACKUP_SKIP_UPLOADS=1)"
elif resolve_uploads_source; then
    echo "🔄 Creating uploads backup (${UPLOADS_KIND}: ${UPLOADS_SOURCE})..."
    if archive_uploads && [ -s "$UPLOADS_FILE" ]; then
        (cd "$BACKUP_DIR" && sha256_cmd "$(basename "$UPLOADS_FILE")" > "$(basename "$UPLOADS_CHECKSUM_FILE")")
        UPLOADS_SIZE=$(du -h "$UPLOADS_FILE" | cut -f1)
        echo "✅ Uploads backup created: $UPLOADS_FILE ($UPLOADS_SIZE)"
        echo "🔐 Checksum:                $UPLOADS_CHECKSUM_FILE"
        UPLOADS_DONE=1
    else
        rm -f "$UPLOADS_FILE"
        if [ "$UPLOADS_EXPLICIT" = "1" ]; then
            echo "❌ Uploads backup failed (explicit UPLOADS_SOURCE: ${UPLOADS_SOURCE})"
            exit 1
        fi
        echo "⚠️  Uploads backup failed for auto-detected source '${UPLOADS_SOURCE}'; continuing with the DB dump only"
    fi
else
    echo "⚠️  Uploads backup skipped: could not auto-detect /app/uploads; set UPLOADS_SOURCE to a docker volume name or host path"
fi

if [ "$UPLOADS_DONE" = "1" ] && [ -n "$BACKUP_S3_BUCKET" ]; then
    echo "☁️  Uploading uploads archive to s3://${BACKUP_S3_BUCKET}/${UPLOADS_BACKUP_S3_PREFIX}/ ..."
    aws s3 cp "$UPLOADS_FILE" "s3://${BACKUP_S3_BUCKET}/${UPLOADS_BACKUP_S3_PREFIX}/$(basename "$UPLOADS_FILE")"
    aws s3 cp "$UPLOADS_CHECKSUM_FILE" "s3://${BACKUP_S3_BUCKET}/${UPLOADS_BACKUP_S3_PREFIX}/$(basename "$UPLOADS_CHECKSUM_FILE")"
    echo "✅ Uploads S3 upload complete"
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

apply_retention() { # $1=dir  $2=glob (e.g. backup_*.dump)
    local dir="$1" glob="$2"
    local file mtime age_days month_key year_key
    local last_month_kept="" last_year_kept=""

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
            if [ "$month_key" != "$last_month_kept" ]; then
                last_month_kept=$month_key
                continue # monthly tier: keep newest of month
            fi
        elif [ "$age_days" -le 365 ]; then
            if [ "$year_key" != "$last_year_kept" ]; then
                last_year_kept=$year_key
                continue # yearly tier: keep newest of year
            fi
        fi

        echo "   deleting $(basename "$file") (${age_days}d old)"
        rm -f "$file" "${file}.sha256"
    done < <(ls -1t "$dir"/$glob 2>/dev/null)
}

apply_retention "$BACKUP_DIR" "backup_*.dump"
apply_retention "$BACKUP_DIR" "uploads_*.tar.gz"

echo "✅ Backup process completed!"
echo ""
echo "To restore this backup:"
echo "  CONFIRM_RESTORE=1 bash restore_db.sh <target_db> $BACKUP_FILE"
if [ "$UPLOADS_DONE" = "1" ]; then
    echo "To restore uploads:"
    if [ "$UPLOADS_KIND" = "volume" ]; then
        echo "  docker run --rm -v ${UPLOADS_SOURCE}:/data -v \"\$(pwd)\":/backup alpine:3 tar xzf /backup/$(basename "$UPLOADS_FILE") -C /data"
    else
        echo "  tar xzf $UPLOADS_FILE -C $UPLOADS_SOURCE"
    fi
fi
