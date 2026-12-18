# PROGRESS — Applizor ERP (persistent memory)

Last updated: 2026-12-12. Read this first every session, then the active spec (`docs/superpowers/specs/2026-12-12-module-audit-portal-team-design.md`), audit report (`docs/audit/2026-12-12-full-audit-report.md`) aur concerned `okf/modules/*.md`.

## Current State

- Branch `main` @ `83a51cd` (docs setup commit pushed). Iske baad Phase A fixes uncommitted hain — commit sirf user bolne par.
- **Full audit done (2026-12-12):** 9 parallel subagents — 24 Critical deduped, multi-country matrix (IN aadha / US partial / GB broken / AE galat population / SG broken), performance ranked list, roadmap Phase A/B/C report me hai.
- **Docker stack chal raha hai** (docker-compose.dev.yml + temp port override gotenberg 8001 / redis 6380 kyunki 8000/6379 dusre project ne pakde hain):
  backend :5000 healthy, frontend :3000 HTTP 200, gotenberg :8001 up, postgres :5432 healthy, redis :6380.
- **Remote DB synced locally**: `bash get_remote_backup.sh` se 78MB dump → local `applizor_erp` restore. Verified counts: Company 4, User 25, Employee 20, Client 8. `prisma migrate deploy` = no pending. `isolateCompany.ts` NAHI chalaya (user ne poora data manga tha) — chaahe to baad me chala sakte ho.
- Live test user (sirf local DB me): `phasea-test@example.com` (register se bana, PhaseA Test Co).

## Phase A Progress (security/money fixes, plan: docs/superpowers/plans/2026-12-12-phase-a-security-fixes.md)

| Task | Status | Evidence |
|------|--------|----------|
| T1 Auth hardening (invite/roles/register) | ✅ Done | Tests RED7→GREEN (helper+invite+employee guard), full Jest us time 45/45, docker live: invite Super Admin 400, plain invite 201 bina temp-password |
| T2 Secrets strip | ✅ Done | company-safe util tests 6/6; live login response me koi *Config key nahi, company name baaki |
| T3 Unauth surfaces | ✅ Done | Automation triggers POST+platform-admin (live 401/404), portal login limiter, invoice by-id public removed (token route 200 verified), contract sign ownership tests 3/3 |
| T4a Project scope+masking | ✅ Done | project-scope-guard tests 5/5, full Jest 59/59 at that point |
| T4b Timers + task comments scope | ✅ Done | Timer ownership 403 (pause/resume/stop), resume accumulation fix, task visibility helper, comment parent same-task root-walk; tests 6/6, full 65/65 at that point |
| T4c FnF/cycles/interviews/offers/salary-component | ✅ Done | FnF company+permission, cycles permissions, salary-component company filter+whitelist, interview/offer permissions+company filters; tests 6/6, full 71/71 at that point |
| T4d Quotation/lead company wheres (C-17) | ✅ Done | getScopedWhereClause DMMF companyId injection (Lead/Quotation/Employee/Ticket par; LeaveRequest/company-less par no-op); tests 5/5, full 76/76 at that point. Live: nayi company ko leads/quotations/employees 0 rows |
| T5 Journal+Contract guards | ✅ Done (QA PASS) | Journal create guards+account ownership, deleteLedgerPostings scoped/posted-only, contract whitelist/lock/companyId, manual system-ref reject. Full gate: 19 suites / 83 tests PASS, build 0 errors. QA re-audit PASS (ses_d9950198dffeqOeaZQ2TnOuIPd) |
| T6 Payment verify hardening | ✅ Done (QA PASS) | Scoped lookup, amount/currency compare, overpay guards, platform order-binding, rawBody signatures fail-closed. Full gate 20 suites / 92 tests PASS, build 0 errors. QA PASS (ses_d99413e58ffeppwVWbaz2HG1rY) |
| T7 Leave quick fixes | ✅ Done (QA PASS) | updateLeaveStatus tx+conditional transition+restore, overlap detect, admin-assign target checks, carry-forward permission/client/tx. Tests 8/8. QA PASS (ses_d9938041effeAEloNP03y5XBK0) |
| T8 Payroll quick fixes (approve journal/PT/toggles) | ✅ Done (QA PASS) | PT object/Infinity/ptState/employer=0, exact toggle codes (CPF safe), config create defaults on, TDS fixed skip, approve journal unified+balanced+company-scoped. 12 new tests. QA PASS (ses_d992e05f3ffe20rgO5XWEo50A9) |
| T9 Settings write guards | ✅ Done (QA PASS) | Company read/update guards settings/company/SAML/auth routes par; GET /company aur taxes/units read guards jaanbujh kar revert (FE currency + sales forms regression). QA PASS (ses_d993b3cc1ffeeMnLTTzsYBx60r) |
| T10 Frontend quick fixes | ✅ Done (QA PASS) | LMS hooks split, superadmin gating (6 pages), project matrix manager/lead, socket handler+polling fix, 14 dead files deleted, moment+@react-pdf removed. tsc: 3 pre-existing errors only. next build exit 0. QA PASS (ses_d99323557ffefLbzslamSm2saM) |
| T11 Query-log prod-off + dead deps | ✅ Done (QA PASS) | client.ts:5 prod-gated log; removed bcrypt/sharp/libreoffice-convert/express-validator (0 imports grep-verified, lock -537 lines). QA scoped PASS + combined full gate PASS |
| T12 Email atomic claim | ✅ Done (QA PASS) | Atomic claim updateMany, attempts increment, reaper 10-min stuck processing, send timeouts (nodemailer 30/60s, axios 30s) follow-up ke saath. QA PASS (ses_d9932ee64ffesDVSEim5hLVb3o) |
| T13 Committed dumps cleanup | ✅ Done (a) + rewritten mirror ready (b) | (a) commit 68ec5ca: 4 DB dumps + all tracked uploads removed from index, gitignore added, local copies kept. (b) History-rewritten mirror bana kar verify kiya (0 dump/upload refs, migrations intact) — ADOPT nahi kiya; adoption + force-push baad me user decision. Credentials rotation abhi bhi recommended |

