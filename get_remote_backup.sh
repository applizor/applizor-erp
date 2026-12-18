#!/bin/bash
# Fetch a database dump from a remote PostgreSQL over SSH and (optionally) restore it
# into the local docker postgres container.
#
# Required env:
#   REMOTE_HOST     SSH target, e.g. ubuntu@203.0.113.10
#   REMOTE_KEY      path to the SSH private key
#   REMOTE_DB_HOST  PostgreSQL host as seen FROM the remote server
#   PGPASSWORD      password of the remote PostgreSQL user
#
# Optional env:
#   REMOTE_DB_USER  (default: applizor)
#   REMOTE_DB_NAME  (default: applizor_erp)
#   BACKUP_DIR      (default: ./backups)
#   DB_CONTAINER    (default: applizor-postgres)
#   DB_USER         (default: applizor)
#   DB_NAME         (default: applizor_erp)
#   SSH_STRICT      (default: yes) host key checking; 'no' disables it (unsafe, ephemeral hosts only)
#   CONFIRM_RESTORE must be 1 to restore; without it the local DROP DATABASE is never executed
#
# Exit codes: 0 = restore done, 1 = failure or restore skipped (dump is kept and its path printed).

set -euo pipefail

: "${REMOTE_HOST:?REMOTE_HOST is required (e.g. ubuntu@server)}"
: "${REMOTE_KEY:?REMOTE_KEY is required (path to SSH private key)}"
: "${REMOTE_DB_HOST:?REMOTE_DB_HOST is required (PostgreSQL host from the remote server)}"
: "${PGPASSWORD:?PGPASSWORD is required (remote PostgreSQL password)}"

REMOTE_DB_USER="${REMOTE_DB_USER:-applizor}"
REMOTE_DB_NAME="${REMOTE_DB_NAME:-applizor_erp}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
DB_CONTAINER="${DB_CONTAINER:-applizor-postgres}"
DB_USER="${DB_USER:-applizor}"
DB_NAME="${DB_NAME:-applizor_erp}"
SSH_STRICT="${SSH_STRICT:-yes}"

if [ ! -f "$REMOTE_KEY" ]; then
    echo "❌ REMOTE_KEY not found: $REMOTE_KEY"
    exit 1
fi

case "$SSH_STRICT" in
    yes|no) ;;
    *) echo "❌ SSH_STRICT must be 'yes' or 'no' (got: $SSH_STRICT)"; exit 1 ;;
esac

mkdir -p "$BACKUP_DIR"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
DUMP_FILE="$BACKUP_DIR/remote_db_backup_${TIMESTAMP}.sql"

SSH_OPTS=(-o "StrictHostKeyChecking=${SSH_STRICT}" -i "$REMOTE_KEY")
if [ "$SSH_STRICT" != "yes" ]; then
    SSH_OPTS+=(-o UserKnownHostsFile=/dev/null)
fi

q() { printf '%q' "$1"; } # quote for the remote shell

echo "⏳ Downloading pg_dump from ${REMOTE_DB_HOST} via ${REMOTE_HOST} ..."
if ! ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" \
    "PGPASSWORD=$(q "$PGPASSWORD") pg_dump -h $(q "$REMOTE_DB_HOST") -U $(q "$REMOTE_DB_USER") -d $(q "$REMOTE_DB_NAME")" > "$DUMP_FILE"; then
    rm -f "$DUMP_FILE"
    echo "❌ Failed to fetch remote dump (check REMOTE_* vars, PGPASSWORD, key and network access)"
    exit 1
fi

if [ ! -s "$DUMP_FILE" ]; then
    rm -f "$DUMP_FILE"
    echo "❌ Remote dump is empty"
    exit 1
fi

echo "✅ Dump saved: $DUMP_FILE ($(du -h "$DUMP_FILE" | cut -f1))"

if [ "${CONFIRM_RESTORE:-0}" != "1" ]; then
    echo "⚠️  CONFIRM_RESTORE=1 not set - skipping local restore (it would DROP database '${DB_NAME}')."
    echo "    Dump is safe at: $DUMP_FILE"
    exit 1
fi

echo "⚠️  Restoring into container '${DB_CONTAINER}' database '${DB_NAME}' (existing DB will be dropped)..."
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();" >/dev/null
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${DB_NAME}\";"
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${DB_NAME}\";"

if ! docker exec -i "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 < "$DUMP_FILE"; then
    echo "❌ Restore failed - dump remains at $DUMP_FILE"
    exit 1
fi

echo "✅ Local database restore completed: ${DB_NAME}"
