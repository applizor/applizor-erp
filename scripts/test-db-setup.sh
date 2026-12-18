#!/usr/bin/env bash
#
# Integration tests ke liye local test database tayyar karta hai:
#   1. Docker postgres me `applizor_erp_test` database banao (agar pehle se na ho)
#   2. Us par saari Prisma migrations apply karo (`prisma migrate deploy`)
#
# Password env `POSTGRES_PASSWORD` se, warna backend/.env ki DATABASE_URL se
# derive hota hai. Password kabhi print nahi hota.
#
# Usage: bash scripts/test-db-setup.sh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"

POSTGRES_USER="${POSTGRES_USER:-applizor}"
POSTGRES_HOST="${POSTGRES_HOST:-localhost}"
POSTGRES_PORT="${POSTGRES_PORT:-5432}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-applizor-postgres}"
TEST_DB="${TEST_DB:-applizor_erp_test}"

# ── Password resolve (never echo it) ─────────────────────────────────────────
if [ -z "${POSTGRES_PASSWORD:-}" ] && [ -f "$BACKEND_DIR/.env" ]; then
  POSTGRES_PASSWORD="$(grep -m1 '^DATABASE_URL=' "$BACKEND_DIR/.env" \
    | sed -E 's#.*://[^:]+:([^@]+)@.*#\1#')"
fi
if [ -z "${POSTGRES_PASSWORD:-}" ]; then
  echo "❌ POSTGRES_PASSWORD nahi mila (na env me, na backend/.env ki DATABASE_URL me)." >&2
  exit 1
fi

# ── psql runner: container chal raha ho to uske andar, warna host client ─────
if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$POSTGRES_CONTAINER"; then
  psql_run() {
    docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" "$POSTGRES_CONTAINER" \
      psql -U "$POSTGRES_USER" -v ON_ERROR_STOP=1 "$@"
  }
else
  export PGPASSWORD="$POSTGRES_PASSWORD"
  psql_run() {
    psql -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER" -v ON_ERROR_STOP=1 "$@"
  }
fi

# ── 1. Test database create if missing ────────────────────────────────────────
DB_EXISTS="$(psql_run -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$TEST_DB'")"
if [ "$DB_EXISTS" != "1" ]; then
  echo "🛠️  Creating database $TEST_DB..."
  psql_run -d postgres -c "CREATE DATABASE \"$TEST_DB\""
else
  echo "✅ Database $TEST_DB already exists"
fi

# ── 2. Migrations apply ───────────────────────────────────────────────────────
echo "🔄 Applying migrations to $TEST_DB..."
cd "$BACKEND_DIR"
export DATABASE_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT}/${TEST_DB}?schema=public"
npx prisma migrate deploy

# ── 3. Schema reconcile ──────────────────────────────────────────────────────
# Repo ki migrations schema.prisma se peeche hain (kuch columns/models sirf
# `db push` se dev DB me aaye the). Test DB ko generated client ke schema par
# laane ke liye push chalata hai - sirf test database par, koi migration file
# change nahi hoti.
echo "🔄 Reconciling $TEST_DB with schema.prisma..."
npx prisma db push --skip-generate

echo "✅ Test database ready: $TEST_DB"
