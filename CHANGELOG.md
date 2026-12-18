# Changelog

## 2026-12-18 (Round 2) — API sharing ACL, accounting screens, settings/security, observability, plan-aware nav, mobile+a11y

- **API Workspace sharing:** `ApiDocAccess` model + doc-level resolver (explicit grant > defaults), doc grant APIs for staff and portal, portal member write surface (folders/requests/docs/environments) gated by `edit`/`manage`, access matrices in staff and portal project settings, doc share controls.
- **Accounting completion:** credit notes (posting + apply-to-invoice), bank statement import/match/unmatch, GSTR-1 JSON/CSV export, expense approval audit trail, plus frontend screens for all four (contract: `docs/superpowers/specs/2026-12-18-accounting-screens-contract.md`).
- **Settings reachability:** timezone/locale editable and persisted, clearable geo-fence and ledger lock, security page with change-password, invite seat limits enforced fail-closed, plan-aware sidebar with upgrade CTAs, corrected users/attendance endpoints and forgot-password links.
- **Observability:** structured request-id logger, Prometheus `/metrics`, trust-proxy hop resolution, Redis rate-limit store with in-memory fallback, prod healthchecks + log rotation.
- **Mobile & a11y:** card layouts on 8 dense tables, mobile search, ARIA combobox Select, toast live regions, 9 modals migrated to Dialog, computed contrast fixes.

Verified: backend 225 suites / 1731 tests PASS, backend build 0 errors, frontend lint 0 errors, frontend build PASS, docs links PASS.

## 2026-12-18 (Improvement batches) — onboarding, API workspace ACL, integration tests

- **Onboarding (D2):** company-scoped `GET /api/onboarding/checklist` (6 setup steps), per-user `POST /dismiss|reset` (`User.onboardingDismissedAt`), dashboard Getting Started card, skippable 3-step setup wizard, shared `EmptyState` on 8 key pages, Setup Guide link in settings.
- **API Workspace ACL fix:** company admins without an Employee row were denied (`403 API access denied`) on folder/request/execute. Staff defaults now grant `manage` for in-scope roles with full project control (Admin role, platform role, Project update/delete) before Employee+ProjectMember fallback; ad-hoc execute reuses the same single-sourced default (zero-collection projects included). Live-verified round-trip against the running backend.
- **Integration test layer:** real-Postgres Jest config, `scripts/test-db-setup.sh`, tenant-scoping and journal-balance suites, unit-suite exclusion, CI integration job.
- **Master-prompt context docs:** `docs/context/` thin verified indexes over `okf/` + genuine new DEPENDENCY_MAP / KNOWN_ISSUES / GLOSSARY.

Verified: backend 210 suites / 1561 tests PASS, backend build 0 errors, frontend lint 0 errors, frontend build PASS, docs links PASS.

## 2026-12-12 (Phase A) — Security & money-integrity fixes (audit se)

Full audit (`docs/audit/2026-12-12-full-audit-report.md`, 9 parallel subagents) ke baad Phase A ke garambh fixes, har task QA-reviewed (details `PROGRESS.md`):

### Security
- Auth: invite se system-role assign nahi ho sakti (Super Admin escalation band), role assignment ownership checks, register ka cross-tenant Admin fallback hataya, platform-admin pehchan ab naam + `isSystem` flag par, `PUT /auth/:id` company-scoped.
- Secrets strip: Company ke `emailConfig/paymentConfig/storageConfig/ssoConfig` aur `Client.password` ab login/profile/company/public/portal responses me serialize nahi hote; audit redaction me config keys bhi.
- Bina-auth surfaces band: `/api/automation/*` triggers ab POST + platform-admin only; invoice by-id public routes hataye (token routes guarded hain); contract PDF par auth; portal contract sign/view ownership-checked.
- Cross-tenant by-id sweep: projects (sub-resources, members), timers ownership, task comments/history visibility, FnF, interviews/offers, salary components, quotations/leads (`getScopedWhereClause` company injection), documents templates/lookups.
- Settings/company/SAML write routes ab Company module permission se guarded.
- Payment verification: gateway order company-scoped, amount/currency compare, overpay guards, platform checkout order-binding, webhook raw-body signatures `timingSafeEqual` + fail-closed.

### Money / data integrity
- Journal create guards (accounts company-owned, ≥2 lines, positive amounts, system-reference reject manual path), `deleteLedgerPostings` company-scoped + posted-only.
- Contract update field whitelist + content lock after company signature.
- Leave: atomic conditional transitions, reject-from-approved restore, overlap detection, admin-assign target checks, carry-forward permission + tx + no allocated overwrite.
- Payroll: PT rule-engine object/Infinity/ptState fix + employer=0, exact statutory toggle codes (SG CPF safe), PF/ESI defaults ON (create paths), TDS fixed-component double-count band, approve journal unified/balanced/company-scoped, employer contributions Phase B.
- Email: atomic claim (no duplicate sends), stuck-row reaper, explicit provider timeouts.

