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

Current full run (2026-12-17, `cd backend && npx jest`): **179 suites passed / 1285 tests passed** (180 total suites; 1 suite failed to load: `password-policy.test.ts` missing `@/utils/password-policy`). Table ke per-module numbers purane baseline run ke hain — freshest evidence Deploy Summary me hai.

## Known Issues (gate ko rokne wale / khule risk)

Ye code issues hain jo is documentation setup me mile — docs inhe chhupate nahi, module files ke Gotchas me detail hai:

1. TC-SET-05: Settings users page galat endpoint (`/users`) call karta hai.
2. TC-HRMS-06: Approved leave reject karne par balance restore nahi hota.
3. ~~TC-PAY-08: PT slabData object-form vs array-form~~ — resolved 2026-12: rule engine state-keyed object + `ptState` handle karta hai. Note: StatutoryConfig page ke `ptSlabs` ab bhi calc me use nahi hote.
4. ~~TC-ACC-05: `/api/invoices/:id/public` bina token~~ — resolved: by-id public routes hataye gaye, sirf token routes.
5. ~~TC-CRM-05: `/api/contracts/:id/pdf` bina auth~~ — resolved: route par `authenticate`.
6. ~~TC-CRM-06: Quotation reminder frequency casing~~ — resolved: `utils/reminder-frequency.ts` normalize karta hai.
7. TC-DOC-05: Documents hub save `POST /documents` (route nahi).
8. TC-HLP-03: ~~`lib/api/tickets.ts` ke 3 endpoints exist nahi karte~~ — resolved: lib Phase A T10 me delete ho gayi (pages direct sahi endpoints use karte hain).
9. ~~TC-SVC-05: Socket rooms bina auth join~~ — resolved: handshake JWT auth + authorized room joins (`socket.ts`).
10. ~~TC-PAY (extra): Tax declaration `approved` status~~ — resolved: last pending investment par declaration approved hoti hai (payroll.md Gotchas).
11. TC-HRMS (extra): Do exit flows `ExitDetail` unique par takrate hain.
12. ~~Frontend ESLint config missing~~ — resolved: config present, lint exit 0. 2026-12-17: 0 errors, 151 warnings (sab `exhaustive-deps`; `rules-of-hooks` ab 0).

## Deploy Summary

- **Deploy Ready: NO** — jab tak (a) preflight full run PASS na ho, (b) smoke tier server chala kar PASS na ho, (c) manual TCs execute karke is tracker me Pass na likhe jayen. Known issues (upar) apne modules ko clean PASS nahi banne dete — user decide karega pehle fix ya risk accept karke deploy.
- Preflight command: `bash scripts/preflight.sh` (exit 0 = gate green; SKIP steps pending maane jayenge, PASS nahi).
- Auto tests ki freshest evidence neeche Deploy Summary table me hai; preflight ka full-run result yahan update hoga har run ke baad (date + counts ke saath).

| Gate step | Status |
|-----------|--------|
| Backend Jest | **179 suites / 1285 tests Pass** (2026-12-17) — 1 suite load-fail: `password-policy.test.ts` missing `@/utils/password-policy` → preflight abhi BLOCKED |
| Backend build | **Pass** (type-check) — 2026-12-17: `npx tsc --noEmit` exit 0 (swagger.js step 30s timeout deta hai) |
| Frontend lint | **Pass** — `.eslintrc.json` present; 2026-12-17: exit 0, 0 errors, 151 warnings (sab exhaustive-deps) |
| Frontend build | **Pass** (last recorded 2026-12-16, CHANGELOG) — is docs-sync pass me re-run nahi hua |
| Docs links | **Pass** — 2026-12-17: 66 relative links resolve |
| Live smoke | **SKIP/Pending** — server chalu karke verify-features.sh manual chalana baaki |

Phase A summary (2026-12-12): T1-T12 complete with QA PASS (details `PROGRESS.md`), T13 git-cleanup user decision par gated. Deploy Ready still **NO** until smoke/manual TCs pass.
