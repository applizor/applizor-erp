# Architecture

Purpose: Layered architecture, request lifecycle and tenancy enforcement. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

## Layers

| Layer | Location | Responsibility |
|-------|----------|----------------|
| UI | `frontend/app/**/page.tsx` (187 pages), `frontend/components` (128 tsx) | Next.js 14 App Router screens; data via `frontend/lib/api.ts` (154 files import it) |
| HTTP API | `backend/src/server.ts` → `backend/src/routes/*.routes.ts` (74 files) | Express 4, port 5000, prefix `/api`; mount order in `okf/routing-map.md` |
| Controllers | `backend/src/controllers/*.controller.ts` (92) | Request validation, permission checks (`checkPermission`, `PermissionService`), plan gates (`requireModule`, `enforcePlanLimit`, `requireFeature`) |
| Services | `backend/src/services/*.service.ts` (45) | Business rules/engines: payroll, accounting, posting, email, PDF, scheduler … |
| Data access | `backend/src/prisma/client.ts` | Shared Prisma client with `$extends` tenant scoping + auto-audit |
| Database | PostgreSQL via Prisma 5.22 | `backend/prisma/schema.prisma` (148 models), 102 migrations |

## Request Lifecycle (end to end)

1. Browser → `frontend/lib/api.ts` axios interceptor attaches `Authorization: Bearer <JWT>` from localStorage.
2. Express middleware order (verified in `backend/src/server.ts`): CORS (`server.ts:35`) → helmet (`:50`) → rate limiters → JSON body parser 50mb (`:60`) → passport (`:76`) → `/uploads` static (`:93`) → route mounts.
3. `authenticate` (`backend/src/middleware/auth.ts`) verifies JWT (`utils/jwt.ts`), loads User + employee + roles/permissions, rejects inactive users/suspended companies, and puts `{companyId, userId, ip, userAgent}` into AsyncLocalStorage.
4. Prisma extension (`backend/src/prisma/client.ts`) reads that context: filters tenant models by `companyId`, rewrites `findUnique`→`findFirst`, injects `companyId` on create, and writes a redacted `AuditLog` row on every mutation. Global `StatutoryRule`/`Holiday` rows get an OR-exception.
5. Controller → service → Prisma → PostgreSQL. Errors end in `middleware/errorHandler.ts` (stack only in dev).

## Company Context & Tenant Scoping

- `backend/src/utils/context.ts:10` — `companyContextStore = new AsyncLocalStorage<CompanyContext>()`.
- `backend/src/middleware/auth.ts` enters the context after JWT verification; the Prisma extension reads it.
- `backend/src/prisma/client.ts:8-11` detects tenant models dynamically (fields containing `companyId`).
- 66 of 148 models declare `companyId` (grep 2026-12-18); enforcement is application-level (Prisma extension), **not** DB RLS.
- All `src` code uses the shared client: `grep -rn 'new PrismaClient()' backend/src` → **0** occurrences (2026-12-18).

## Data Flow

```
Browser (Next.js 14 App Router, :3000)
   │  axios  frontend/lib/api.ts  (Bearer JWT)
   ▼
Next rewrites (/api, /uploads) ── or direct call ──► Express 4 (:5000)
   │  cors → helmet → rate limiters → json(50mb) → passport → /uploads static
   ▼
routes/*.routes.ts  (74 route files; mounts: okf/routing-map.md)
   ▼
authenticate (middleware/auth.ts) ── JWT ──► AsyncLocalStorage { companyId, userId, ip, UA }
   ▼
controllers/*.controller.ts  ── permissions / plan gates
   ▼
services/*.service.ts  ── rules, engines, external calls
   ▼
prisma/client.ts ($extends: companyId filter + auto AuditLog) ──► PostgreSQL
   │
   ├── Socket.IO (backend/src/socket.ts)      ├── Gotenberg (HTML/DOCX → PDF)
   ├── BullMQ + Redis (optional email queue)   └── S3-compatible storage
```

## Side Systems

- **Realtime**: Socket.IO attached to the same HTTP server; handshake JWT auth, rooms `company:/project:/user:` (`backend/src/socket.ts`, detail `okf/modules/platform-services.md`).
- **PDF**: Gotenberg container (`GOTENBERG_URL`) with `pdf.service.ts` + pdf-lib letterhead overlay.
- **Queue**: BullMQ email dispatch when `REDIS_URL` is set; otherwise inline send + 30s sweep.
- **Scheduler**: `SchedulerService.init()` before listen, 9 cron jobs with Postgres advisory locks (`backend/src/services/scheduler.service.ts`, `cron-lock.service.ts`).
- **Storage**: S3-compatible per tenant (`storage.service.ts`); legacy `/uploads` static still served.

## Canonical Links

- Deployment/setup/env detail: [`okf/setup-architecture.md`](../../okf/setup-architecture.md)
- Models, controllers, services map: [`okf/backend-map.md`](../../okf/backend-map.md)
- URL mounts: [`okf/routing-map.md`](../../okf/routing-map.md)
