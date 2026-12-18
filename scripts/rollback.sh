#!/usr/bin/env bash
# Applizor ERP - backend rollback (N-1 image).
#
# Deploy workflow (ci.yml) har deploy se pehle current backend image ko
# `applizor-backend:previous` tag karta hai. Ye script us tag ko wapas
# `applizor-backend-prod:latest` bana kar backend container recreate karta hai.
#
# Usage (workstation se, repo root se):
#   DEPLOY_HOST=1.2.3.4 DEPLOY_USER=admin DEPLOY_KEY=~/.ssh/applizor.pem bash scripts/rollback.sh
#
# Env vars (remote mode):
#   DEPLOY_HOST  server IP/host (required)
#   DEPLOY_USER  ssh user (required)
#   DEPLOY_KEY   ssh private key path (required)
#   SSH_PORT     default 22
#   TARGET_DIR   server checkout, default /home/admin/web/iam.applizor.com/public_html
#
# Server par directly:
#   sudo bash scripts/rollback.sh --local
#
# Note: rollback abhi sirf backend image ko cover karta hai (frontend image tag nahi hoti).
set -euo pipefail

TARGET_DIR="${TARGET_DIR:-/home/admin/web/iam.applizor.com/public_html}"

# ---- remote mode: ssh ke through server par yehi script --local ke saath chalao ----
if [ "${1:-}" != "--local" ]; then
  : "${DEPLOY_HOST:?DEPLOY_HOST set karo (remote rollback ke liye)}"
  : "${DEPLOY_USER:?DEPLOY_USER set karo (remote rollback ke liye)}"
  : "${DEPLOY_KEY:?DEPLOY_KEY set karo (ssh private key path)}"
  SSH_PORT="${SSH_PORT:-22}"
  DEPLOY_KEY="${DEPLOY_KEY/#\~/$HOME}"

  echo "🔁 Connecting to ${DEPLOY_USER}@${DEPLOY_HOST}:${SSH_PORT} ..."
  ssh -i "$DEPLOY_KEY" -p "$SSH_PORT" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 \
    "${DEPLOY_USER}@${DEPLOY_HOST}" \
    "TARGET_DIR=$(printf '%q' "$TARGET_DIR") bash -s -- --local" < "$0"
  exit 0
fi

# ---- local mode (server par) ----
cd "$TARGET_DIR"

DOCKER=(docker)
if [ "$(id -u)" -ne 0 ]; then
  DOCKER=(sudo docker)
fi

COMPOSE=("${DOCKER[@]}" compose -f docker-compose.prod.yml)

if ! "${DOCKER[@]}" image inspect applizor-backend:previous >/dev/null 2>&1; then
  echo "❌ applizor-backend:previous image nahi mila - rollback ke liye koi N-1 image nahi hai." >&2
  exit 1
fi

echo "↩️  Rolling back backend: applizor-backend:previous -> applizor-backend-prod:latest"
"${DOCKER[@]}" tag applizor-backend:previous applizor-backend-prod:latest
"${COMPOSE[@]}" up -d --no-deps backend

echo "⏳ Waiting for backend to become ready..."
for i in $(seq 1 40); do
  if "${COMPOSE[@]}" exec -T backend node -e "process.exit(0)" >/dev/null 2>&1; then
    echo "✅ Backend rolled back and ready (${i}x0.5s)."
    exit 0
  fi
  sleep 0.5
done

echo "⚠️ Backend recreate hua lekin health check fail - logs dekho: docker compose -f docker-compose.prod.yml logs backend" >&2
exit 1
