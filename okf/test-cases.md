---
type: Testing
title: Test Cases — Har Module Ke Pass Criteria
description: Module-wise TC catalog. Auto = Jest (backend/tests/unit), Smoke = live API/server chahiye (verify-features.sh pattern), Manual = FE/DB checklist. Gate rule: sab working modules PASS bina deployment nahi.
tags: [tests, qa, deployment-gate, checklists]
timestamp: 2026-12-11T00:00:00Z
---

# Test Cases

## Types — Sach Samjho

| Type | Matlab | Evidence kahan |
|------|--------|----------------|
| **Auto** | Jest test file hai, `cd backend && npm test` se chalti hai (CI/preflight me automatic) | Test output (PASS/FAIL counts) |
| **Smoke** | Live server + DB chahiye (`verify-features.sh` / `test-login.sh` pattern) | Server up ho tabhi; band ho to **SKIP** (PASS nahi) |
| **Manual** | Human/dev checklist (browser, DB query, download file check) — frontend me koi test framework nahi hai | `TASK_TRACKER.md` me date+note ke saath record |

**Pass criteria (deployment gate):** preflight (`bash scripts/preflight.sh`) me backend tests + backend build + frontend lint + frontend build + docs link-check sab PASS hona chahiye, aur `TASK_TRACKER.md` me koi working module FAIL/Pending nahi hona chahiye. Jo TC run hi nahi hua wo PASS nahi likha jayega. Kuch TCs **known-issue** hain (expected result asal behavior se alag hai — unka FAIL tracker me "Known Issue" likha jayega, chhupaya nahi jayega).

## Auto Tests — Asal Inventory (2026-12-17 verified run)

Backend Jest: **179 suites passed / 1285 tests passed** (`cd backend && npx jest`; 180 total suites, 1 suite failed to load: `password-policy.test.ts` missing `@/utils/password-policy`). Per-module test cases neeche tables me hain. Baseline par payroll suite ke 3 PF/ESI tests fail the — cause test mock me statutory config toggles missing tha; mock fix ke baad PASS (assertions unchanged).

## Auth & RBAC (`modules/auth-rbac.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-AUTH-01 | Sahi credentials se staff login | Smoke | Token milta hai, `/dashboard` khulta hai |
| TC-AUTH-02 | Galat password | Smoke | 401, token nahi |
| TC-AUTH-03 | Bina module permission ke user restricted page/API | Manual | UI AccessDenied; API 403 |
| TC-AUTH-04 | Register (nayi company) | Manual | Company + trial subscription + Admin role + defaults ban jate hain |
| TC-AUTH-05 | Portal client token staff API par | Manual | Staff middleware me User lookup fail (403/401) — cross-identity kaam nahi karta |
| TC-AUTH-06 | Google SSO (pre-existing user) | Manual | `/sso-callback?token=` se dashboard; bina user ke reject |

## Platform SaaS (`modules/platform-saas.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-SAAS-01 | Plan maxUsers limit par employee create | Manual | 403 "User limit reached" jab users/employees count >= limit |
| TC-SAAS-02 | Plan me module disabled ho to uska route | Manual | 403 module gate (enabledModules set ho tab) |
| TC-SAAS-03 | Superadmin tenant onboard | Smoke | Company+trial/active sub+admin user banta hai, temp password email |
| TC-SAAS-04 | Tenant suspend ke baad login | Manual | 403 suspended; Super Admin exempt |
| TC-SAAS-05 | Subscription checkout verify → platform revenue journal | Manual | TenantSubscription active + `SUB-{orderId}` Dr 1000/Cr 4000 platform books me |

## Settings (`modules/settings.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-SET-01 | Email config save (masked secrets ke saath) | Manual | Existing secrets preserve hote hain, save ke baad test email ja sakti hai |
| TC-SET-02 | Bina whiteLabel feature ke payment config save | Manual | 403 feature gate |
| TC-SET-03 | Storage test connection | Smoke | Asal S3 Put+Delete succeed |
| TC-SET-04 | TaxRate banana → invoice par % apply | Manual | Invoice item tax wahi % dikhaye |
| TC-SET-05 | Settings users page load | Manual | **Known issue**: FE `/users` call karta hai, mount nahi hai — page users nahi dikhayega (tracker me Known Issue) |

