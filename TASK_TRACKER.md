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
13. TC-HRMS (extra): Employee create par leave balances 0 seed hue (3 employees, 2026-12-18 smoke) jabki same data par seed function dobara chalane se 4/2.5/1 aate hain — investigate.

## Deploy Summary

- **Deploy Ready: NO** — jab tak (a) preflight full run PASS na ho, (b) smoke tier server chala kar PASS na ho, (c) manual TCs execute karke is tracker me Pass na likhe jayen. Known issues (upar) apne modules ko clean PASS nahi banne dete — user decide karega pehle fix ya risk accept karke deploy.

- Preflight command: `bash scripts/preflight.sh` (exit 0 = gate green; SKIP steps pending maane jayenge, PASS nahi).
- Auto tests ki freshest evidence neeche Deploy Summary table me hai; preflight ka full-run result yahan update hoga har run ke baad (date + counts ke saath).

| Gate step | Status |
|-----------|--------|
| Backend Jest | **251 suites / 2180 tests Pass** (2026-12-19 preflight) |
| Backend build | **Pass** — 2026-12-19 preflight |
| Frontend lint | **Pass** — `.eslintrc.json` (repo root); 2026-12-18: exit 0, 0 errors, 144 warnings (sab exhaustive-deps) |
| Frontend build | **Pass** — 2026-12-19 preflight (dev container restart ke baad) |
| Docs links | **Pass** — 2026-12-19: sab relative links resolve |
| Live smoke | **Partial** (2026-12-18) — 11 PASS, 1 PARTIAL, 3 SKIP, 1 Pending; details "Smoke Run" section |

Phase A summary (2026-12-12): T1-T12 complete with QA PASS (details `PROGRESS.md`), T13 git-cleanup user decision par gated. Deploy Ready still **NO** until smoke/manual TCs pass.

## Smoke Run (2026-12-18, live stack :5000/:3000)

Server up tha; smoke TCs API/browser se chalaye gaye. Sirf `SMOKE TEST CO` (smoke-test@applizor.local, companyId 1285f613-…) me test data bana; restored real data ko haath nahi lagaya.

| TC | Result | Evidence |
|----|--------|----------|
| TC-AUTH-01 | **PASS** | Login 200, token, `/dashboard` browser me render (sidebar + KPIs) |
| TC-AUTH-02 | **PASS** | Galat password → 401, token nahi |
| TC-AUTH-04 | **PASS** | Register se company + trial subscription + Admin role + defaults bane (SMOKE TEST CO) |
| TC-SAAS-03 | **SKIP** | Restored DB me admin/superadmin password known nahi (test-login.sh ke admin123/password123 dono 401) |
| TC-SET-03 | **SKIP** | S3 credentials dev me configured nahi |
| TC-HRMS-05 | **PASS** | Apply 201 pending → approve 200 used 0→1 → revert used 1→0 exact restore; leave requests cleanup ke baad deleted. Obs: employee creation par balances 0 seed hue (seed function dobara chalane par 4/2.5/1 aate hain); `/my-balances` remaining carriedOver ignore karta hai (documented gotcha) |
| TC-HRMS-07 | **PASS** | Batch publish: 1 valid row saved, 4 skipped with warnings (double-booking + rest &lt;11h dono detect), DB me sirf valid roster row |
| TC-PAY-09 | **PASS** | 2 employees process→approve: dono `paid`; journals posted balanced (Dr=Cr 11586.59 each), PF/ESI/PT/Net Salary payables credits, trial balance Dr 25603.68 = Cr 25603.68. Note: 0.01 rounding plug salary expense par |
| TC-ACC-03 | **PASS** | Invoice INV-2026-00022 send → JournalEntry ref same: Dr Debtors 1180 = Cr Sales 1000 + CGST 90 + SGST 90 (balanced, no duplicate). Defect mila: global `Invoice_invoiceNumber_key` vs per-company sequence → migration `20261218203000_invoice_number_per_company` se fix |
| TC-ACC-07 | **PASS** (sequence) | 2-level expense: L1→L2 approve = approved; reject L2 = rejected (reason stored); out-of-order dono directions 403. Observed: final approval par journal post hota hai (ref EXP-&lt;id&gt;, Dr expense / Cr creditors) — purana TC expectation galat tha, `okf/modules/accounting.md` correct kiya |
| TC-PRJ-01 | **SKIP** | Smoke company ke Starter trial plan me `projects` module nahi (403); module enable karke dobara chalayein |
| TC-DOC-01 | **PASS** | Template → PDF 200, 16415 bytes, `%PDF-1.4`, 1 page |
| TC-DOC-02 | **PASS** | DOCX upload → PDF 200, 13635 bytes, `%PDF-1.7`, 1 page |
| TC-HLP-01 | **PARTIAL** | Ticket create 201, status open, thread empty → PASS; support email SKIP (koi email provider/support inbox configured nahi, smoke company me 1 hi user) |
| TC-SVC-01 | Pending | Abhi nahi chalaya |
| TC-SVC-03 | **PASS** | Template plural URL 200 (`/bulk-import/templates/employees`; singular 404 = known FE modal bug), import 3 rows → success 2 / failure 1 (invalid email), dono employees sirf smoke company me |