Test count trajectory: 33 (docs setup) → 45 (T1) → 51 (T2) → 54 (T3) → 59 (T4a) → 65 (T4b) → 71 (T4c) → 76 (T4d) → 81 (T5+T11 dev) → 83 (T5 QA fix) — sab PASS, backend build clean har baar.

Deferred minor (ledgered, QA ne non-blocking kaha): `updateJournalEntry` sirf purane reference ki system-linkage check karta hai, naya `data.reference` likh deta hai — `REF-001` ko rename karke `INV-...` banaya ja sakta hai (GST grouping pollution). Phase B me fix.
Non-blocking: `@types/bcrypt` package.json me reh gaya hai jabki `bcrypt` hata diya (bcryptjs use hota hai) — Phase B cleanup.

## Pending / Next Steps (exact)

1. T4b: timer ownership (pause/resume/stop) + resume accumulation fix; task comment parent same-task validation + comments/history visibility helper.
2. T4c, T4d, phir T5–T12 order me (plan file dekho).
3. Har task ke baad: targeted tests + full Jest + `npm run build` (backend) — frontend task par `npm run build` bhi. Ledger: `.superpowers/sdd/phase-a-security-fixes/progress.md`.
4. Phase A ke baad: fresh reviewer subagent (final review), phir user confirmation par commit+push.
5. Uske baad: Portal Team feature (design spec Phase 2) — P0 prerequisites Phase A ke auth fixes hi hain.
6. Deploy Ready abhi bhi **NO** — smoke/manual TCs pending (`TASK_TRACKER.md`, `okf/test-cases.md`).

## Architectural Decisions (locked)

- Single source docs = `okf/`; purani docs deleted, binary `archive/` me. Counts hamesha command se.
- Portal team = full collaboration, audit pehle / portal second order approved.
- Permission modules asal count **49** (SYSTEM_MODULES parse verified) — 51 wala purana number galat tha, fix ho gaya.
- Platform admin = naam + `isSystem` flag dono (naam-only trust khatm).
- `frontend/package-lock.json` +8 lines = recharts redux@5 normalization from npm install (styled-jsx pehle se lock me tha).

## API Contracts Changed (Phase A so far)

