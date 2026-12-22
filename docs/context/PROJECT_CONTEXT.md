# Project Context

Purpose: Product identity, stack, repo layout and run commands. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

## Product

Applizor ERP is a multi-tenant enterprise ERP: HRMS, Payroll, Accounting, CRM/Sales, Projects, Recruitment, LMS, Documents, Helpdesk, client Portal and Platform SaaS in one codebase. Each tenant is a `Company` row and tenant data is scoped by `companyId`.

Canonical descriptions: [`README.md`](../../README.md) · [`okf/index.md`](../../okf/index.md)

## Stack (this session's counts/versions)

| Layer | Tech | Version / note |
|-------|------|----------------|
| Backend | Express + TypeScript | `express ^4.18.2`, `typescript ^5.3.3`, port 5000 |
| ORM / DB | Prisma + PostgreSQL | `@prisma/client ^5.22.0`, `prisma ^5.22.0` |
| Frontend | Next.js App Router + React | `next ^14.2.35`, `react ^18.2.0`, port 3000 |
| Styling | Tailwind CSS | `tailwindcss ^3.4.0` |
| Realtime | Socket.IO | `socket.io ^4.8.3` (client `socket.io-client ^4.8.3`) |
| Queue | BullMQ + Redis (optional) | `bullmq ^5.79.2`, `ioredis ^5.11.1` |
| PDF | Gotenberg | Chromium HTML→PDF + LibreOffice DOCX |
| Storage | S3-compatible | per-tenant config or platform env |
| Runtime | Node.js | local `node --version` → **v22.23.2**; CI uses node 22 |
| Package versions | `backend/package.json`, `frontend/package.json` | both apps `1.0.0` |

## Repo Counts (commands run 2026-12-18 in this session)

| Item | Command | Result |
|------|---------|--------|
| Prisma models | `grep -c '^model ' backend/prisma/schema.prisma` | **148** |
| Prisma enums | `grep -c '^enum ' backend/prisma/schema.prisma` | 0 |
| Migrations | `ls -d backend/prisma/migrations/*/ \| wc -l` | **110** |
| Backend route files | `ls backend/src/routes/*.ts \| wc -l` | **74** |
| Backend controllers | `ls backend/src/controllers/*.ts \| wc -l` | **92** |
| Backend services | `ls backend/src/services/*.ts \| wc -l` | **45** |
| Frontend pages | `find frontend/app -name 'page.tsx' \| wc -l` | **187** |
| Frontend components | `find frontend/components -name '*.tsx' \| wc -l` | **128** |
| Backend test files | `find backend -name '*.test.ts' -not -path '*/node_modules/*' \| wc -l` | **227** |
| Frontend test files | `find frontend -name '*.test.*' -not -path '*/node_modules/*' \| wc -l` | **0** |

Older numbers in `README.md` / `AGENTS.md` / `okf/index.md` were snapshots from their own dates; all were refreshed 2026-12-18. Canonical source for future refreshes: `scripts/doc-counts.sh`.

## Folder Map

```
applizor-erp/
├── backend/                  Express API (port 5000)
│   ├── prisma/               schema.prisma (161 models) · migrations/ (110) · seeds
│   ├── scripts/              backup.sh + maintenance/debug scripts
│   └── src/                  server.ts · socket.ts
│       ├── routes/           80 route files (mount order: okf/routing-map.md)
│       ├── controllers/      100 controllers
│       ├── services/         54 services (business rules/engines)
│       ├── middleware/       auth.ts · client.auth.ts · rateLimiter · enforcePlanLimit …
│       ├── utils/            context.ts · jwt.ts · portal-access.ts · fiscal-year.ts …
│       ├── prisma/           client.ts (tenant-scoping $extends)
│       └── config/           env.ts
├── frontend/                 Next.js 14 App Router (port 3000)
│   ├── app/                  187 page.tsx routes + globals.css
│   ├── components/           128 .tsx components
│   ├── lib/                  api.ts · api/ modules · format.ts · query-client.ts …
│   ├── context/              auth/theme providers
│   ├── hooks/
│   └── middleware.ts         host-based routing
├── okf/                      Knowledge bundle: index + maps + 15 module files
├── docs/                     audit/ · context/ (this set) · superpowers/
├── scripts/                  preflight.sh · rollback.sh · restore-drill.sh · check-doc-links.py
├── .github/workflows/ci.yml  main-only quality + deploy pipeline
├── deploy-ubuntu.sh          fresh Ubuntu deploy
├── docker-compose.yml · docker-compose.dev.yml · docker-compose.prod.yml
├── okf/, archive/            knowledge docs; old binary blueprints
└── README.md · AGENTS.md · CHANGELOG.md · TASK_TRACKER.md · HANDOFF.md · PROGRESS.md
```

## How To Run

Docker dev stack (`docker-compose.dev.yml` services verified: `postgres`, `backend`, `frontend`, `gotenberg`, `redis`):

```bash
docker compose -f docker-compose.dev.yml up --build
# backend http://localhost:5000 · frontend http://localhost:3000 · postgres 5432 · redis 6379
```

Manual dev (README quick start):

```bash
# backend/.env me ye NAAM set karo (values repo me kabhi nahi): DATABASE_URL, JWT_SECRET, FRONTEND_URL, GOTENBERG_URL
cd backend && npm install && npm run prisma:generate && npm run prisma:migrate && npm run seed && npm run dev
cd frontend && npm install && npm run dev   # NEXT_PUBLIC_API_URL
```

Before any deployment: `bash scripts/preflight.sh`. Full env/run/deploy detail: [`okf/setup-architecture.md`](../../okf/setup-architecture.md).

## Canonical Links

- Product + module map: [`okf/index.md`](../../okf/index.md)
- Run / env / deploy: [`okf/setup-architecture.md`](../../okf/setup-architecture.md)
- Repo quick start: [`README.md`](../../README.md)
