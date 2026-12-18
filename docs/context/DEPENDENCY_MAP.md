# Dependency Map

Purpose: Critical file chains read from code, so a change to X triggers a check of Y. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

Format: **If you change X, also check Y (why).**

## Backend

- **If you change `backend/prisma/schema.prisma`, also check `backend/prisma/migrations/` and run `npm run prisma:generate`** (generated client types are what 152 files under `backend/src` import via `../prisma/client`; schema without a migration fails `prisma migrate deploy` in CI).
- **If you change `backend/src/prisma/client.ts` (`$extends`), also check every query path that relies on tenant scoping and auto-audit** (this is the only tenant filter — no DB RLS; `findUnique` is rewritten to `findFirst`, create gets `companyId` injected, mutations write `AuditLog`). A `new PrismaClient()` bypasses it: count in `backend/src` is **0** today (grep 2026-12-18) — keep it that way.
- **If you change `backend/src/utils/context.ts` (AsyncLocalStorage shape), also check `backend/src/middleware/auth.ts` (writes it), `backend/src/prisma/client.ts` (reads it), and the 3 other files using `getCompanyIdFromContext`/`getContextStore`** (they all assume `{companyId, userId, ip, userAgent}`).
- **If you change `backend/src/middleware/auth.ts`, also check all controllers consuming `AuthRequest` and the 156 files that import it** (grep `middleware/auth`; exports `authenticate`, `checkPermission`, `authorize`, `combinedAuth`; it in turn depends on `utils/jwt`, prisma client, company context, `role-validation`, `enforcePlanLimit`).
- **If you change `backend/src/utils/jwt.ts` (claims, fingerprint), also check 7 importing files** (`middleware/auth.ts`, `middleware/client.auth.ts`, `socket.ts`, `controllers/auth.controller.ts`, `controllers/sso.controller.ts`, `controllers/client.auth.controller.ts`, `routes/api-workspace.routes.ts`) **and `middleware/rateLimiter.ts`** (verifies with `config.JWT_SECRET` directly). Staff and portal tokens share the same secret; legacy claim-less tokens are accepted.
- **If you change `backend/src/services/posting-account.service.ts` (`POSTING_ROLES`, `getPostingAccount`), also check `services/accounting.service.ts`, `services/payroll-accounting.service.ts`, and the controllers that call it**: `dashboard.controller.ts`, `payroll.controller.ts`, `platform.controller.ts`, `expense.controller.ts`. It backs `PostingAccountMapping` rows and `seedDefaultPostingMappings`; changing roles silently moves journal lines.
- **If you change `backend/src/utils/portal-access.ts` (`PortalActor` = `client` | `client_member`), also check 6 consumers**: `middleware/client.auth.ts`, `controllers/portal.controller.ts`, `portal-team.controller.ts`, `portal-notification.controller.ts`, `portal.task.controller.ts`, `services/api-access.service.ts` (project visibility and API-workspace access both derive from it).
- **If you change `backend/src/config/env.ts` (required vars), also check deploy environments** (`docker-compose.dev.yml`/`.prod.yml` env names, `deploy-ubuntu.sh` generated `.env`, CI server env). Required today: `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `GOTENBERG_URL` (detail `okf/setup-architecture.md`).

## Frontend

- **If you change `frontend/lib/api.ts`, also check the 154 frontend files importing it** (grep `lib/api'`; the axios interceptor attaches the Bearer token and is the single network entry point for nearly all pages).
- **If you change `frontend/app/globals.css` theme tokens or `.ent-*` classes, also check `frontend/tailwind.config.js` and the 201 `.tsx` files using `ent-*` classes** (134 `ent-` occurrences in globals.css; glass tokens in tailwind.config map to CSS variables). One token rename ripples across almost every screen.
- **If you change `frontend/next.config.js` rewrites, also check `docker-compose.dev.yml` (`API_PROXY_TARGET=http://backend:5000`) and tunnel docs** (`/api/*` and `/uploads/*` are proxied; `/socket.io` is not proxied, so realtime needs a separate tunnel or falls back to 30s polling).

## Ops

- **If you change `docker-compose.prod.yml` service/container/image names, also check `.github/workflows/ci.yml`** (deploy script references `gotenberg`/`applizor-gotenberg`, `backend`/`applizor-backend-prod:latest`, `frontend`/`applizor-frontend-prod`) **and `scripts/rollback.sh`** (expects `applizor-backend:previous`).
- **If you change `scripts/rollback.sh` or image tagging in CI, keep them in sync** (CI tags the current backend image as `applizor-backend:previous` before building; rollback retags it to `applizor-backend-prod:latest` and recreates only the backend).
- **If you change `backend/scripts/backup.sh` output naming/format, also check `restore_db.sh`, `get_remote_backup.sh`, and `scripts/restore-drill.sh`** (all consume `backup_<timestamp>.dump` + `.sha256`).
- **If you change `scripts/preflight.sh`, remember it is the deployment gate** (backend Jest, backend build, frontend lint, frontend build, docs link check, optional live health) and `TASK_TRACKER.md` records its status.