- `POST /api/auth/invite`: User/create permission chahiye; role sirf caller-company non-system; response se `temporaryPassword` hata diya (email me jata hai).
- `POST /api/automation/monthly-accrual|probation-confirmation|quotation-reminders`: ab POST + platform-admin only (pehle bina-auth GET the).
- `GET /api/invoices/:id/public` aur `/pdf`: routes hata diye — public access sirf `/api/invoices/public/:token*`.
- `GET /api/contracts/:id/pdf` (staff): ab `authenticate` required.
- Login/profile/company/public/portal responses: Company configs (email/payment/storage/sso) aur Client password serialize nahi hote.
- Employee create/update: roleId/departmentId/positionId/candidateId caller-company ke hi hone chahiye, warna 400.

## Night Run (2026-12-12/13) — Liquid Glass themes + smoothness
Order: N1 theme foundation + N2 backend minors (parallel) -> N3 glass apply + N4 AuthProvider/lazy (parallel) -> N5 QA -> N6 portal plan doc -> N7 final gate. No commits/push (user instruction), T13 stays gated. Plan: docs/superpowers/plans/2026-12-12-night-ui-themes-smoothness.md

## Night Run Status (2026-12-12)

| Task | Status | Evidence |
|------|--------|----------|
| N1 Theme foundation (Liquid Glass + Dark) | ✅ Done (QA ke 3 issues fixed) | tokens/provider/switcher/shell/14 primitives; tsc baseline only; next build exit 0; QA fixes: PageHeader+appearance contrast, Sidebar nested blur |
| N2 Backend minors | ✅ Done | journal reference guard test 2/2; @types/bcrypt removed + lock synced (`npm ci --dry-run` OK); backend gate 25 suites/117 tests PASS |
| N4 AuthProvider + lazy loading | ✅ Done (QA PASS) | ek hi /auth/profile read; dashboard 3 views, editors 18 sites, SignaturePad 2, TaskDetailModal 4 dynamic; tsc baseline 3 only; QA PASS (ses_d98dca07fffe0VUHNM8QhtpZ3D) |
| N3 Glass polish pass | ✅ Done (QA REJECT ke 4 fixes applied) | CustomSelect/MultiSelect/ConfirmDialog/Drawer/Dialog + dashboards/lists/forms/kanban/portal/public token pages; QA fixes: dark-chip bg remaps, light muted-on-dark, dark thead, Drawer blur; tsc baseline 3 only, CSS compile OK, next build exit 0 |
| N5 QA N3 | ✅ Done | QA REJECT → exact 4 fixes applied & grep/compile-verified (fix pass evidence; no second reviewer per fix-pass rule) |
| N6 Portal team plan doc | ✅ Done | docs/superpowers/plans/2026-12-12-portal-team-feature.md |
| N7 Final gate + docs | ✅ Done | Backend 25 suites/117 tests PASS, backend build 0 errors, frontend build exit 0, docs links PASS (66); docs duty: ui-rules Theming, frontend-map theme+auth, auth-rbac AuthContext, CHANGELOG entry |

Night deferred minors: AuthContext token-keyed in-flight aur safe error logging FIX ho gaye (2026-12-12). Profile PUT /auth/profile pre-existing broken route (unchanged). Profile PUT /auth/profile pre-existing broken route (unchanged).

## Phase B Bug-Fix Batches (2026-12-12, plan: docs/superpowers/plans/2026-12-12-phase-b-bug-fixes.md)

| Batch | Status | Evidence |
|-------|--------|----------|
| B1a Security pack | ✅ QA PASS | crypto PII fail-closed, MS OAuth leak/XSS band, markReconciled scope+RBAC, TaxRate tenant filter, public candidate hardening; 25 new tests, tsc clean. QA PASS (ses_d96cc3e63ffeGd4IvUYSsmXsiz) |
| B1b Money/auth pack | ✅ QA PASS (fix pass ke baad) | subscription expiry + status gate, pwd-claim revocation (staff+client), email normalization, declaration approval+FY, TDS slabs/std-ded/marginal relief/surcharge. QA REJECT → 3 fixes → re-audit PASS (ses_d96c93194ffe3a0hdfYhev9JmB) |
| B2a Leave/employer/payroll | ✅ QA PASS (fix pass ke baad) | Canonical seedLeaveBalance, accrual/probation tx, carry-forward prior-year math, employer PF/ESI persist+post (migration), Payroll unique+upsert, N+1 hoist. QA REJECT → 3 fixes → re-audit PASS (ses_d96b0d1eaffeoQ8npnJwUDn6Gs) |
| B2b-2 Contract/lead/currency | ✅ QA PASS | Sign order guards, legacy lead convert deleted + idempotent tx conversion, currency nearest-prior + loud failure + timeout. 17 targeted tests. QA PASS (ses_d96a94728ffeQbU8JVppEV0z7P) |
| B2b-1 Invoice integrity | ✅ QA PASS | Inclusive rounding + tax distribution, plug guard (loud), single convert service idempotent, atomic sequence numbering + retry, recurring snapshot clone. 14 new tests. QA PASS (ses_d969ca5f8ffemiRH8kH3LRHCy4) |

