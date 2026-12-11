# Task Tracker — Applizor ERP

Har task/module ka live status. Rule: **jo run nahi hua wo Pass nahi likha jayega.** Evidence = command + date + result.

## Setup Tasks (2026-12-11 Documentation Setup)

| Task | Kaam | Status | Evidence |
|------|------|--------|----------|
| 1 | Code inventory recon (9 parallel explorers) | **Pass** | `.agent/recon-inventory.md`; counts shell-verified: routes 68, controllers 81, services 33, models 123, enums 0, pages 167, components 101, migrations 71 (2026-12-11) |
| 2 | Archive binary + purane MD delete | **Pass** | `archive/` me 6 files (4 docx, 1 pdf, 1 sql) `ls` verified; git status 47 tracked doc deletions, `backend/src`+`frontend/app`+prisma zero changes |
| 3 | Core maps (index/setup/routing/backend/frontend) | **Pass** | 5 files `okf/*.md`; counts Task 1 commands se match |
| 4 | Module files batch 1 (auth-rbac, platform-saas, settings, hrms) | **Pass** | `okf/modules/*.md` created |
| 5 | Module files batch 2 (payroll, accounting, crm-sales, projects-tasks) | **Pass** | `okf/modules/*.md` created |
| 6 | Module files batch 3 (recruitment, lms, documents, helpdesk, portal-public, platform-services) | **Pass** | 14/14 module files complete |
| 7 | Rules + subagents + AGENTS + README | **Pass** | `.agent/rules/{development,ui,agent}-rules.md`, `.agent/subagents.md`, root `AGENTS.md`/`README.md` rewritten |
| 8 | Handoff + Changelog + final verification | **Pass** (final run pending neeche) | `HANDOFF.md`, `CHANGELOG.md` created; final verification preflight run se (neeche Deploy Summary) |
| 9 | Test-case catalog | **Pass** | `okf/test-cases.md` — 14 modules, Auto/Smoke/Manual types |
| 10 | Backend auto tests + preflight gate | **Pass** (Auto part) | Naye 23 tests PASS (5 suites run, 2026-12-11); payroll mock-fix ke baad 5/5 PASS; `scripts/preflight.sh` + `scripts/check-doc-links.py` created, `bash -n` OK |
| 11 | Task tracker + deploy signoff | **Pass** (ye file) | Neeche module status + deploy summary |

Execution ruling (ledger me recorded): Task 8 ki final verification Tasks 9–11 ke baad ki gayi kyunki HANDOFF/tracker inhi par nirbhar hain. Deployment gate ka full run neeche recorded hai.

## Module Test Status

| Module | Auto tests | Smoke | Manual checklist | Overall |
|--------|-----------|-------|------------------|---------|
| Auth & RBAC | — (koi auto nahi) | Pending (server down par gate run me) | Pending | **Pending** |
| Platform SaaS | — | Pending | Pending | **Pending** |
| Settings | — | Pending | Pending (TC-SET-05 known issue) | **Pending** |
| HRMS | **Pass** — 9/9 (attendance-security 7 + roster-validator 2) | Pending | Pending (TC-HRMS-06 known issue) | **Partial** (Auto Pass) |
| Payroll | **Pass** — 14/14 (existing statutory 5 + formula 5 + attendance-stats 4) | Pending | Pending (TC-PAY-08 PT seeded-rule known issue) | **Partial** (Auto Pass) |
| Accounting | **Pass** — 2/2 (journal balanced/unbalanced) | Pending | Pending (TC-ACC-05 security known issue) | **Partial** (Auto Pass) |
| CRM & Sales | — | Pending | Pending (TC-CRM-05/06 known issues) | **Pending** |
| Projects & Tasks | — | Pending | Pending | **Pending** |
| Recruitment | — | Pending | Pending (hire divergence documented) | **Pending** |
| LMS | — | Pending | Pending | **Pending** |
| Documents | **Pass** — 8/8 (pdf.service 3 + http disposition 5) | Pending (Gotenberg chahiye) | Pending (TC-DOC-05 known issue) | **Partial** (Auto Pass) |
| Helpdesk | — | Pending | Pending (TC-HLP-03 known issue) | **Pending** |
| Portal & Public | — | Pending | Pending | **Pending** |
| Platform Services | Gate script khud (TC-SVC-02) | Pending (email/bulk live) | Pending (TC-SVC-05 known issue) | **Pending** |

