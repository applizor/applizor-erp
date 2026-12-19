---
type: Architecture
title: Setup, Architecture & Deployment
description: Stack, ports, env vars, run commands (package.json se verbatim), docker services, request lifecycle, pre-deployment gate.
tags: [setup, architecture, docker, env, deployment, preflight]
timestamp: 2026-12-11T00:00:00Z
---

# Setup & Architecture

## Stack at a Glance

| Layer | Tech | Port/Notes |
|-------|------|------------|
| Frontend | Next.js 14.0.4 (App Router), React 18, axios, Tailwind 3.4 | `localhost:3000`; build me lint/type errors ignore hote hain (`ignoreBuildErrors`) |
| Backend | Express 4 + TypeScript, Prisma 5.22 | `localhost:5000`, API prefix `/api` |
| Database | PostgreSQL (`DATABASE_URL`) | Prisma schema `backend/prisma/schema.prisma` (154 models, 0 enums) |
| PDF | Gotenberg container | Chromium HTML→PDF + LibreOffice DOCX convert; `GOTENBERG_URL` required |
| Queue | Redis + BullMQ (optional) | Bina `REDIS_URL` email inline execute hota hai + 30s sweep |
| Storage | S3-compatible (per-tenant `Company.storageConfig`, warna `AWS_*` env) | Service S3-only hai; local fallback code me nahi |
| Realtime | Socket.IO | Rooms `company:`, `project:`, `user:` |

## Prerequisites

- Node.js (backend `@types/node ^20` hai; repo me koi `engines` pin nahi hai package.json me)
- PostgreSQL reachable (`DATABASE_URL`)
- Gotenberg reachable (`GOTENBERG_URL`, docker network me `http://gotenberg:3000`)
- (Optional) Redis (`REDIS_URL`) — na ho to email inline chalta hai
- S3 credentials per-tenant Settings se, ya `AWS_*` env platform fallback ke liye

## Environment Variables

Backend `.env` / `.env.development` / `.env.production` (`backend/src/config/env.ts` teeno load karta hai). Ready-made templates: root `.env.example`, `backend/.env.example`, `frontend/.env.example` (sirf placeholders, koi secret nahi) — copy karke values bharo; real `.env*` gitignored hain.

**Required (na mile to process exit 1):** `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `GOTENBERG_URL`
⚠️ `GOTENBERG_URL` required list me bhi hai aur default bhi rakha hai (`http://gotenberg:3000`) — default kabhi apply nahi hota kyunki required check pehle exit karta hai.

**Optional / defaults:** `NODE_ENV` (development), `PORT` (5000), `JWT_EXPIRES_IN` (7d), `REDIS_URL` (''), `ENCRYPTION_KEY` ('' — khaali ho to PII encryption plaintext passthrough kar deti hai ⚠️), `BACKEND_URL` (SSO redirect base), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`.

**Service-specific (code me grep-verified):** `MICROSOFT_TENANT_ID`, `MICROSOFT_REFRESH_TOKEN` (email OAuth helper callback isey `.env` me copy karne ko kehta hai), `SMTP_*`/`EMAIL_FROM`/`SUPPORT_EMAIL` (platform email fallback + ticket support mail), gateway env fallback: `RAZORPAY_KEY_ID/SECRET`, `CASHFREE_APP_ID/SECRET_KEY`, `PAYPAL_CLIENT_ID/SECRET`, `TASK_STUCK_REMINDER_DAYS` (default 2). Per-tenant configs env se zyada maayne rakhte hain: `Company.emailConfig`, `paymentConfig`, `storageConfig`, `ssoConfig` (JSON columns) — Settings pages se manage hote hain.

Frontend: `NEXT_PUBLIC_API_URL` (default `http://localhost:5000/api` — `next.config.js` + `lib/api.ts`). Browser side base resolution `lib/utils/url.ts#getBaseUrl()` origin se bhi karta hai.

## Run Commands (package.json se verbatim)

Backend (`backend/package.json`):