Final combined gate (2026-12-12, sab batches ke baad): backend **53 suites / 245 tests PASS**, backend build 0 errors, frontend build exit 0, docs links PASS.

### Phase B3 status
| Item | Status | Evidence |
|------|--------|----------|
| B3-clients shared Prisma client | ✅ QA PASS | Sabhi runtime `new PrismaClient()` src me shared client par; grep 1 hit (base). QA PASS (ses_d96957fefffegvHOraEAOzssv7) |
| B3-a11y frontend | ✅ QA PASS (fix pass ke baad) | Focus trap (Dialog/Drawer), kanban keyboard move (tasks/projects/leads/recruitment/portal), icon-button labels, Drawer Escape. QA REJECT → 3 fixes → re-audit PASS (ses_d9694c4bcffeRKeXr9tGx3JpxN). Note: QA counted 32 aria-label (dev ne 39 claim kiya tha) |
| B3-schema cron/email/indexes | ✅ QA PASS | Session-level advisory lock poore job ke liye (15/60min timeouts), CronJobRun records, EmailLog attachments S3 persist, 19 indexes (15 composite + 4 single) + 8 trigram GIN. 4 migrations applied, tsc clean. QA PASS (ses_d969053e8ffeHoMH1r1lTAMO4s) |

## Project Management Deep Audit (2026-12-14)
Report: `docs/audit/2026-12-14-project-management-audit.md` (3 explorers: backend engine, frontend UX, cross-module integration). Top gaps: milestone→invoice missing, timesheet→payroll/P&L missing, project financials misleading, portal payload leaks project row, unauth socket rooms, duplicate ~850-line boards, permission matrix drift, silent 50-task caps. Roadmap P1 (trust/safety) → P2 (connected ERP) → P3 (PM depth) → P4 (frontend smoothness). Next: user priority.

## Portal Team Final Gate (2026-12-14): backend **84 suites / 453 tests PASS**, backend build 0 errors, frontend build PASS, docs links PASS.

## Flow-Fix Batches (2026-12-12, user request: "HRMS aur baki project/task management flows check karo")

| Batch | Status | Notes |
|-------|--------|-------|
| HRMS leave flows | ✅ QA REJECT → fix pass done | LOP approval recompute, cross-month/year split, sandwich/half-day, roster precedence, accrual eligibility, probation reset; QA cross-year restore drift fix (cap+redistribute, no migration) |
| HRMS attendance flows | ✅ QA REJECT → fix pass done | Night-shift checkout, GPS required, duplicate 409 (incl. concurrent P2002), manual marking scope/audit, muster window+precedence, employee pagination, FnF edges, transfer reconcile, Holiday per-company unique; QA fixes: ExitDetail fallback, holiday NULL clash, date-only consistency |
| Projects/tasks flows | ✅ QA REJECT → fix pass done | checkProjectAccess, bulk events/history, secondary assignees, timer lock+index, timesheet per-entry results, project detail aggregates, automation SSRF/HTML escape, socket events; QA fixes: IPv6-mapped SSRF + DNS + redirects, fallback body escaping, P2002 outside tx + resume lock, email template escaping |

Final gate (2026-12-12): backend **77 suites / 339 tests PASS**, backend build 0 errors, frontend build PASS, docs links PASS.
Migrations applied to local dev DB: `20261212130000_holiday_company_date_unique`, `20261212140000_active_timer_running_unique`.

