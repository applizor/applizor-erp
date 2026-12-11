# Changelog

## 2026-12-11 — Documentation Overhaul + Test Gate Setup

Poori documentation naye sirse, code se verified karke banayi gayi. **Production code behavior me koi change nahi** (sirf docs, backend tests, aur scripts add/fix hue).

### Added
- `okf/` fresh knowledge bundle: `index.md` (master module map), `setup-architecture.md`, `routing-map.md`, `backend-map.md`, `frontend-map.md`, `test-cases.md`.
- `okf/modules/` — 14 module files (auth-rbac, platform-saas, settings, hrms, payroll, accounting, crm-sales, projects-tasks, recruitment, lms, documents, helpdesk, portal-public, platform-services), har ek me purpose, frontend pages, backend routes/controllers/services, models, permissions, flows, gotchas.
- `.agent/rules/` saaf rules: `development-rules.md`, `ui-rules.md`, `agent-rules.md`.
- `.agent/subagents.md` — sub-agent routing system (kaunsa kaam kaun sa agent/skill kare).
- `TASK_TRACKER.md` — setup tasks + module-wise test status + deploy-ready summary.
- `HANDOFF.md` — nayi session ke liye current state/pending/gotchas.
- `scripts/preflight.sh` — pre-deployment gate (backend tests + builds + frontend lint/build + docs link check + live health smoke). Koi step fail = exit 1 = deployment blocked.
- `scripts/check-doc-links.py` — saare markdown relative links verify karta hai.
- Backend characterization tests (+23 PASS): `formula-evaluator.test.ts` (5), `payroll-attendance-stats.test.ts` (4), `attendance-security.test.ts` (7), `roster-validator.test.ts` (2), `http.test.ts` (5). Kul backend Jest ab 8 suites / 33 tests.

### Changed
- Root `AGENTS.md` fresh routing table ke saath rewrite kiya gaya (task → pehle kaunsi okf file padho).
- `README.md` short fresh version (quick start + docs map + gate warning ke saath).
- `backend/tests/unit/services/payroll.service.test.ts`: statutoryConfig mock me toggles ON kiya gaya — pehle 3 PF/ESI tests isiliye fail ho rahe the (`pfEnabled` undefined → deductions delete). Assertions unchanged, ab 5/5 PASS.

### Removed (archive/deleted — git history se recoverable)
- Purana `okf/` bundle (18 files — numbers purane the: 119 models likha tha, asal 123 hain).
- `docs/*.md` (12 files — RULEBOOK, MIGRATION_RULES, UI spec, headers standard, permission how-to aadi; useful rules ka verified hissa naye `.agent/rules/` aur module files me dobara likha gaya hai).
- `.agent/rules/` ki 10 duplicate copies + `.agent/rules.md`, `.agent/workflow.md`.
- `PROJECT_DETAILS.md`.
- Binary docs delete nahi hue — `archive/` me move hue: 4 blueprint `.docx` (Accounting GST, Full ERP, HRMS SRS, Letterhead), 1 letterhead `.pdf`, `db_backup.sql`.

### Known Issues Discovered (code me, is change me fix nahi hue — module Gotchas me detail)
- Payroll PT wiring tooti hui (config ptSlabs calc tak nahi pahunchta; seeded slabData object-form vs rule service array-form).
- Tax-declaration `approved` status kabhi set nahi hota → TDS default regime risk.
- Bina auth endpoints: contract PDF (`/api/contracts/:id/pdf`), invoice by-id public, socket rooms.
- FE↔BE broken contracts: documents hub save route, settings users page, tickets/sales libs ke galat endpoints, payroll `/structures`, tax-review shadowed route, bulk-import template URL, profile save.
- Do exit flows `ExitDetail` unique par takrate hain; sales `updateProgress` stub hai; resume parse/mock email placeholders hain.

### Verification (is change ke saath run kiye gaye)
- Recon counts shell se: routes 68, controllers 81, services 33, models 123, enums 0, pages 167, components 101, migrations 71.
- Naye Jest tests: 23/23 PASS (5 suites); payroll suite mock-fix ke baad 5/5 PASS.
- Docs link checker aur poora preflight gate final verification ke hisse ke roop me run hota hai — result TASK_TRACKER.md ke Deploy Summary me recorded hai.