```bash
npm run dev            # swagger gen; prisma generate; tsx watch src/server.ts
npm run build          # swagger gen; tsc; swagger.json dist copies
npm start              # node dist/server.js  ⚠️ asal build output dist/src/server.js hai (rootDir ".") — start se pehle verify karo
npm run prisma:generate
npm run prisma:migrate # prisma migrate dev
npm run prisma:studio
npm run seed           # tsx prisma/seed.ts (master seed: lookups, COA templates, statutory rules, platform data)
npm run seed:rules     # tsx prisma/seed-rules.ts (per-country statutory rules: IN/US/GB/AE/SG)
npm run seed:coa       # tsx prisma/seed-coa.ts (per-country COA templates: IN/US/GB/AE/SG)
npm test               # jest (testMatch **/*.test.ts, backend/tests/unit/)
```

Frontend (`frontend/package.json`): `npm run dev` / `build` / `start` / `lint` — sirf chaar scripts hain, test script nahi hai.

Root helper scripts: `setup.sh` (env banao + setup), `develop.sh` (hot-reload dev starter), `run_all.sh` (remote DB backup→restore→migrate→launch master script), `deploy-ubuntu.sh` (fresh Ubuntu deploy), `test-login.sh` / `verify-features.sh` (live API smoke — server chalu ho tabhi).

Seed dhyaan se: `backend/prisma/seed.ts` master seeder hai (admin `admin@applizor.com` / `password123`, company "Applizor Softech LLP", system roles Admin+Super Admin, starter trial subscription, Indian COA + statutory defaults, platform books company). Country-specific setup ke liye do dedicated seeders package.json me wired hain: `npm run seed:coa` (per-country COA templates) aur `npm run seed:rules` (per-country statutory rules). **Non-IN tenants onboard karne se pehle dono chalane padte hain** (ya deploy script me ek baar) kyunki `initializeCompanyDefaults` country ke COA template se accounts aur active `StatutoryRule` rows se salary components banata hai — seed na ho to tenant ko khaali statutory components milte hain. Dono idempotent hain (sirf missing rows insert karte hain). Repo me baaki seed scripts unwired duplicates hain (details backend-map me).

## Ek Tunnel Se Chalana (sirf frontend port forward ho)

Agar sirf port 3000 tunnel/forward ho sakta hai to browser ko backend origin dene ke bajaye Next hi proxy karta hai:

1. `frontend/next.config.js` rewrites: `/api/*` aur `/uploads/*` → `API_PROXY_TARGET` (default `http://localhost:5000`; docker compose me `http://backend:5000`).
2. `frontend/.env` me `NEXT_PUBLIC_API_URL=https://<tunnel-origin>` (bina `/api`) — browser same-origin calls karega, CORS bypass ho jata hai.
3. Frontend restart zaroori (`NEXT_PUBLIC_*` startup par inline hota hai) aur browser hard-reload.
4. ⚠️ Realtime (Socket.IO) is mode me kaam nahi karta (verified: `/socket.io` Next proxy se pass nahi hota) — notifications 30s polling fallback se aati hain. Live socket chahiye to 5000 ka alag tunnel forward karo aur socket URL seedha wahan rakho.
5. Direct backend calls (dusre device, ya CORS issues) ke liye: `FRONTEND_URL=https://<tunnel-origin>` backend env me set karke restart karo (CORS allowlist), aur `NEXT_PUBLIC_API_URL=https://<backend-tunnel>/api`.

## Docker

Compose files: `docker-compose.yml`, `docker-compose.dev.yml`, `docker-compose.prod.yml`.
Services (teesro me verify): `postgres`, `backend`, `frontend`, `gotenberg`, `redis` (+ `postgres_data` volume/network android `applizor-network`; prod me `uploads` volume hai, postgres service prod compose me nahi hai — external DB assumed).

## Request Lifecycle (end to end)