## Client Portal Team Feature (2026-12-14, plan: docs/superpowers/plans/2026-12-12-portal-team-feature.md)

| Task | Status | Evidence |
|------|--------|----------|
| P1 Schema + resolver | ✅ QA PASS | 3 models + member columns, migration `20261214120000_client_portal_team`; portal-access.test 11/11; QA PASS (ses_d8cf2f85dffefmt820BJ5jwvFO) |
| P2 Login + middleware | ✅ Done (fix pass ke baad) | type claim, Client-or-member login, actor middleware + company context; QA REJECT (role flags, runtime import) → fixes → portal 49 tests green |
| P3 Project scoping | ✅ QA PASS | Saare portal handlers resolver par, zero `project.clientId` checks left; 46 tests; QA PASS (ses_d8ce8aef3ffetRZ7sSxKGk1j2R) |
| P4 Task collaboration | ✅ QA PASS | Client assignees (project-validated), comment authorship, canManageTasks gates, staff payload clientAssignees, history client_member; 16 tests; QA PASS (ses_d8cdfe512ffeld7OUobXfs68tu) |
| P5 Staff team APIs | ✅ Done | /clients/:id/team + /projects/:id/client-members + invite email; QA verification-only reject → orchestrator evidence portal 85 tests PASS, tsc exit 0 |
| P5b Portal self-service APIs | ✅ Done | /portal/team* + project role assign (main client only); 19 tests; portal total 114 |
| P5c Resend invite | ✅ Done | POST /portal/team/:memberId/resend-invite (no temp password in response); 5 tests |
| P6 UI (portal team page + staff tabs) | ✅ Done (QA fixes lag gaye) | QA REJECT (4 items) → fixes: resend UI, milestone gating, task review bar manageTasks, members row merge; tsc baseline only |
| P7 Email notifications + docs | ✅ Done | Member task-assign emails (sirf naye assignees), 5 tests; portal 109/109 |

## Project Management Improvement Execution (2026-12-14, report: docs/audit/2026-12-14-project-management-audit.md)

| Batch | Status | Evidence |
|-------|--------|----------|
| PM-1 Backend authorization fixes | ✅ QA PASS | Timesheet scope, project update/delete guard, task relation validation + parent cycle, task-count company filter, portal billing main-client-only, portal project DTO, milestone amount mask, project clientId validation. QA PASS (ses_d8c9bf6cfffexN1CVOsNGciCrh) |
| PM-2 Socket authentication + payload filtering | ✅ Done (QA REJECT → fix pass) | Handshake JWT, authorized project/user rooms (company room staff-only), pwd fingerprint + parent-client checks, internal-comment/milestone-amount filtering; FE handshake token + reconnect. Fix verified: socket 23 tests, tsc exit 0 |
| PM-3 Frontend spine fixes | ✅ QA PASS | Shared socket events hook, single permission source + matrix merge + gating, 1000-limit truncation note, AI UI removed, real portfolio metrics, DOMPurify comments. QA PASS (ses_d8c9efd37ffe0fI1eXAQWqH923) |
| PM-4 Connected ERP (P2) | 🔄 In progress | Financials truth + search + default assignment notifications + portal→staff notifications + Slack/Teams fixes + milestone→invoice (backend); client assignee UI + contract↔project + financials align (frontend) |

Final full gate (2026-12-14): backend **100 suites / 552 tests PASS**, backend build 0 errors, frontend build PASS, docs links PASS.

## PM Improvement Round 2 (P3 depth + P4 smoothness, 2026-12-14)

| Batch | Status | Evidence |
|-------|--------|----------|
| P3a Backend depth (schema) | ✅ QA PASS (fix ke baad) | Task links/dependencies + normalized cycle check, estimate hours + rollups, watchers API, SavedView, project soft archive. QA reject (blocked_by cycle, target visibility, link mutation scope) → fixed |
| P3b Backend endpoints | ✅ QA PASS (fix ke baad) | Sprint metrics, workload, CSV import/export, approver notifications, list caps. QA reject (email XSS) → escaped |
| P4a Task surfaces (FE) | ✅ QA PASS (fix ke baad) | TaskDrawer autosave, shared TaskBoard, List view, quick add, bulk edit. QA reject (7 items) → fixed |
| P4b Global UX (FE) | ✅ QA PASS (fix ke baad) | Timer bar, ⌘K palette, mention picker, shared formatters, confirm dialogs, glass gaps, portal board clone. QA reject (timer race, ARIA) → fixed |