## HRMS (`modules/hrms.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-HRMS-01 | Attendance check-in (valid GPS, office radius ke andar) | Manual | `present` record IST day par; late ho to `late` |
| TC-HRMS-02 | Office radius ke bahar check-in | Manual | 403 geofence |
| TC-HRMS-03 | `verifyClientMetadata`: mocked / accuracy 0 / >1500 fail, normal pass | **Auto** attendance-security.test.ts | 4 assertions PASS |
| TC-HRMS-04 | `getDistanceInMeters` same-point 0, Mumbai–Delhi ~1150km | **Auto** attendance-security.test.ts | 3 assertions PASS |
| TC-HRMS-05 | Leave apply → approve → balance deduct; revert par restore | Smoke/Manual | `used` badalta hai, revert par wapas |
| TC-HRMS-06 | Approved leave ko reject karne par balance | Manual | **Known issue**: restore nahi hota (sirf revert/delete restore karte hain) |
| TC-HRMS-07 | Roster batch publish me double-booking/rest<11h warnings | Smoke | Invalid rows skip + warnings, valid rows save |
| TC-HRMS-08 | `getShiftDateRange` day/night shift dates | **Auto** roster-validator.test.ts | Night shift end +1 day |
| TC-HRMS-09 | Monthly leave accrual cron (1st) | Manual (DB check) | LeaveAccrual row + balance allocated badhta hai, dobara run par duplicate nahi |

## Payroll (`modules/payroll.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-PAY-01 | PF basic 10000 (< limit) → 1200/1200 | **Auto** payroll.service.test.ts | PASS (toggle ON mock ke saath) |
| TC-PAY-02 | PF basic 20000 (> 15000 limit) → 1800/1800 | **Auto** | PASS |
| TC-PAY-03 | ESI gross 20000 (< 21000) → 150/650 | **Auto** | PASS |
| TC-PAY-04 | ESI gross 25000 (> limit) → 0/0 | **Auto** | PASS |
| TC-PAY-05 | PT slab (array rule, amount 200) → 200 | **Auto** | PASS — ⚠️ note: seeded PT slabData object-form hai, wo Manual TC-PAY-08 me track hoga |
| TC-PAY-06 | FormulaEvaluator: %/CTC formulas, floor, invalid→0, sanitizer | **Auto** formula-evaluator.test.ts | 5 assertions PASS |
| TC-PAY-07 | computeAttendanceStats: present/absent/half-day/off+holiday/approved-leave LOP | **Auto** payroll-attendance-stats.test.ts | 4 assertions PASS |
| TC-PAY-08 | Seeded DB rules se PT calculate hota hai? | Manual (DB) | **Known issue**: seed object-form slabData rule service array expect karta hai → PT 0 aane ka risk; live DB verify zaroori |
| TC-PAY-09 | Process run → approve → journal balance | Smoke/Manual (DB: trial balance) | Journal balanced, payroll `paid`, payables credits |
| TC-PAY-10 | Compliance export EPFO | Manual (download) | Lines `#~#` separated, UAN skills se |

## Accounting (`modules/accounting.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-ACC-01 | Journal unbalanced → throw | **Auto** accounting.service.test.ts | PASS |
| TC-ACC-02 | Journal balanced → create + balances update | **Auto** | PASS |
| TC-ACC-03 | Invoice send → ledger Dr Debtors/Cr Sales+GST | Smoke (DB check) | Postings bante hain ref `INV-…` |
| TC-ACC-04 | Payment delete → invoice amounts + postings reverse | Manual | paidAmount kam, status wapas, PAY- postings gone |
| TC-ACC-05 | Bina token invoice by-id public access | Manual | **Fixed 2026-12**: `/invoices/:id/public` routes removed — by-id access 404, sirf `/public/:token*` (token+expiry guarded) |
| TC-ACC-06 | GST summary B2B classification (GSTIN len>5) | Manual | B2B rows me client GSTIN ke saath aata hai |
| TC-ACC-07 | Expense multi-level approval | Smoke (API; FE page nahi) | Levels sequential, terminal approved/rejected; koi journal nahi banta (expected current behavior) |