Auto total: **33 tests** (existing 10 + naye 23), suites 8. Subset runs recorded: naye 5 suites 23/23 PASS, payroll suite fix ke baad 5/5 PASS, pdf+accounting existing suites PASS (baseline run me). Poora suite ek saath preflight me run hota hai — uska result Deploy Summary me hai.

## Known Issues (gate ko rokne wale / khule risk)

Ye code issues hain jo is documentation setup me mile — docs inhe chhupate nahi, module files ke Gotchas me detail hai:

1. TC-SET-05: Settings users page galat endpoint (`/users`) call karta hai.
2. TC-HRMS-06: Approved leave reject karne par balance restore nahi hota.
3. TC-PAY-08: Seeded PT slabData object-form vs rule service array-form — PT 0 aane ka risk (live DB verify baaki).
4. TC-ACC-05: `/api/invoices/:id/public` bina token poora invoice deta hai.
5. TC-CRM-05: `/api/contracts/:id/pdf` bina auth.
6. TC-CRM-06: Quotation reminder frequency casing bug — series ruk sakti hai.
7. TC-DOC-05: Documents hub save `POST /documents` (route nahi).
8. TC-HLP-03: `lib/api/tickets.ts` ke 3 endpoints exist nahi karte.
9. TC-SVC-05: Socket rooms bina auth join hote hain.
10. TC-PAY (extra): Tax declaration `approved` status kabhi set nahi hota → TDS default regime risk (payroll.md Gotchas).
11. TC-HRMS (extra): Do exit flows `ExitDetail` unique par takrate hain.
12. Frontend ESLint config missing → preflight lint step SKIP hota hai jab tak config setup na ho.

## Deploy Summary

- **Deploy Ready: NO** — jab tak (a) preflight full run PASS na ho, (b) smoke tier server chala kar PASS na ho, (c) manual TCs execute karke is tracker me Pass na likhe jayen. Known issues (upar) apne modules ko clean PASS nahi banne dete — user decide karega pehle fix ya risk accept karke deploy.
- Preflight command: `bash scripts/preflight.sh` (exit 0 = gate green; SKIP steps pending maane jayenge, PASS nahi).
- Auto tests ki freshest evidence is file ke Module Test Status me hai; preflight ka full-run result yahan update hoga har run ke baad (date + counts ke saath).

| Gate step | Status |
|-----------|--------|
| Backend Jest (33 tests) | **Pass** — preflight run 2026-12-11: `Tests: 33 passed, 33 total` |
| Backend build | **Pass** — preflight run 2026-12-11 (`npm run build` tsc+swagger) |
| Frontend lint | **SKIP** — ESLint config missing hai (frontend me koi `.eslintrc*` nahi); pehle `npx next lint` setup karo |
| Frontend build | **Pass** — pehle run me `styled-jsx` MODULE_NOT_FOUND fail tha kyunki local node_modules adhura tha; `npm install` se dependencies restore hone ke baad dusre preflight run me PASS (`Compiled successfully`, 127 static pages). Side effect: `frontend/package-lock.json` me +8 lines aayi hain — `recharts` ke liye `redux@5` sub-dependency normalization (top-level redux 4.2.1 `react-beautiful-dnd` se hai). `styled-jsx` pehle se lockfile me tha; sirf local `node_modules` folder missing tha jise install ne restore kiya |
| Docs links | **Pass** — 66 relative links checked, saare resolve hote hain (2026-12-11 preflight run) |
| Live smoke | **SKIP** — API localhost:5000 par up nahi tha gate run ke time; deploy se pehle server chala kar PASS karo |
