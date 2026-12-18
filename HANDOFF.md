# Handoff — Applizor ERP (2026-12-11)

Nayi session/agent ke liye ye file pehle padho. Detail ke liye `okf/index.md` se module file kholo; task-wise routing root `AGENTS.md` me hai.

- **Latest (2026-12-18):** Backup & DR hardening — `backend/scripts/backup.sh` env-driven (custom-format dump + sha256 + 7/30/365 retention + optional S3), `restore_db.sh`/`get_remote_backup.sh` guarded (`CONFIRM_RESTORE=1`), naya `scripts/restore-drill.sh`; RPO 24h / RTO 4h proposal `okf/setup-architecture.md` ke "Backup & Disaster Recovery" section me.

## Abhi Kya Hua (2026-12-11 Documentation Setup)

1. **Code sync**: `main` = `origin/main` @ `7dff1f4`, pehle se up-to-date tha.
2. **Exploration**: poora project 9 parallel explorers se line-by-line padha gaya (backend core, DB schema, HRMS, Payroll+Accounting, CRM+Projects, Recruitment+LMS+Docs, Auth/Platform, shared services, frontend shell). Merged facts `.agent/recon-inventory.md` me hain (temp file — fresh docs banne ke baad ye absorb ho chuki hai, zaroorat pade to git/ye file dekho).
3. **Purani docs delete**: purane `okf/` (18 files), `docs/*.md` (12), `.agent/rules` duplicates, `PROJECT_DETAILS.md` delete. Binary docs (4 docx blueprints + letterhead pdf + db_backup.sql) **`archive/`** me move kar diye — kuch khoya nahi hai.
4. **Fresh single-source docs** banayi gayi hain:
   - `okf/index.md` (master map), `setup-architecture.md`, `routing-map.md`, `backend-map.md`, `frontend-map.md`, `test-cases.md`
   - `okf/modules/` me **14 module files** (auth-rbac, platform-saas, settings, hrms, payroll, accounting, crm-sales, projects-tasks, recruitment, lms, documents, helpdesk, portal-public, platform-services) — har ek me Purpose/Frontend/Backend/Models/Permissions/Flows/Gotchas.
   - Root `AGENTS.md` fresh routing table ke saath, `README.md` short fresh version.
   - `.agent/rules/` me sirf 3 files: development-rules, ui-rules, agent-rules. `.agent/subagents.md` sub-agent routing ke liye.
5. **Tests**: backend Jest me **23 naye characterization tests** add hue (`formula-evaluator`, `payroll-attendance-stats`, `attendance-security`, `roster-validator`, `http` — sab PASS). Ek purane test suite ka mock fix hua (payroll PF/ESI tests statutoryConfig mock missing tha — production code ko haath nahi lagaya gaya sirf test mock fix).
6. **Pre-deployment gate**: `scripts/preflight.sh` + `scripts/check-doc-links.py` banaye gaye. Rule: sab working modules PASS hue bina deployment nahi. `TASK_TRACKER.md` me live status hai (abhi Deploy Ready: NO — manual/smoke TCs baaki hain).