### Frontend
- LMS courses hooks-violation crash fixed, superadmin pages client-gated, project permission matrix manager/lead, notification socket leak + polling fix, 14 dead files deleted, `moment`/`@react-pdf/renderer` removed, calendar date-fns localizer.
- Single-tunnel support: Next rewrites `/api` + `/uploads` to backend (`API_PROXY_TARGET`), `NEXT_PUBLIC_API_URL` tunnel origin; Socket.IO single-tunnel me nahi (polling fallback).

## 2026-12-17 (Hardening wave) — residual security, FE cleanup, docs sync

- **Backend security**: SAML issuer/expiry/assertion replay; shared password policy across all account flows; role module/level validation + platform-only system-role edits; single plan-module alias normalizer; email config deep merge; `JournalEntry @@unique([companyId, reference])` (empty reference normalized to NULL) + subscription revenue currency conversion; signed storage URLs for portal documents.
- **Frontend cleanup**: shared money/date formatters everywhere (31→2 ₹ comments, 178→1 raw date calls), dead files and duplicate libs removed, `react-beautiful-dnd` uninstalled, glass coverage for PM pages, AlertDialog focus trap, Recharts/calendar code-split, `contexts/` merged into `context/`, permission union synced to backend 49 modules.
- **Docs**: 15 OKF/HANDOFF/TASK_TRACKER files synced to current code (142 models, 73 route files, 90 controllers, 43 services, 92 migrations).

### Verification
- Backend Jest: **1334 tests / 188 suites PASS** · Backend build: 0 TS errors · Frontend lint: 0 errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-17 (Multi-country leftovers) — hybrid fiscal/eligibility/config

- Fiscal-year configuration per company (`fiscalYearStartMonth/Day`, country backfill) with one shared fiscal helper driving TDS YTD/remaining months for all countries (India regression preserved).
- Statutory eligibility (`StatutoryRule.eligibility`) + employee nationality/residency/DOB context: SG CPF 2026 age bands (verified rates), AE social security restricted to nationals, no silent flat fallback.
- Country-gated `initializeCompanyDefaults` (no Indian statutory config for non-IN tenants), non-IN salary components derived from active statutory rules, posting-role account ids.
- Configurable registrations (`Company.taxRegistrations`) and employee statutory identifiers (encrypted, masked, merge-preserve) + settings/employee UI.
- Compliance preflight report (missing company/employee fields per country) before exports; honest per-country exporter stubs until data exists.
- Platform statutory rule API preserves eligibility; statutory rule unique index replaced to allow age bands.

### Verification
- Backend Jest: **1479 tests / 207 suites PASS** · Backend build: 0 TS errors · Frontend lint: 0 errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-16 (API Workspace) — in-house Postman replacement

- Project-scoped API collections (nested folders, requests), environments with encrypted secret variables, per-level documentation and docs tree.
- Member-wise access control for staff and client portal team members (`view < execute < edit < manage`, folder inheritance, nearest grant wins, encrypted secrets at rest, masked responses).
- Server-side API execution (SSRF-guarded, redirects off, timeout/size caps, variable substitution, auth apply, sanitized request history, rate limit).
- Postman Collection v2.1 import/export and environment import; workspace and portal UIs, access matrix, import/export wiring.

### Verification
- Backend Jest: **1146 tests / 157 suites PASS** · Backend build: 0 TS errors · Frontend lint: 0 errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-15 (Custom workflows + Slack credentials)

- **Per-project custom task workflows**: `ProjectStatus` model (category todo/in_progress/review/done, portalVisible, default), CRUD/reorder endpoints with manager guard, task status validation against project workflow (legacy fallback), portal-safe status mapping and hidden-status 404s, default-status resolution across task/portal/Slack/Teams creation, transactional project create+seed.
- **Slack app credentials**: per-company Slack client id/secret/signing secret settings API (masked read, encrypted merge-only save) + Integrations UI card with redirect/events URLs.
- **Task visibility**: `Task.visibility` (internal|client) with portal read+write parity and dashboard stats filtering.
- **Attachment versioning**: task document replace endpoint (version history in metadata, old file retained).
- **Project activity trail**: `ProjectActivity` model, recorder on task/milestone/sprint/epic/member/status mutations, paginated activity endpoint, project detail feed.
- **CSV custom statuses + iCal**: task import validates project workflow keys; `GET /projects/:id/calendar.ics` RFC-compliant feed.
- **Workflow UI**: project settings status editor, dynamic board columns, drawer status options, iCal download.

