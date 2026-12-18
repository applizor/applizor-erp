# Contributing

Thanks for helping improve Applizor ERP. This is a multi-tenant ERP with an
Express + Prisma backend (`backend/`) and a Next.js 14 frontend (`frontend/`).

## Setup

```bash
# backend
cd backend && npm install && npm run prisma:generate && npm run prisma:migrate && npm run seed
npm run dev                    # port 5000

# frontend (new terminal)
cd frontend && npm install && npm run dev   # port 3000

# repo tooling (pre-commit hooks, doc counts) — root only
npm install                    # installs husky + lint-staged, activates hooks
```

Environment variables: `backend/.env` (`DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`,
`GOTENBERG_URL`, …). The full list lives in `okf/setup-architecture.md`.

## Before you start

1. Read `okf/index.md` (project map) and the `okf/modules/*.md` file for the area you touch.
2. Check `TASK_TRACKER.md` / `HANDOFF.md` for current state.
3. Keep changes inside the agreed scope; open an issue for anything larger.

## Code conventions

- Backend: TypeScript, Express routers in `backend/src/routes`, controllers in
  `backend/src/controllers`, business rules in `backend/src/services`. Always use the
  shared Prisma client (`backend/src/prisma/client.ts`) so tenant scoping and audit
  logging apply.
- Frontend: Next.js App Router under `frontend/app`, shared UI in
  `frontend/components`, API clients in `frontend/lib/api`.
- Follow the rules in `.agent/rules/development-rules.md` and `.agent/rules/ui-rules.md`.
- UI copy and screens must follow `DESIGN.md` conventions where applicable.

## Tests

- Backend (required for logic changes): `cd backend && npm test`
- Frontend: `cd frontend && npm run lint && npm run build`
- Full deployment gate: `bash scripts/preflight.sh`

A pull request should not lower existing test coverage or add new lint errors.

## Pre-commit hooks

After `npm install` at the repo root, husky runs on every commit:

- `lint-staged` → ESLint (frontend files)
- `scripts/check-secrets.sh` → blocks staged API keys, private keys and `.env` values

Never bypass with `--no-verify` unless you know exactly why. If the hook flags a
false positive, fix the pattern in `scripts/check-secrets.sh` as part of the same PR.

## Commits and pull requests

- Small, focused commits; present tense messages (`fix payroll LOP rounding`).
- Rebase on `main` before opening a PR.
- Fill in the PR template: what changed, why, how it was tested.
- Link the related issue or task id.
- One approval plus a passing CI run before merge.

## Documentation

- Counts in `README.md` / `AGENTS.md` / `okf/` / `docs/context/` come from
  `bash scripts/doc-counts.sh` — re-run it and update the docs when your change
  moves a count.
- Run `python3 scripts/check-doc-links.py .` after touching Markdown files.
- Update `PROGRESS.md` / `CHANGELOG.md` for significant work.

## License

Contributions are accepted under the repository license (ISC, see `LICENSE`).