**Production code me is setup me koi behavior change nahi hua** — sirf docs, tests (backend/tests/**), scripts (scripts/**), aur test mock fix. `backend/src`, `frontend/app` aur `backend/prisma` untouched hain (git status se verify kar sakte ho). Ek hi exception: `frontend/package-lock.json` me `npm install` se +8 lines aayi hain (recharts ke liye redux 5 sub-dependency normalization; `styled-jsx` pehle se lockfile me tha, sirf local `node_modules` me missing tha jise install ne restore kiya).

## Abhi Kya Pending Hai

- **Manual/Smoke test cases** (`okf/test-cases.md`) execute karke `TASK_TRACKER.md` me record karna baaki hai — khaas karke server chala kar smoke tier (verify-features.sh), Gotenberg-dependent PDF flows, aur har module ki browser checklist.
- ~~Frontend ESLint config missing~~ — resolved (`.eslintrc.json`): 2026-12-17 `npm run lint` exit 0, 0 errors, 151 warnings (sab `exhaustive-deps`; `rules-of-hooks` 0).
- **Known code issues** (documentation me documented, fix nahi hue): tracker ki "Known Issues" list dekho. 2026-12 me fix ho chuke: PT wiring, tax-declaration approval, contract PDF auth, invoice by-id public, quotation reminder casing, socket auth, `updateUser` company scope. Abhi bhi broken (verified): settings users page `/users` endpoint, documents hub `POST /documents` route. Baaki risk items tracker me hain.
- **Commits**: is setup ke changes abhi **uncommitted** hain (docs deleted/moved/created + tests + scripts). User confirmation ke baad hi commit karo.
- `.agent/recon-inventory.md` aur `.superpowers/` ledger scratch files hain — kaam khatm hone par cleanup user se poochh kar karo.

## Chalane Ke Liye (short)

```bash
bash scripts/preflight.sh          # deployment gate — pehle ye, hamesha
cd backend && npm run dev          # port 5000 (env: DATABASE_URL, JWT_SECRET, FRONTEND_URL, GOTENBERG_URL required)
cd frontend && npm run dev         # port 3000
```

Seed admin `admin@applizor.com` / `password123` (wired seeder) — production se pehle badlo. Poori detail `okf/setup-architecture.md` me.

## Nayi Session Me Pehle Kya Karo

1. `AGENTS.md` ki routing table se task ki module file padho.
2. Kaam kode se pehle us module ke **Gotchas** poore padho — is repo me kuch integrations dheere se toote hue hain (PT, tax approval, exit dual flows, FE↔BE broken contracts ki list har module me hai).
3. Changing facts (counts, routes, models) hamesha code se verify karo; docs update karte waqt `TASK_TRACKER.md` + `CHANGELOG.md` bhi update karo.
4. Deploy se pehle: `bash scripts/preflight.sh` PASS + smoke/manual TCs tracker me Pass — warna deploy rukna chahiye.

## Files Jo Abhi Dirty/Uncommitted Honge (expected)

Deleted: purane `okf/**`, `docs/*.md`, `.agent/rules/**` (purane), `PROJECT_DETAILS.md` · Moved: `archive/*` (6 files) · Created/modified: `okf/**` (nayi), `.agent/rules/*` (3 nayi), `.agent/subagents.md`, `AGENTS.md`, `README.md`, `HANDOFF.md`, `CHANGELOG.md`, `TASK_TRACKER.md`, `scripts/preflight.sh`, `scripts/check-doc-links.py`, `backend/tests/unit/**` (naye tests + 1 mock fix). Pehle se maujood untracked files (test screenshots, backend/scripts scratch js, `.playwright-mcp/`) is setup se pehle se the — inhe haath mat lagao bina puche.

## Secret Rotation (2026-12-18, ops-safety batch)

- Purana DB password `applizor123` aur JWT fallback (`your-super-secret-jwt-key-change-in-production`) pehle tracked files me commit ho chuke the — inhe **compromised** maano aur rotate karo:
  - **DB**: `ALTER USER applizor WITH PASSWORD '<naya>';` (ya naya user), phir `POSTGRES_PASSWORD` / `DB_PASSWORD` / `DATABASE_URL` (aur `backend/.env*`) update karke stack restart karo.
  - **JWT**: naya secret `openssl rand -hex 48` se banao aur `JWT_SECRET` update karo. Isse saare purane tokens invalid ho jayenge (sabko re-login) — planned window me karo.
- Naya setup: `bash setup.sh` ab secrets generate karta hai (root `.env` + `backend/.env`, dono gitignored). Dev compose ke liye `POSTGRES_PASSWORD` required hai; prod me `DB_PASSWORD` aur baaki secrets server environment se aate hain.