## CRM & Sales (`modules/crm-sales.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-CRM-01 | Lead convert (enhanced) → Client + quotations relink | Manual | Client banta hai, lead won/closed, quotation clientId set |
| TC-CRM-02 | Quotation public accept (signature) → accepted + signed PDF | Manual | Status accepted, signed PDF download hota hai |
| TC-CRM-03 | Lead-only quotation convert-to-invoice bina client | Manual | 400 "convert the lead first" (ya self-heal agar convertedToClientId set ho) |
| TC-CRM-04 | Contract draft→send→portal sign→`signed` | Manual | Signed ke baad edit blocked |
| TC-CRM-05 | Contract PDF bina auth | Manual | **Fixed 2026-12**: `GET /api/contracts/:id/pdf` pat `authenticate` hai — bina token 401 |
| TC-CRM-06 | Quotation reminders repeat hote hain? | Manual (scheduler) | **Fixed 2026-12**: frequency normalize (`daily|weekly|3_days`) — series chalti rehti hai |

## Projects & Tasks (`modules/projects-tasks.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-PRJ-01 | Task create par automation trigger fire | Smoke | AutomationLog row success/failed banta hai |
| TC-PRJ-02 | Invalid task status create | Manual | Validation error (status sirf todo/in-progress/review/done) |
| TC-PRJ-03 | Timer start→stop → draft Timesheet banta hai | Manual | Stop par draft entry (12h cap), timer delete |
| TC-PRJ-04 | Timesheet submit→approve | Manual | Status approved, project financials me hours judte hain |
| TC-PRJ-05 | Bulk status update par automation/socket | Manual | **Known behavior**: bulk-update automation/socket fire nahi karta |

## Recruitment (`modules/recruitment.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-REC-01 | Public careers apply | Manual | Candidate `applied` banta hai (resume nahi jata FE se) |
| TC-REC-02 | Kanban drag → Hired | Manual | Employee auto-create (EMP-NNNN), candidateId link |
| TC-REC-03 | Offer accept → hired | Manual | **Known divergence**: status hired hota hai par Employee nahi banta |
| TC-REC-04 | Interview scorecard submit | Manual | Interview completed, rating mean 4 fields ka |

## LMS (`modules/lms.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-LMS-01 | Lecture complete → enrollment progress % | Manual | Progress recompute hota hai |
| TC-LMS-02 | Exam submit sahi/galat answers | Manual | Auto-grade, exam page par correctOption kabhi student ko nahi milta |
| TC-LMS-03 | Pass + saare lectures complete | Manual | Enrollment completed + grade + auto Certificate issued |
| TC-LMS-04 | Exam fail | Manual | No certificate, enrollment active rehti hai |

## Documents (`modules/documents.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-DOC-01 | HTML template → generate-from-template PDF (Gotenberg up) | Smoke | PDF stream; letterhead overlay jab `useLetterhead` request ho aur company ke letterhead/continuation assets hon (image = CSS background, PDF = pdf-lib overlay; country gating nahi) |
| TC-DOC-02 | DOCX upload → generate PDF | Smoke | PDF stream hota hai |
| TC-DOC-03 | Letterhead image vs PDF modes | Manual | Pehla page letterhead, baaki continuation |
| TC-DOC-04 | Certificate issue → generate-pdf → download/email | Manual | Stored PDF download, emailSentAt set |
| TC-DOC-05 | Documents hub save | Manual | **Known issue**: FE `POST /documents` (route nahi) — save fail hoga |
| TC-DOC-08 | `getBackgroundCSS` letterhead margins/backgrounds | **Auto** pdf.service.test.ts | 3 assertions PASS |
| TC-DOC-09 | `buildContentDisposition` ascii/unicode/CRLF/inline | **Auto** http.test.ts | 5 assertions PASS |