Final gate (2026-12-14): backend **110 suites / 616 tests PASS**, backend build 0 errors, frontend build PASS, docs links PASS.

## Multi-Country Support (2026-12-14, design: docs/superpowers/specs/2026-12-14-multicountry-design.md)

| Batch | Status | Evidence |
|-------|--------|----------|
| MC-1 Statutory engine (schema) | ✅ QA PASS (fix ke baad) | wageBaseType/period/slabMode, annualize+marginal slabs, employer tax=0, country-aware TDS dispatcher (IN same, US/GB rule-based), ptState IN-only, seed shapes. QA fixes: IN PF wage-base regression migration + platform rule API fields |
| MC-2 Posting account roles | ✅ QA PASS (fix ke baad) | PostingAccountMapping + CoaTemplateEntry.role, role resolution invoice/payment/payroll, COA apply roles, seed+backfill. QA fixes: salary_payable 2430 repoint migration, statutory selectors honored |
| MC-3 Country defaults + timezone + report currency | ✅ QA PASS (fix ke baad) | Country→currency/timezone/locale on register/onboard, real getCompanyTimezone, report PDF company currency/locale, formatNumber Intl bug |
| MC-4 Compliance framework | ✅ QA PASS | Registry exporters, EPFO stored PF/NCP=LOP/non-draft/dedupe, ESIC stats days+ceiling, country stubs 501, controller headers/400/501 |
| MC-5 Frontend country UI | ✅ QA PASS (fix ke baad) | Country-aware settings/payroll labels/report currency/compliance buttons, confirm-to-apply defaults. QA fixes: country resolution, hidden field normalization, honest toggles, aria-labels |

Final gate (2026-12-14): backend **123 suites / 690 tests PASS**, backend build 0 errors, frontend build PASS, docs links PASS.
Known remaining (documented, next rounds): Company.fiscalYearStartMonth + non-IN TDS YTD fiscal window; initializeCompanyDefaults country-gated statutory setup; seed-rules deploy wiring; SG CPF 2025 ceiling; AE/SG nationality/age-band rules; per-country compliance filing formats.

## Microsoft 365 + Slack Integration Suite (2026-12-15, design: docs/superpowers/specs/2026-12-15-microsoft365-slack-integration-design.md)

| Wave | Status | Kya aa gaya |
|------|--------|-------------|
| W1 Microsoft SSO | ✅ QA PASS (fix ke baad) | Login page Microsoft button, signed-state OAuth, pre-existing user + domain whitelist, per-tenant config (secret encrypted/masked), GET config Company/read |
| W1 Email 365 token | ✅ QA PASS | Refresh token server-side encrypted save, rotation, single-flight refresh, generic HTML (no token leak), settings Connect button |
| W2 Graph foundation + Teams | ✅ QA PASS (fix ke baad) | graph.client + graph-token.service (single-flight, encrypted), Settings → Integrations connect flow, Teams channel messages via Graph, threaded replies |
| W3 Calendar + Storage | ✅ QA PASS | Outlook Calendar sync (task/milestone due dates, idempotent event id mapping), OneDrive/SharePoint storage provider (s3|microsoft), settings UI |
| W4 Directory + Slack | ✅ QA PASS | Directory preview/import (company routes), Slack OAuth install + encrypted token, events signature/timestamp verification, bot-token outbound, FE polish (Slack card, Directory modal, Calendar sync, storage provider) |

Final gate (2026-12-15): backend **134 suites / 823 tests PASS**, backend build 0 errors, frontend build PASS, docs links PASS.
Deferred minors (ledger): Slack install JSON RMW race, directory employeeId race, signing secret needs team_id (tenant-only secret edge), project-level Slack button fixed to backend flow, minor 9px contrast, Directory stale selections on error.

## API Workspace / Postman Replacement (2026-12-16, design: docs/superpowers/specs/2026-12-16-api-workspace-design.md)