### Verification
- Backend Jest: **870 tests / 136 suites PASS** · Backend build: 0 TS errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-15 (Microsoft 365 + Slack) — integrations suite

- **Microsoft SSO login**: signed-state OAuth, per-tenant config (encrypted/masked), domain whitelist, login page button.
- **Microsoft 365 email**: server-side encrypted refresh token, rotation + single-flight refresh, settings connect flow (no more `.env` token copy).
- **Graph foundation + Teams**: shared Graph client/token service, Teams channel messages and threaded replies via Graph, Settings → Integrations connect/disconnect.
- **Outlook Calendar sync**: project task/milestone due dates → calendar events with idempotent event-id mapping.
- **OneDrive/SharePoint storage**: `s3 | microsoft` storage provider abstraction with Graph upload/download/delete/URL and provider-aware settings/test.
- **Directory sync**: Microsoft 365 users preview and import into Employees.
- **Slack**: OAuth install with encrypted bot token, events webhook signature + replay verification, bot-token outbound, frontend Slack card and directory/calendar/storage UI polish.

### Verification
- Backend Jest: **823 tests / 134 suites PASS** · Backend build: 0 TS errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-14 (Multi-Country) — statutory engine, posting roles, country defaults, compliance framework

- **Statutory engine**: `StatutoryRule.wageBaseType/period/slabMode` (migration), annualized marginal slab evaluation, tax employer share 0, country-aware payroll TDS dispatcher (India path preserved; US/GB rule-based), `ptState` India-only, seed shapes for IN/US/GB/AE/SG.
- **Posting account roles**: `PostingAccountMapping` + `CoaTemplateEntry.role`, invoice/payment/payroll posting role-resolved (hardcoded account codes removed), COA templates assign roles, backfill + `salary_payable` repoint migration.
- **Country-driven defaults**: register/onboard derive currency/timezone/locale from country; real `getCompanyTimezone`; report PDFs in company currency/locale.
- **Compliance framework**: exporter registry (EPFO/ESIC corrected: stored PF, NCP = LOP, non-draft, dedupe, ESIC stats days + ceiling); US/GB/AE/SG country hooks return clear 501 instead of fake data.
- **Frontend**: country-aware settings/payroll config/report currency/compliance export buttons with confirm-to-apply defaults.

### Verification
- Backend Jest: **690 tests / 123 suites PASS** · Backend build: 0 TS errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-14 (PM Round 2) — P3 depth + P4 smoothness

- **Backend depth**: task links/dependencies (normalized blocks/blocked_by cycle detection, isBlocked/blockerCount), task estimate hours + logged/remaining rollups, watchers API + comment notifications, SavedView model + API, project soft archive, sprint metrics (velocity/burndown approximate), workload endpoint, CSV import/export (tasks/projects/timesheets), approver notifications on timesheet submit, list caps.
- **Frontend smoothness**: TaskDrawer with debounced partial autosave, shared TaskBoard (single implementation for project + global boards), Board/List view with server pagination, per-column quick add, expanded bulk edit, global timer bar, ⌘K command palette, Lexical mention picker (backend-compatible mention HTML), shared formatCurrency/formatDate utilities, portal confirm dialogs, glass-theme gaps, portal kanban drag clone.
- QA-driven fixes: blocked_by inverse cycle + target visibility + link mutation scope (backend), email HTML escaping, timer pause race + ARIA listbox (frontend), bulk-assignee safety, sprint filter reset, autosave flush/stale-response guards, Dialog-based bulk overlay, read-only field gating, PageHeader (frontend).

### Verification
- Backend Jest: **616 tests / 110 suites PASS** · Backend build: 0 TS errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-14 (Project Management Improvements) — audit se P1/P2 batches

- **Authorization**: timesheet decision scope, project update/delete scope, task relation validation + parent cycle, task-count company filter, portal billing main-client-only, portal project payload DTO, milestone amount masking, project clientId validation.
- **Socket security**: handshake JWT auth, authorized room joins (company room staff-only), password fingerprint + parent-client checks, internal-comment/milestone-amount/description filtering; FE handshake token + reconnect.
- **Frontend spine**: shared project socket events hook, single permission source + merged matrix + gated mutating UI, 1000-limit truncation notes, broken AI calls removed, real portfolio metrics, DOMPurify comment rendering.
- **Connected ERP**: project financials truth (invoice status filter, timesheet cost, masking), search includes projects/tasks/milestones, default assignment notifications (all assignees), portal issue → staff notifications, Slack/Teams fixes + integration token handling, **milestone → invoice billing** (migration `20261214130000_milestone_invoice_link`), client assignee UI, contract↔project UI, financials alignment, milestone billing UI, filter debounce.

