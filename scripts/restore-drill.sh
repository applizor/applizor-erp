#!/bin/bash
# Restore drill: restore the latest dump into a scratch database, sanity-check it,
# then drop the scratch database. Proves the backups are actually restorable.
#
# Usage:
#   bash scripts/restore-drill.sh
#
# Env overrides:
#   BACKUP_DIR     (default: ./backups)  where backup_*.dump lives
#   DB_CONTAINER   (default: applizor-postgres)
#   DB_USER        (default: applizor)
#   DB_NAME        (default: applizor_erp)  live DB, only used to print comparison counts
#   SCRATCH_DB     (default: applizor_erp_restore_drill)
#
# Exit code: 0 = drill passed, 1 = drill failed (checksum, restore or sanity counts).

set -uo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
DB_CONTAINER="${DB_CONTAINER:-applizor-postgres}"
DB_USER="${DB_USER:-applizor}"
DB_NAME="${DB_NAME:-applizor_erp}"
SCRATCH_DB="${SCRATCH_DB:-applizor_erp_restore_drill}"

fail() {
    echo "❌ DRILL FAILED: $*"
    exit 1
}

LATEST_DUMP=$(ls -1t "$BACKUP_DIR"/backup_*.dump 2>/dev/null | head -1)
if [ -z "$LATEST_DUMP" ]; then
    fail "no backup_*.dump found in $BACKUP_DIR (run backend/scripts/backup.sh first)"
fi

echo "🧪 Restore drill using: $LATEST_DUMP ($(du -h "$LATEST_DUMP" | cut -f1))"

# Verify checksum when available.
if [ -f "${LATEST_DUMP}.sha256" ]; then
    echo "🔐 Verifying checksum..."
    if command -v sha256sum >/dev/null 2>&1; then
        (cd "$(dirname "$LATEST_DUMP")" && sha256sum -c "$(basename "${LATEST_DUMP}.sha256")") || fail "checksum mismatch"
    else
        (cd "$(dirname "$LATEST_DUMP")" && shasum -a 256 -c "$(basename "${LATEST_DUMP}.sha256")") || fail "checksum mismatch"
    fi
else
    echo "⚠️  No checksum file (${LATEST_DUMP}.sha256) - skipping verification."
fi

# Always drop the scratch DB on exit (success or failure).
cleanup() {
    docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -q \
        -c "DROP DATABASE IF EXISTS \"${SCRATCH_DB}\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "🧹 Preparing scratch database '${SCRATCH_DB}'..."
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -q \
    -c "DROP DATABASE IF EXISTS \"${SCRATCH_DB}\";" || fail "could not drop old scratch database"
docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -q \
    -c "CREATE DATABASE \"${SCRATCH_DB}\";" || fail "could not create scratch database"

echo "⏳ Restoring dump into '${SCRATCH_DB}'..."
docker exec -i "$DB_CONTAINER" pg_restore -U "$DB_USER" -d "$SCRATCH_DB" \
    --no-owner --no-privileges --exit-on-error < "$LATEST_DUMP" || fail "pg_restore returned an error"

echo "🔎 Sanity counts..."
COUNTS=$(docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d "$SCRATCH_DB" -v ON_ERROR_STOP=1 -tA -F '|' \
    -c 'SELECT (SELECT count(*) FROM "Company"), (SELECT count(*) FROM "User"), (SELECT count(*) FROM "Payroll");') \
    || fail "sanity count query failed in restored DB (missing core tables?)"

COMPANY=${COUNTS%%|*}
REST=${COUNTS#*|}
USER_COUNT=${REST%%|*}
PAYROLL=${REST#*|}

LIVE_COUNTS=$(docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -tA -F '|' \
    -c 'SELECT (SELECT count(*) FROM "Company"), (SELECT count(*) FROM "User"), (SELECT count(*) FROM "Payroll");' 2>/dev/null \
    || echo "n/a")

echo "   restored: Company=$COMPANY User=$USER_COUNT Payroll=$PAYROLL"
echo "   live:     Company|User|Payroll = ${LIVE_COUNTS}"

[ "${COMPANY:-0}" -gt 0 ] || fail "Company count is 0 in the restored DB"
[ "${USER_COUNT:-0}" -gt 0 ] || fail "User count is 0 in the restored DB"

echo "✅ DRILL PASSED - latest dump restored cleanly into scratch DB (scratch DB is dropped on exit)"
