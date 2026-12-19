#!/usr/bin/env bash
# Applizor ERP - N-1 rollback (backend + frontend images).
#
# Deploy workflow (ci.yml) har deploy se pehle current backend/frontend image ko
# `applizor-backend:previous` / `applizor-frontend:previous` tag karta hai. Ye
# script un tags ko wapas `:latest` bana kar containers recreate karta hai, aur
# frontend rollback par host nginx ke static assets bhi rolled-back image se sync
# karta hai (warna naye assets purane container ke saath mismatch ho jate hain).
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
# Sirf ek service rollback karni ho to:
#   ROLLBACK_BACKEND=0 bash scripts/rollback.sh --local   (sirf frontend)
#   ROLLBACK_FRONTEND=0 bash scripts/rollback.sh --local  (sirf backend)
set -euo pipefail

TARGET_DIR="${TARGET_DIR:-/home/admin/web/iam.applizor.com/public_html}"
ROLLBACK_BACKEND="${ROLLBACK_BACKEND:-1}"
ROLLBACK_FRONTEND="${ROLLBACK_FRONTEND:-1}"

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
    "TARGET_DIR=$(printf '%q' "$TARGET_DIR") ROLLBACK_BACKEND=$(printf '%q' "$ROLLBACK_BACKEND") ROLLBACK_FRONTEND=$(printf '%q' "$ROLLBACK_FRONTEND") bash -s -- --local" < "$0"
  exit 0
fi

# ---- local mode (server par) ----
cd "$TARGET_DIR"

DOCKER=(docker)
SUDO=()
if [ "$(id -u)" -ne 0 ]; then
  DOCKER=(sudo docker)
  SUDO=(sudo)
fi

COMPOSE=("${DOCKER[@]}" compose -f docker-compose.prod.yml)

has_image() {
  "${DOCKER[@]}" image inspect "$1" >/dev/null 2>&1
}

roll_back_backend=0
roll_back_frontend=0
if [ "$ROLLBACK_BACKEND" = "1" ] && has_image applizor-backend:previous; then
  roll_back_backend=1
fi
if [ "$ROLLBACK_FRONTEND" = "1" ] && has_image applizor-frontend:previous; then
  roll_back_frontend=1
fi

if [ "$roll_back_backend" = "0" ] && [ "$roll_back_frontend" = "0" ]; then
  echo "❌ Koi N-1 image nahi mila (applizor-backend:previous / applizor-frontend:previous). Rollback possible nahi." >&2
  exit 1
fi

if [ "$roll_back_backend" = "1" ]; then
  echo "↩️  Rolling back backend: applizor-backend:previous -> applizor-backend-prod:latest"
  "${DOCKER[@]}" tag applizor-backend:previous applizor-backend-prod:latest
  "${COMPOSE[@]}" up -d --no-deps backend

  echo "⏳ Waiting for backend to become ready..."
  for i in $(seq 1 40); do
    if "${COMPOSE[@]}" exec -T backend node -e "process.exit(0)" >/dev/null 2>&1; then
      echo "✅ Backend rolled back and ready (${i}x0.5s)."
      break
    fi
    sleep 0.5
  done
fi

if [ "$roll_back_frontend" = "1" ]; then
  echo "↩️  Rolling back frontend: applizor-frontend:previous -> applizor-frontend-prod:latest"
  "${DOCKER[@]}" tag applizor-frontend:previous applizor-frontend-prod:latest
  "${COMPOSE[@]}" up -d --no-deps frontend

  echo "⏳ Waiting for frontend to become ready..."
  frontend_ready=0
  for i in $(seq 1 40); do
    if curl -s -f http://127.0.0.1:3000 >/dev/null 2>&1; then
      echo "✅ Frontend rolled back and ready (${i}x0.5s)."
      frontend_ready=1
      break
    fi
    sleep 0.5
  done

  # Host nginx ke static assets rolled-back image se sync karo (deploy ka ulta).
  echo "⏳ Syncing static assets from rolled-back frontend image..."
  "${SUDO[@]}" rm -rf "$TARGET_DIR/.next/static" "$TARGET_DIR/_next/static" "$TARGET_DIR/public"
  "${SUDO[@]}" mkdir -p "$TARGET_DIR/.next" "$TARGET_DIR/_next"
  "${DOCKER[@]}" cp applizor-frontend-prod:/app/.next/static "$TARGET_DIR/.next/" || echo "⚠️ static sync retry failed"
  "${DOCKER[@]}" cp applizor-frontend-prod:/app/public "$TARGET_DIR/" || echo "⚠️ public sync retry failed"
  "${SUDO[@]}" cp -r "$TARGET_DIR/.next/static" "$TARGET_DIR/_next/" || true

  if [ "$frontend_ready" = "0" ]; then
    echo "⚠️ Frontend recreate hua lekin health check fail - logs dekho: docker compose -f docker-compose.prod.yml logs frontend" >&2
    exit 1
  fi
fi

echo "✅ Rollback complete."