### Verification
- Backend Jest: **552 tests / 100 suites PASS** · Backend build: 0 TS errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-14 (Portal Team) — Client sub-users + project collaboration

- Naye models `ClientTeamMember`, `ProjectClientMember`, `TaskClientAssignee` + comment/history member authorship (migration `20261214120000_client_portal_team`).
- Portal login ab Client ya member (type claim, legacy tokens compatible); `authenticateClient` actor-aware + company context.
- Saare portal handlers `accessibleProjectWhere` resolver par; main client sab projects, member sirf assigned.
- Task collaboration: client assignees (project-validated), member comments/history, role flags (manageTasks/reviewMilestones/uploadDocuments/comment), staff payloads me `clientAssignees`, member task-assign emails.
- Staff UI (client Team tab, project Client team section) + portal Team page (main client admin), resend invite.

### Verification
- Backend Jest: **453 tests / 84 suites PASS** · Backend build: 0 TS errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-12 (Flow-fix) — HRMS + project/task management flows

- **HRMS leave**: approval-time LOP recompute, cross-month/year limits aur balance split, single day-walk helper (preview = actual), sandwich sirf interstitial, half-day validation, roster→shift→offDays precedence, accrual eligibility (DOJ/accrualStartMonth pro-rata), probation canonical seeding + reset on extension; cross-year restore drift fix.
- **HRMS attendance**: night-shift checkout, GPS mandatory jab office configured ho, duplicate punch 409 (concurrent samet), manual marking scope+whitelist+audit, muster exited-employees window + precedence, DB-side employee pagination, FnF math edges, department transfer leave reconcile, Holiday `@@unique([companyId,date])` migration, company-timezone date-only helpers.
- **Project/task management**: checkProjectAccess permission fix, bulk-update automation/socket/history, secondary-assignee automation+permissions, timer advisory lock + partial unique index, timesheet per-entry approve/reject results + N+1 fix + self-approval ban, project detail aggregate queries, automation SSRF guard (IPv4/IPv6/DNS/redirects) + HTML-escaped emails + case-insensitive conditions, missing socket events.

### Verification
- Backend Jest: **339 tests / 77 suites PASS** · Backend build: 0 TS errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-12 (Phase B) — Audit bugs ka next batch fix

Audit report ke bache hue Critical/High bugs (details `PROGRESS.md` + report):
- **B1a Security**: PII encryption fail-closed (prod), Microsoft OAuth callback se secret/token leak + XSS band, reconciliation mark company-scoped+RBAC, TaxRate cross-tenant fetch band, public careers apply hardening (company job se, dedupe, strict limiter).
- **B1b Money/auth**: subscription expiry enforcement (status+dates+nightly job), password-change se purane JWT revoke (staff+client), email normalization, tax-declaration approval + current-FY TDS, TDS slab corrections (old-regime continuity, new std deduction ₹75k, marginal relief, surcharge).
- **B2a Leave/Payroll**: canonical leave-balance seeding, accrual/probation transactional, carry-forward prior-year math, employer PF/ESI persist + GL posting (migration), Payroll unique + atomic upsert, process N+1 hoist.
- **B2b Invoice/CRM**: inclusive-tax rounding, loud posting plug guard, single idempotent quotation→invoice conversion, atomic invoice numbering + retry, recurring snapshot fidelity; contract sign order, lead convert consolidation, currency nearest-prior rate + loud failure.
- **B3 Platform**: session-level cron lock poore job ke liye + CronJobRun records, email attachments S3 persist (retry-safe), 19 composite + 8 trigram indexes (4 migrations); sabhi `new PrismaClient()` src me shared extended client par; frontend a11y (focus trap, kanban keyboard moves, labels).

### Verification
- Backend Jest: **245 tests / 53 suites PASS** · Backend build: 0 TS errors · Frontend build: PASS · Docs links: PASS.

## 2026-12-12 (Night) — Liquid Glass themes + UX smoothness

- Naye UI themes: **Liquid Glass** (light) aur **Liquid Glass Dark** (`context/ThemeContext`, CSS-variable tokens, `.glass-*` utilities, Switcher 3 jagah). Default theme untouched.
- Backend minors: journal reference rename guard, `@types/bcrypt` removed (lock synced).
- Portal team implementation plan: `docs/superpowers/plans/2026-12-12-portal-team-feature.md`.
- (Ongoing: AuthProvider single profile fetch + lazy loading, glass polish pass.)

### Verification
- Backend Jest: 115 tests / 24 suites PASS · Backend build: 0 TS errors · Frontend build: PASS (167 pages) · Docs links: PASS.
- Not yet: smoke/manual test cases, ESLint config, T13 git dumps cleanup (user decision).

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
