# Testing

Purpose: Test commands, frameworks, current counts and known warnings. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

Canonical test-case catalog and pass criteria: [`okf/test-cases.md`](../../okf/test-cases.md). Live gate status: [`TASK_TRACKER.md`](../../TASK_TRACKER.md).

## Frameworks

| Side | Framework | Evidence |
|------|-----------|----------|
| Backend | Jest 30 + ts-jest, supertest | `backend/package.json` (`jest ^30.2.0`, `ts-jest ^29.4.6`, `supertest ^7.2.2`); `jest.config` preset `ts-jest`, `testMatch: ['**/*.test.ts']` |
| Frontend | **None** — ESLint only | `frontend/package.json` has no test script; `find frontend -name '*.test.*'` → **0** files |

Backend test files: **209** (`find backend -name '*.test.ts' -not -path '*/node_modules/*' | wc -l`). Layout: `backend/tests/unit/{controllers,services,portal,utils,m365,api-workspace,middleware,sso,schema,socket,...}` plus `backend/tests/helpers` and `setup-env.ts`.

## Commands

```bash
# Full backend suite
cd backend && npx jest

# Targeted file / folder
cd backend && npx jest tests/unit/services/payroll.service.test.ts
cd backend && npx jest tests/unit/portal

# Deployment gate (backend jest + backend build + FE lint + FE build + docs links + live health if up)
bash scripts/preflight.sh

# Frontend checks
cd frontend && npm run lint && npm run build
```

## Counts

| Evidence | Value | Label |
|----------|-------|-------|
| Test files on disk | 209 backend / 0 frontend | measured this session |
| Last recorded full gate (TASK_TRACKER, 2026-12-17) | **179 suites passed / 1285 tests passed** (180 total; 1 suite load-fail `password-policy.test.ts` missing `@/utils/password-policy`) | **NOT re-run this session** |
| Audit research run (docs/audit/2026-12-18 task list) | **207 suites / 1479 tests PASS** at research time | **NOT re-run this session** |

Do numbers differ? Suite count grew between snapshots; always trust the latest actual run output over any doc.

## Known Warnings / Limits

- Frontend lint: **0 errors, 151 warnings**, all `exhaustive-deps` (`rules-of-hooks` 0 as of 2026-12-17) — `TASK_TRACKER.md`.
- Frontend build ignores lint/type errors (`ignoreBuildErrors` / `ignoreDuringBuilds`), so a green FE build is not proof of correctness (`okf/setup-architecture.md`).
- No integration/e2e layer: Prisma-touching backend tests are mocked (audit: 181/181), no real-Postgres tests, no Playwright/e2e (backlog items B1/B2 in `docs/audit/2026-12-18-improvement-task-list.md`).
- Smoke tier needs a live server; if it is down, preflight prints **SKIP** (not PASS).
