# Deployment & DevOps

Purpose: Actual CI/CD flow, deploy scripts, prod compose and backup/DR posture. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

Sources read this session: `.github/workflows/ci.yml`, `deploy-ubuntu.sh`, `docker-compose.prod.yml`, `scripts/rollback.sh`, `scripts/restore-drill.sh`, `backend/scripts/backup.sh`, `okf/setup-architecture.md`.

## CI/CD (`.github/workflows/ci.yml`)

- **Trigger**: push to `main` only + `workflow_dispatch` (no PR workflow).
- **Concurrency**: group `deploy-${{ github.ref }}`, `cancel-in-progress: false` (an in-flight deploy is never cancelled).
- **Quality jobs (run before deploy)**:
  - `backend-quality`: Node 22, `npm ci`, `npx tsc --noEmit`, `npx jest --ci`.
  - `frontend-quality`: Node 22, `npm ci`, `npm run lint`, `npm run build` (with `NEXT_PUBLIC_API_URL` set as env name).
  - `docker-build`: only validates `docker-compose.prod.yml` (`docker compose config --no-interpolate --no-env-resolution -q`), does not build images.
- **Deploy job** (`needs: [backend-quality, frontend-quality, docker-build]`, via `appleboy/ssh-action`, 25m timeout, server script `set -euo pipefail`):
  1. `git fetch origin main` + `git reset --hard origin/main` in `/home/admin/web/iam.applizor.com/public_html`.
  2. Ensure 2GB swapfile (build OOM guard).
  3. Start `gotenberg` and wait for healthy; **if not healthy it only prints a warning** (non-fatal).
  4. Retain N-1 backend image: tag current `applizor-backend-prod:latest` as `applizor-backend:previous`.
  5. Build + recreate backend (`up -d --no-deps backend`), wait loop (non-fatal on timeout).
  6. **Pre-deploy DB backup**: `pg_dump "$DATABASE_URL" | gzip` to `backups/predeploy_<ts>.sql.gz`; **dump failure aborts the deploy**. If `pg_dump` is not installed on the server it prints a warning and **SKIPS** the backup.
  7. `npx prisma migrate deploy` — **hard fail** (`set -e`; no `|| true`), then seed agent roles (non-critical, `|| echo`).
  8. Build + recreate frontend, wait loop (non-fatal), copy `.next/static` and `public` into the host directory for nginx (`|| echo` fallbacks), chown/chmod.
  9. Prints rollback hint: `sudo bash scripts/rollback.sh --local`.
- **Rollback**: `scripts/rollback.sh` retags `applizor-backend:previous` → `applizor-backend-prod:latest` and recreates **backend only** (frontend image is not tagged/rolled back — noted in the script header). Remote mode uses `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_KEY`, optional `SSH_PORT`, `TARGET_DIR`.

## deploy-ubuntu.sh (fresh Ubuntu host)

Installs git + Docker/Compose, creates `backend/.env`/`frontend/.env` if missing (no default DB password: `POSTGRES_PASSWORD` required; random `JWT_SECRET` generated), `docker compose -f docker-compose.prod.yml up -d --build`, waits for backend readiness (30 retries), runs `prisma generate` + `prisma migrate deploy`, seeds with `SEED_ADMIN_PASSWORD` (random if unset), and overwrites the seeded admin password once if it is still the default. Ends by asking you to set real secrets/URLs and restart.

## docker-compose.prod.yml (services verified)

| Service | Container / image | Notes |
|---------|-------------------|-------|
| `backend` | `applizor-backend-prod` / `applizor-backend-prod:latest` | `env_file: ./backend/.env.production`; `API_PORT`→5000; `uploads` volume |
| `gotenberg` | `applizor-gotenberg` / `gotenberg/gotenberg:8` | 8000→3000; healthcheck; CPU/memory limits |
| `frontend` | `applizor-frontend-prod` / `applizor-frontend-prod:latest` | `APP_PORT`→3000; build arg `NEXT_PUBLIC_API_URL` from `API_URL` |

No `postgres` service in prod compose — database is external (deploy script comment states this).

## Environment Variable Names (names only; values never in docs)

- Backend required: `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `GOTENBERG_URL`.
- Backend optional/common: `NODE_ENV`, `PORT`, `JWT_EXPIRES_IN`, `REDIS_URL`, `ENCRYPTION_KEY`, `BACKEND_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `MICROSOFT_TENANT_ID`, `MICROSOFT_REFRESH_TOKEN`, `SMTP_*`, `EMAIL_FROM`, `SUPPORT_EMAIL`, `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET`, `CASHFREE_APP_ID`/`CASHFREE_SECRET_KEY`, `PAYPAL_CLIENT_ID`/`PAYPAL_CLIENT_SECRET`, `TASK_STUCK_REMINDER_DAYS`, `AWS_*` storage fallback.
- Frontend: `NEXT_PUBLIC_API_URL`, `API_PROXY_TARGET` (dev/tunnel rewrites).
- Compose: `DATABASE_URL`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`, `API_PORT`, `API_URL`, `APP_PORT`.
- Deploy/CI: `POSTGRES_PASSWORD`, `SEED_ADMIN_PASSWORD`, `ADMIN_PASSWORD` (inline check), `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_KEY`, `SSH_PORT`, `TARGET_DIR`; GitHub secrets `APPLIZOR_IP`, `APPLIZOR_USERNAME`, `APPLIZOR_PEM_KEY`, `GITHUB_TOKEN`.
- Backup: `BACKUP_DIR`, `DB_CONTAINER`, `DB_USER`, `DB_NAME`, `BACKUP_S3_BUCKET`, `BACKUP_S3_PREFIX`, `SCRATCH_DB`.

Per-tenant configs live in `Company.emailConfig/paymentConfig/storageConfig/ssoConfig` (Settings UI), not env.

## Backups & Disaster Recovery

- **Backup**: `backend/scripts/backup.sh` → `pg_dump -Fc` custom dump `backup_<timestamp>.dump` + `.sha256`, GFS retention (daily 0–7d, monthly 7–30d, yearly 30–365d, delete >365d), optional S3 upload.
- **Restore**: `restore_db.sh` (checksum verify, pre-restore backup, drop/recreate with `CONFIRM_RESTORE=1`), `get_remote_backup.sh` (pull remote dump), `scripts/restore-drill.sh` (restore latest dump into scratch DB, sanity counts, drop scratch; honest exit code).
- **Targets (proposal)**: RPO **24h** (nightly backup), RTO **4h** (restore + verify + app restart) — confirmed by drill timing, per `okf/setup-architecture.md`.
- **Uploads**: DB backup does not cover the `uploads` volume; sync it to S3 separately.

## Caveats (verified in files)

- `pg_dump` missing on the server silently turns the pre-deploy backup into a warning + SKIP (CI).
- Health waits are best-effort: gotenberg warns, backend/frontend loops proceed after ~20s even if not ready (CI). Deploy can finish "successful" with an unhealthy service.
- Rollback covers backend image only; frontend has no N-1 tag.
- No postgres service in prod compose; DB availability is external to the deploy.
- No scheduled backup cron is checked into the deploy pipeline itself; configure it on the host (cron example in `okf/setup-architecture.md`). Backlog A3 tracks this gap (`docs/audit/2026-12-18-improvement-task-list.md`).