## Helpdesk (`modules/helpdesk.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-HLP-01 | Ticket create → support email | Smoke | Ticket open + email log |
| TC-HLP-02 | Reply internal flag ke saath | Manual | Message thread me dikhta hai (internal par koi extra filter nahi — known behavior) |
| TC-HLP-03 | `lib/api/tickets.ts` endpoints | Manual | **Known issue**: 3 endpoints exist nahi karte (`/mine`, DELETE, `/:id/comments`) |

## Portal & Public (`modules/portal-public.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-POR-01 | Portal login (active+portalAccess client) | Manual | Dashboard khulta hai |
| TC-POR-02 | Portal/staff token cross-use | Manual | Dusri surface ke middleware me fail |
| TC-POR-03 | Public token expired invoice | Manual | 410/404 style reject (expiry ke baad view nahi) |
| TC-POR-04 | Portal milestone review | Manual | Completed + managers ko notification |

## Platform Services (`modules/platform-services.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-SVC-01 | Email send → outbox queued → sent | Smoke (server+provider) | EmailLog status sent; server band ho to SKIP |
| TC-SVC-02 | Preflight script khud | Auto (script) | `bash scripts/preflight.sh` exit code sahi deta hai (fail par 1) |
| TC-SVC-03 | Bulk import employees CSV | Smoke | success/failure counts sahi, sample template download plural URL se |
| TC-SVC-04 | Currency convert rate na mile to | Manual | **Known behavior**: silent 1.0 fallback (identity conversion) |
| TC-SVC-05 | Socket room join bina auth | Manual | **Fixed 2026-12**: handshake JWT auth + authorized room joins — bina token connection reject, dusre company/project/user room join blocked |
| TC-SVC-06 | Scheduler jobs registered | Manual (logs) | Startup par 9 jobs init, advisory lock ke saath |

## Portal Team (`modules/portal-public.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-POR-05 | Client team member login | Manual | Member apne projects me pravesh kare, billing pages na dikhein; disabled member 401 |
| TC-POR-06 | Project isolation (member) | Manual | Member project A ka task/document dekh le, project B ka 404 mile |
| TC-POR-07 | Billing deny (member) | Manual | Member invoices/quotations/contracts endpoints par 403/404; main client ko same flow chalta rahe |
| TC-POR-08 | Invite duplicate + resend | Manual | Existing email par 409; resend-invite response me temp password nahi, email jaye |

## API Workspace (`modules/api-workspace.md`)

| TC | Scenario | Type | Expected |
|----|----------|------|----------|
| TC-API-01 | Collection tree access filter | Auto | api-access + crud suites PASS (152 tests) |
| TC-API-02 | Folder grant inheritance (nearest wins) | Auto | api-access ancestor tests PASS |
| TC-API-03 | Client team member bina grant | Auto | Tree me kuch nahi / execute 403 |
| TC-API-04 | Execution SSRF block + redirect reject | Auto | api-execution tests PASS |
| TC-API-05 | Secret variable substitution server-side | Auto | Outbound header me decrypted value, response me nahi |
| TC-API-06 | Postman import/export round-trip | Auto | api-collection-io tests PASS |
| TC-API-07 | Portal member execute UI gating | Manual | Send sirf execute+ par enabled, warna note |
| TC-API-08 | Access matrix manage-only | Manual | Sirf manage actor grants add/remove kar sakta hai |

## Gate Kaise Judge Hoga

- **Auto**: preflight me Jest suite FAIL = gate FAIL (koi exception nahi; pehle 3 PF/ESI failures mock-fix se theek hue the — asar tracker me recorded hai).
- **Smoke**: server up na ho to SKIP print hota hai; SKIP ko PASS count nahi karte. Deployment se pehle smoke ideally server chala kar PASS karni chahiye.
- **Manual**: tracker me date + evidence note ke saath Pass likho. Known-issue TCs ka expected result ideal behavior hai; asal fail ho to tracker me "Known Issue" status do — module ko clean PASS mat ghoshit karo jab tak known issue khula hai (user decide karega deploy risk lega ya pehle fix karega).