1. Browser: Next page axios call → `lib/api.ts` interceptor `Authorization: Bearer <localStorage token>`.
2. Express: CORS (FRONTEND_URL + localhost:3000/3001) → helmet → rate limiters (`/api/` tenant limiter, login/register auth limiter) → body parsers (50mb) → passport init → `/uploads` static.
3. Route mount (poora map routing-map me) → `authenticate`: JWT verify (`utils/jwt.ts`), User + employee + roles/permissions load, inactive user / suspended company reject (platform admins exempt), AsyncLocalStorage me `{companyId, userId, ip, UA}`.
4. Prisma `$extends` client (`src/prisma/client.ts`): `companyId` wale models par auto-filter, `findUnique→findFirst` rewrite, create par companyId fill, har mutation par redacted AuditLog row, `StatutoryRule`/`Holiday` global rows ka OR-exception.
5. Controller: aksar `PermissionService.hasBasicPermission(user, Module, action)` + scope (`all/owned/added`) — kuch routes par route-level `checkPermission` middleware bhi. Plan gates: `enforcePlanLimit` (employee create, document storage), `requireModule` (projects/crm/payroll/accounting), `requireFeature('whiteLabel')` (payments).
6. Service layer: rules/engines (payroll calc, journal posting, email outbox…), external calls (S3, Gotenberg, gateways, Graph).
7. Response: JSON; sabse last me `errorHandler` (production me bhi raw `err.message` jata hai — stack sirf dev me).

Background: `SchedulerService.init()` server listen se pehle (9 cron jobs, advisory-locked), listen callback me `initEmailQueue()` + `bootstrapAllEmailTemplates()` (unawaited). Socket.IO server `http.createServer(app)` par hi attach hota hai.

Graceful shutdown: SIGTERM/SIGINT → server.close → prisma disconnect → exit; 10s baad forced exit(1). Socket/scheduler/email-queue explicitly close nahi hote.

## Deployment Gate (zaroori)

**New deployment se pehle `bash scripts/preflight.sh` chalana hai.** Gate: backend Jest tests + backend build (tsc) + frontend lint + frontend build + docs link-check, aur (server up ho to) live smoke. Koi bhi step fail = non-zero exit = **deployment blocked**. Server/DB unavailable ho to smoke `SKIP` report hota hai, PASS nahi. Current module-wise pass/fail status `TASK_TRACKER.md` me hai; test cases `test-cases.md` me. Deploy scripts (`deploy-ubuntu.sh`, docker prod) gate ke baad hi chalao.

## Backup & Disaster Recovery

Scripts: `backend/scripts/backup.sh` (DB dump + uploads archive), `restore_db.sh` + `get_remote_backup.sh` (restore), `scripts/restore-drill.sh` (drill), `scripts/install-backup-cron.sh` (scheduled backup + weekly drill).

**Targets:** RPO **24h** (nightly backup), RTO **4h** (proposal: restore + verify + app restart; drill ke actual timing se confirm karna hai).

**Drill record:** 2026-12-18 — `scripts/restore-drill.sh` PASS (checksum OK; restored Company=6 User=31 Payroll=14 = live; scratch DB dropped).

**Backup** (postgres container se, compressed custom format + sha256 checksum):

```bash
DB_CONTAINER=applizor-postgres DB_USER=applizor DB_NAME=applizor_erp bash backend/scripts/backup.sh
# server cron (nightly 02:00):
# 0 2 * * * cd /path/to/applizor-erp && bash backend/scripts/backup.sh >> backups/backup.log 2>&1
```

Env: `BACKUP_DIR` (default `./backups`), `DB_CONTAINER` / `DB_USER` / `DB_NAME`, optional `BACKUP_S3_BUCKET` + `BACKUP_S3_PREFIX` (`aws s3 cp` upload; aws CLI required, warna script fail karta hai). Uploads: `UPLOADS_SOURCE` (volume name ya host path; default backend container ke `/app/uploads` mount se auto-detect), `UPLOADS_BACKUP_S3_PREFIX` (default `uploads-backups`), `BACKUP_SKIP_UPLOADS=1`.

**Scheduled backups:** `bash scripts/install-backup-cron.sh --install` (daily 02:17 backup + Sunday 03:17 restore drill, `# applizor-backup` tagged lines; `--print`/`--remove` bhi). Existing crontab entries untouched rehti hain; server par install karna hai (abhi is machine par install nahi kiya).