| Phase | Status | Evidence |
|-------|--------|----------|
| A1 Schema + ACL resolver | ✅ | 8 models + migration; folder-chain inheritance, defaults, 48 tests |
| A2 Collections/folders/requests CRUD + tree | ✅ | Access-filtered tree, validation, dual-actor project routes, 32 tests |
| A3+A5 Environments + Docs | ✅ | Secret encrypt/mask, docs tree/CRUD, request detail masking, 23 tests |
| A4 Execution engine | ✅ | SSRF guard, redirects off, timeout/size cap, sanitized history, rate limit, 15 tests; routes mounted |
| A6 Access grants | ✅ | Collection/folder grants, manage-only, target validation, 13 tests |
| A7 Postman import/export | ✅ | v2.1 parser/mapper, limits/warnings, env import, 14 tests; router mounted |
| A8 Frontend | ✅ (QA fixes ke baad) | Workspace UI, portal UI, access matrix, import/export, env editor |
| QA backend | ✅ (fix pass ke baad) | 6 fixes: response masking, secrets at rest + nested audit redaction, history sanitization, manage-level semantics, atomic activation, decrypt test |

Final gate (2026-12-16): backend **157 suites / 1146 tests PASS**, backend build 0 errors, frontend lint exit 0 (0 errors), frontend build PASS, docs links PASS.

## Final Hardening Wave (2026-12-17)

| Batch | Status | Evidence |
|-------|--------|----------|
| PM-6 residual backend security | ✅ QA PASS (fix ke baad) | SAML issuer/expiry/replay, password policy sab flows, role validation + system-role guard, plan alias single source, email deep merge, JournalEntry company+reference unique + revenue currency convert, signed storage URLs. QA reject ('' reference regression) → normalize fix + test |
| FE-CLEAN frontend cleanup | ✅ QA PASS | ₹ 31→2 (comments), toLocale 178→1 (fallback), dead files/deps deleted (react-beautiful-dnd uninstalled), glass PM pages, AlertDialog trap, Recharts+calendar code-split, contexts→context merge, permission union 49 modules |
| Docs drift sync | ✅ Done | 15 markdown files, counts 142 models / 73 route files / 90 controllers / 43 services / 92 migrations, stale Gotchas corrected |

Final gate (2026-12-17): backend **188 suites / 1334 tests PASS**, backend build 0 errors, frontend lint 0 errors, frontend build PASS, docs links PASS.

## Multi-Country Leftovers (2026-12-17, hybrid direction: platform defaults + tenant configure)

| Kaam | Status | Notes |
|------|--------|-------|
| Fiscal year config | ✅ | `Company.fiscalYearStartMonth/Day` (country backfill), shared `utils/fiscal-year.ts`, TDS YTD/remaining months har country me fiscal window se; GB 6 Apr support |
| Non-IN statutory defaults | ✅ | `initializeCompanyDefaults` country-gated; non-IN ko Indian PF/ESI/PT nahi; components active StatutoryRule codes se; posting-role account ids |
| SG CPF / AE nationality | ✅ | CPF 2026 age bands (verified cpf.gov.sg), eligibility JSON + Employee nationality/residency/DOB context; AE social security sirf nationals |
| Per-country filing formats | ◐ Framework ready, files pending | Exporter registry + **preflight missing-fields report**; US/GB/AE/SG files abhi 501 kyunki registration IDs/employee identifiers missing the (hybrid config se tenant fill karega; fake filing data kabhi nahi) |
| Configurable registrations | ✅ | `Company.taxRegistrations`, `Employee.statutoryIdentifiers` (encrypted, masked, merge-preserve) + settings/employee UI |
| Platform rule API eligibility | ✅ | eligibility create/update/apply preserved, validation; statutory unique index dropped (age bands) |

Final gate: backend **207 suites / 1479 tests PASS**, backend build 0 errors, frontend lint 0 errors, frontend build PASS, docs links PASS.

## Improvement Batches (2026-12-18) — onboarding, API workspace ACL, integration tests, context docs

