# Applizor ERP

Multi-tenant ERP — HRMS, Payroll, Accounting, CRM/Sales, Projects, Recruitment, LMS, Documents,
Helpdesk, client Portal aur Platform SaaS ek hi codebase me.

- **Backend**: Express 4 + TypeScript + Prisma 5.22 + PostgreSQL — port 5000 (68 route files, 123 models)
- **Frontend**: Next.js 14 App Router + React 18 — port 3000 (167 pages)
- **PDF**: Gotenberg (Chromium + LibreOffice) · **Queue**: BullMQ/Redis (optional, inline fallback) · **Storage**: S3

## Quick Start

```bash
# 1. Env banao: backend/.env me DATABASE_URL, JWT_SECRET, FRONTEND_URL, GOTENBERG_URL zaroor set karo
#    (poori list okf/setup-architecture.md me)

# 2. Database + seed (pehli baar)
cd backend && npm install && npm run prisma:generate && npm run prisma:migrate && npm run seed

# 3. Backend + frontend
npm run dev            # backend (port 5000) — dusre terminal me:
cd ../frontend && npm install && npm run dev   # port 3000
```

Seed admin: `admin@applizor.com` / `password123` — **production se pehle password badlo.**
Docker alternative: `docker-compose.yml` / `.dev.yml` (postgres, backend, frontend, gotenberg, redis).

## Deployment Se Pehle (zaroori)

```bash
bash scripts/preflight.sh   # backend tests + builds + frontend lint/build + docs check
```

Gate fail ho to deployment nahi hoti. Module-wise status `TASK_TRACKER.md` me, test cases `okf/test-cases.md` me.

## Documentation Map

| Kahan se shuru karo | File |
|-------------------|------|
| Project ka poora map (har module kya hai) | [`okf/index.md`](okf/index.md) |
| Chalana, env, deploy | [`okf/setup-architecture.md`](okf/setup-architecture.md) |
| Kaunsa URL kahan jata hai | [`okf/routing-map.md`](okf/routing-map.md) |
| DB models / services | [`okf/backend-map.md`](okf/backend-map.md) |
| Pages / components / API libs | [`okf/frontend-map.md`](okf/frontend-map.md) |
| Ek module ki gehri detail | `okf/modules/*.md` (hrms, payroll, accounting, crm-sales, projects-tasks, recruitment, lms, documents, helpdesk, auth-rbac, platform-saas, settings, portal-public, platform-services) |
| Test cases + pass criteria | [`okf/test-cases.md`](okf/test-cases.md) |
| Task status / deploy-ready? | [`TASK_TRACKER.md`](TASK_TRACKER.md) |
| Current state / handoff | [`HANDOFF.md`](HANDOFF.md) |
| Change history | [`CHANGELOG.md`](CHANGELOG.md) |

AI agents ke liye: root **`AGENTS.md`** routing table follow karo. Dev/UI/agent rules `.agent/rules/` me, sub-agent routing `.agent/subagents.md` me.

Purane blueprint documents (docx/pdf/sql) `archive/` folder me archived hain. Design/plan record `docs/superpowers/` me hai.