**Retention (simple GFS by age):** 0–7 din → sab daily dumps; 7–30 din → har month ka newest; 30–365 din → har year ka newest; 365 din se purane delete. Same tiers `backup_*.dump` aur `uploads_*.tar.gz` dono par (unki `.sha256` files saath delete hoti hain).

**Restore:**

- **Drill (safe, pehle ye chalao):** `bash scripts/restore-drill.sh` → latest `backup_*.dump` ko scratch DB `applizor_erp_restore_drill` me restore karta hai, `Company`/`User`/`Payroll` counts check karta hai, phir scratch DB drop karta hai. Exit code honest: checksum/restore/count fail = non-zero.
- **Local target:** `CONFIRM_RESTORE=1 bash restore_db.sh <target_db> [dump_file]` → checksum verify (agar `.sha256` ho), target ka pre-restore backup `backups/pre_restore_*.dump`, phir drop/recreate + restore. Target DB name required hai (koi default nahi).
- **Remote se fresh dump:** `REMOTE_HOST=user@host REMOTE_KEY=/path/key REMOTE_DB_HOST=<db-ip> PGPASSWORD=<pass> CONFIRM_RESTORE=1 bash get_remote_backup.sh` → dump `backups/remote_db_backup_<ts>.sql` me aata hai, phir local restore. `SSH_STRICT` default `yes`; `SSH_STRICT=no` sirf ephemeral host ke liye. Bina `CONFIRM_RESTORE=1` ke DROP DATABASE kabhi nahi hota.

**Uploads volume:** DB backup user files cover nahi karta, isliye `backup.sh` ab uploads bhi archive karta hai (prod named `uploads` volume ya dev bind path auto-detect; `uploads_<ts>.tar.gz` + sha256 + same retention + optional S3). Offsite ke liye `BACKUP_S3_BUCKET` set karo; volume ka manual sync zaroorat par:

```bash
aws s3 sync /var/lib/docker/volumes/<project>_uploads/_data s3://<bucket>/uploads/ --delete
```

## Load & Performance (A12)

Baseline load script: `scripts/load/k6-baseline.js` (k6 chahiye: `brew install k6` ya `apt install k6`). Ye `/health` + authenticated `/dashboard/summary` par constant-VUs baseline chalata hai; thresholds pehli measured run ke baad tune karo.

```bash
SMOKE_PASSWORD='<dev password>' k6 run scripts/load/k6-baseline.js
# Optional: BASE_URL, SMOKE_EMAIL, VUS, DURATION
```

Frontend performance: Chrome DevTools Lighthouse, ya `npx lighthouse http://localhost:3000 --view` (Chrome required). CI me abhi ye nahi chalta; numbers pehle measure honge phir budgets tay honge.

## Known Setup Gotchas

- **Default seed credentials** (`admin@applizor.com` / seeded default password) sirf local dev ke liye hain. Production deploy se pehle password badalna hamesha zaroori hai; seed scripts env-based override nahi karte (T13 note). DB dumps/backups aur user uploads ab git-tracked nahi hain (unhe local rakho, migrate/restore ke liye `backend/backups` ya S3 use karo).

- `npm start` path mismatch: package `main/start` = `dist/server.js`, lekin `rootDir: "."` ki wajah se output `dist/src/server.js` banta hai.
- Swagger generation fail ho to bhi build "pass" ho jata hai (script `;` se chain hai, exit 0) — runtime par `/api/system/docs` 503 de sakta hai.
- `JWT_SECRET` env na ho to `env.ts` exit karta hai, lekin `utils/jwt.ts` me hardcoded fallback hai — dono jagah dhyaan do.
- Rate limiter tenant key JWT claim `companyId` padhta hai jo token me hota hi nahi (sirf `{userId}` sign hota hai) — buckets effectively per-user hain.
- Frontend build lint/type ignore karta hai — green build ka matlab code sahi hai, ye nahi.