| Kaam | Status | Evidence |
|------|--------|----------|
| Onboarding (Batch 4) | ✅ | checklist 6 steps (company-scoped), dismiss/reset (`User.onboardingDismissedAt`), dashboard card, 3-step skippable wizard, EmptyState 8 pages, setup guide link. Live: 6/6, dismiss→true→reset→false, 401 bina auth |
| API Workspace ACL fix | ✅ | Admin without Employee row 403 tha → staff default role-based manage (Admin/platform/Project update-delete, company-scoped), ad-hoc execute single-sourced helper. Live round-trip: collection/folder/request/execute(200 httpbin)/history/delete; zero-collection ad-hoc 200 |
| Integration test layer (Batch 8) | ✅ | real Postgres (2 suites / 9 tests), jest.integration.config.js, test-db-setup.sh, unit exclusion, CI integration job |
| Postman import/export | ✅ verified | v2.1 JSON import live: 1 folder, 2 requests, 0 warnings; export route project-scoped |
| Master-prompt context docs | ✅ | docs/context/ 11 files (thin indexes + DEPENDENCY_MAP/KNOWN_ISSUES/GLOSSARY), docs links PASS |

Final gate (2026-12-18): backend **210 suites / 1561 tests PASS**, backend build 0 errors, frontend lint 0 errors, frontend build PASS, docs links PASS.

**Next:** remaining task-list batches (5 settings reachability, 6 mobile+a11y, 7 accounting screens, 9 observability, 10 SaaS correctness); T13 history adoption ka user decision pending (push forbidden).

## Improvement Batches Round 2 (2026-12-18) — sharing ACL, accounting screens, settings, observability, nav, a11y

| Batch | Status | Evidence |
|-------|--------|----------|
| API Workspace advanced sharing (spec `docs/superpowers/specs/2026-12-18-api-workspace-sharing-and-member-permissions.md`) | ✅ | `ApiDocAccess` + migration, doc resolver, doc grant APIs (staff+portal), portal member write surface edit/manage, access matrices staff & portal settings, doc share UI. api-workspace 8 suites / 224 tests |
| Accounting completion (contract `docs/superpowers/specs/2026-12-18-accounting-screens-contract.md`) | ✅ | CreditNote (posting + apply), BankStatement import/match/unmatch, GSTR-1 JSON/CSV, expense approval audit + 10 FE routes. accounting 5 suites / 51 tests, migrations 102 |
| Settings reachability (D3) | ✅ | timezone/locale persist, clearable geo-fence/ledger lock, security page + change-password, seat-limit invite, plan-aware sidebar, users/attendance endpoint fixes, forgot-password links |
| Observability (A8+A9+A10) | ✅ | request-id logger, /metrics, trust proxy, Redis limiter store fallback, prod healthchecks + log rotation. 41 tests |
| Mobile & a11y (C2/C3) | ◐ | 8 dense pages card layouts, mobile search, Select combobox, toast live regions, 9 modals migrated (≈45 remain), contrast fixes |

Final gate (2026-12-18): backend **225 suites / 1731 tests PASS**, backend build 0 errors, frontend lint 0 errors, frontend build PASS, docs links PASS.

**Next:** Batch 6 remainder (2 dense pages, ~45 modals), E-series hygiene, T13 adoption decision (push forbidden), manual smoke testing.

## Code & Docs Hygiene (E2+E4+E5) (2026-12-18)

| Task | Status | Evidence |
|------|--------|----------|
| E2 Counts single source + docs refresh | ✅ | `scripts/doc-counts.sh` = single source (models 148, migrations 102, routes 74, controllers 92, services 45, FE pages 187, FE components 128, BE test files 227, companyId 66); README/AGENTS/okf maps/docs/context refreshed; `python3 scripts/check-doc-links.py .` PASS (87 links) |
| E4 CONTRIBUTING/LICENSE/PR template/dependabot | ✅ | `CONTRIBUTING.md`, `LICENSE` (ISC — backend/package.json license field se), `.github/PULL_REQUEST_TEMPLATE.md`, `.github/dependabot.yml` (npm backend+frontend, github-actions weekly; YAML validated) |
| E5 Pre-commit hooks | ✅ | Root `package.json` (husky + lint-staged), `.husky/pre-commit` (executable), `scripts/check-secrets.sh` (staged scan: fake AWS key, private key, generic secret aur .env value detect hua; clean file OK). `npm install` nahi chalaya |

**Not verified:** husky install aur lint-staged run (root/`frontend` me `npm install` chahiye), backend lint (backend me koi eslint/prettier config nahi hai), LICENSE copyright holder/year confirm karna.

