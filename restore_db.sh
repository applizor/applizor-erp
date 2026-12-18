#!/bin/bash
# Restore a database dump into the local PostgreSQL docker container.
#
# Usage:
#   CONFIRM_RESTORE=1 bash restore_db.sh <target_db> [dump_file]
#
# Required:
#   <target_db>      database to restore into (no default - explicit name required)
#   CONFIRM_RESTORE  must be 1: the target is backed up, then dropped, recreated and restored
#
# Optional:
#   DUMP_FILE        dump to restore (arg 2 overrides; default: backend/backups/remote_db_backup.sql)
#   BACKUP_DIR       where the pre-restore backup is written (default: ./backups)
#   DB_CONTAINER     (default: applizor-postgres)
#   DB_USER          (default: applizor)

set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-applizor-postgres}"
DB_USER="${DB_USER:-applizor}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
DB_NAME="${1:-}"
DUMP_FILE="${2:-${DUMP_FILE:-backend/backups/remote_db_backup.sql}}"

if [ -z "$DB_NAME" ]; then
    echo "Usage: CONFIRM_RESTORE=1 bash restore_db.sh <target_db> [dump_file]"
    echo "  target_db: database to restore into (required, no default)"
    exit 1
fi

if [ "${CONFIRM_RESTORE:-0}" != "1" ]; then
    echo "❌ Refusing to restore into '${DB_NAME}' without CONFIRM_RESTORE=1."
    echo "   This will BACKUP, DROP and RECREATE the target database."
    echo "   Re-run as: CONFIRM_RESTORE=1 bash restore_db.sh ${DB_NAME} ${DUMP_FILE}"
    exit 1
fi

if [ ! -f "$DUMP_FILE" ]; then
    echo "❌ Dump file not found: $DUMP_FILE"
    exit 1
fi

# Checksum verify when a .sha256 file sits next to the dump.
if [ -f "${DUMP_FILE}.sha256" ]; then
    echo "🔐 Verifying checksum..."
    if command -v sha256sum >/dev/null 2>&1; then
        (cd "$(dirname "$DUMP_FILE")" && sha256sum -c "$(basename "${DUMP_FILE}.sha256")")
    else
        (cd "$(dirname "$DUMP_FILE")" && shasum -a 256 -c "$(basename "${DUMP_FILE}.sha256")")
    fi
else
    echo "⚠️  No checksum file (${DUMP_FILE}.sha256) - skipping verification."
fi

# psql/pg_restore are reached through docker exec, which needs the docker CLI.
if [ -f /.dockerenv ] && ! command -v docker >/dev/null 2>&1; then
    echo "❌ Running inside a container without the docker CLI. Run this on the host."
    exit 1
fi

# Pre-restore backup of the target database (if it exists).
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
PRE_RESTORE_BACKUP="$BACKUP_DIR/pre_restore_${DB_NAME}_${TIMESTAMP}.dump"
mkdir -p "$BACKUP_DIR"

if docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}';" | grep -q 1; then
    echo "💾 Backing up existing '${DB_NAME}' -> $PRE_RESTORE_BACKUP ..."
    docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$PRE_RESTORE_BACKUP"
    if [ ! -s "$PRE_RESTORE_BACKUP" ]; then
        echo "❌ Pre-restore backup failed/empty - aborting, target untouched."
        exit 1
    fi
    echo "   pre-restore backup: $(du -h "$PRE_RESTORE_BACKUP" | cut -f1)"
else
    echo "ℹ️  Target '${DB_NAME}' does not exist - no pre-restore backup needed."
fi

echo "⏳ Recreating '${DB_NAME}' and restoring $DUMP_FILE ..."
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();" >/dev/null
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${DB_NAME}\";"
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${DB_NAME}\";"

# Custom-format dumps (pg_dump -Fc) start with the magic "PGDMP" and need pg_restore.
if [ "$(head -c 5 "$DUMP_FILE")" = "PGDMP" ]; then
    RESTORE_CMD=(pg_restore -U "$DB_USER" -d "$DB_NAME" --no-owner --no-privileges --exit-on-error)
else
    RESTORE_CMD=(psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1)
fi

if ! docker exec -i "$DB_CONTAINER" "${RESTORE_CMD[@]}" < "$DUMP_FILE"; then
    echo "❌ Restore failed. Pre-restore backup (if created): $PRE_RESTORE_BACKUP"
    exit 1
fi

echo "✅ Database '${DB_NAME}' restored from $DUMP_FILE"
