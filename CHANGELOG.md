# Changelog

## 2026-12-28 — Client Portal Hardening, Staff-Controlled API Access, Task Visibility & Mobile Responsiveness

- **Schema (`20261228130000_client_portal_hardening`):** added `Document.clientMemberId` (+ index), `ApiWorkspaceSettings.{clientApiEnabled @default(false), clientDefaultCollectionLevel @default("none"), clientDefaultDocLevel @default("none")}`, and `ApiRequestHistory.actorClientId` (+ index).
- **Staff-only Client Portal API Access:** disabled Client Portal API by default (`clientApiEnabled: false`); both main `client` and `client_member` never receive `isFullAdmin`, `canManageAccess`, or `canViewAllHistory`, and cannot edit API settings, access grants, matrices, or export secrets (`?includeSecrets=true`). Added master `Enable Client Portal API` toggle and **Main Client (Default)** controls to staff `ProjectApiSettingsPanel.tsx`; hid `canManageAccess` for `clientTeamMember` targets; made portal `/projects/[id]/settings` and `/projects/[id]/api` strictly read-only for access administration.
- **Backend security & correctness (`portal.*`, `portal-team.*`, `client.auth.*`, `contract.*`, `socket.ts`, `storage.service.ts`, `notification.service.ts`, `enforcePlanLimit.ts`):**
  - Enforced `company.isActive !== false` and active/trial `tenantSubscription` on portal login/middleware/socket; normalized `client_member` login/invite/disabled errors to `'Invalid credentials'`; added parent `client.status`/`portalAccess` checks in `forgotPassword` and `applyPasswordFromToken` (null-safe `member.client`); case-insensitive email uniqueness across `Client` and `ClientTeamMember`.
  - Split Socket.IO rooms (`project:${id}` vs `project-portal:${id}`), stripped internal task/project fields from socket payloads, restricted `portalContractRouter` to `requireMainClient`, blocked client signing `draft` contracts, included `company` in `getContractPdf`, added `buildContentDisposition` + `nosniff`, scoped `StorageService.getFileStream` by `companyId`.
  - Fixed `validatePortalUploadFile` and `validatePortalTaskFile` extension check (`.slice(1).toLowerCase()` matching dotless `TICKET_ATTACHMENT_EXTENSIONS`), validated `projectId`/permissions/MIME on uploads, persisted `Document.clientMemberId`, cleaned up API grants inside `$transaction` on `removeTeamMember`/`removeProjectTeamMember`, allowed assigning `invited` client members (blocking `disabled`).
  - Added `GET /portal/projects/:id`, `GET /portal/projects/:id/statuses` (mapping `ProjectStatus.name` → `label`), and `POST /portal/invoices/:id/pay` (using `paymentService` instead of staff `/payments/link`); fixed `getDashboardSummary` (`not: 'draft'`, partial `paidAmount` balance, category-based task counts, internal/member comments excluded), null-email quotation guard (`isOwnedQuotation` type predicate), `portal.task.controller` hidden-status/permission/`clientAssignees`/`HistoryService`/automation checks.
- **Frontend Client Portal & Staff Visibility:** polished `/portal/*` with Microsoft Fluent 2 typography, Liquid Glass safety, error/retry states, `DOMPurify` sanitization, and `320px+` mobile responsiveness (including mobile line-item cards on `quotations/[id]` & `invoices/[id]`, responsive tabs/headers/modals). Added inline **Add / Invite Client Member** modal on `/portal/projects/[id]` and staff `/projects/[id]/members`; exposed `visibility: 'internal' | 'client'` toggle in `TaskDrawer` and `"Client"` pill on `KanbanTaskCard`; rendered `clientMember.name` in `CommentItem` & `PortalTaskDetailModal`; bucketed custom statuses in `PortalTaskBoard` (including `In Review` & `Other Stages`).
- Note: Apply `20261228120000_api_workspace_enterprise` and `20261228130000_client_portal_hardening` with `npx prisma migrate deploy` when Postgres is online.

## 2026-12-28 — Microsoft 365 OAuth, Email Settings & Slack Config Fixes

- **Double-slash redirect URI (`AADSTS50011`):** added `backend/src/utils/backend-url.ts` (`getBackendBaseUrl()`) stripping trailing slashes and optional `/api` across `microsoft-auth.controller.ts`, `settings.controller.ts` (Microsoft Graph + Slack callbacks), `sso.controller.ts`, `config/passport.ts`, and `frontend/lib/utils/url.ts`.
- **Microsoft 365 Email OAuth & token refresh (`invalid_grant`):** `microsoft-auth.controller.ts` now resolves credentials from `Company.emailConfig.default` first (matching `email.service.ts`), adds `prompt=consent`, returns `redirectUri`, and shows safe non-secret diagnostic messages on failure; `email.service.ts` refreshes using delegated `Mail.Send offline_access User.Read` scopes instead of `.default`.
- **Missing `ENCRYPTION_KEY` diagnostics (Slack/Microsoft save failures):** `saveSlackConfig`, `saveMicrosoftSsoConfig`, and Microsoft/Slack OAuth callbacks now return HTTP `503` with an actionable `ENCRYPTION_KEY` message instead of generic `500`/blank error HTML when `ENCRYPTION_KEY` is missing in production; `saveSlackConfig` also returns `404` for missing company; `config/env.ts` warns loudly on startup in production; `backend/.env.example` documents `BACKEND_URL` and marks `ENCRYPTION_KEY` required in production.
- **UI & Redirect URI guides:** replaced 25 undefined `input-field` classes in `settings/email/page.tsx` with `ent-input w-full` / `ent-select`, added copyable Azure Redirect URIs + delegated permission setup guides on `settings/email`, `settings/integrations`, and `MicrosoftSsoCard`, added `Clear Token` and `invalid_grant` reconnect prompt on `settings/email`, validated `provider` in `saveProjectIntegration`, and hardened `projects/[id]/settings/page.tsx` Slack/Teams save error handling.
- **Tests:** expanded `microsoft-email-token.test.ts`, `slack-config.test.ts`, and `graph-token.test.ts` (8/8 suites, 81/81 tests PASS, `BE_TSC=OK`, `BE_BUILD=OK`).

## 2026-12-28 — Global Microsoft Fluent 2 UI/UX Polish

- **Global tokens & CSS (`globals.css`, `tailwind.config.js`):** neutral cool canvas (`#F3F5F8`), pure white elevated surfaces, hairline borders, native Microsoft Fluent font stack (`Segoe UI Variable` / `Segoe UI` / system UI), Fluent decelerate motion curves (`cubic-bezier(0.16, 1, 0.3, 1)`), multi-layer elevation shadows, calm `.ent-*` typography (replaced `9px font-black uppercase tracking-widest` shouting across forms, labels, buttons, tables, headers, badges, and stat cards), reduced-motion rules for all new animations.
- **Shared primitives (`components/ui/*`):** upgraded `Button`, `Card`, `Input`, `Textarea`, `Select`, `Label`, `Table`, `Switch`, `Badge`, `CustomSelect`, `Toast` (Lucide icons, left accent rail, pause-on-hover countdown bar, smooth slide-in/out), `ToastContainer` (mobile responsive + `pointer-events-none` wrapper), `Dialog`, `ConfirmDialog`, `Drawer` (removed placeholder subtitle, snappy 300ms Fluent slide), `AlertDialog`, `Pagination`, `ErrorState`, `EmptyState`, and `MobileCardList` — 100% identical props/APIs, upgrades all 209 screens simultaneously while keeping Liquid Glass themes intact.
- **App shell:** refined `Sidebar` nav typography/active state and `TopHeader` brand/status typography.

## 2026-12-28 — API Workspace Enterprise Overhaul (Audit + Fixes)

- **Audit & Plan:** full backend/frontend line-by-line audit found 13 Critical + 20 High + 31 Medium/Low gaps across security, pre-creation access, localhost execution, Postman/cURL IO, and 100+ member scale.
- **Schema (`20261228120000_api_workspace_enterprise`):** added `ApiWorkspaceSettings`, `ApiWorkspacePermission` (pre-creation capabilities for staff/team/client), `teamId` (`EmployeeTeam`) grants + XOR CHECK constraints on collection/folder/doc ACL tables, `version` optimistic locking, `collectionAuth`/`folderAuth`/`variables`/`examples`, personal environment scopes, and composite ordering/history indexes.
- **Backend security & localhost policy:** new `utils/api-secrets.ts` (preserves masked headers/auth on save, targeted sensitive-header regex, `enc:` envelope validation) and `utils/api-execution-policy.ts` (always blocks cloud metadata/link-local/NAT64/Teredo, env-gated localhost/CIDR allowlist, DNS-pinned agents, structured `SSRF_LOCALHOST_BLOCKED` + suggestion); fixed secret exfiltration on `POST /execute`, `Project.update='owned'` escalation, `client_member` `/api/api-workspace` list/revoke bypass, Postman plaintext import/export leaks, Prisma audit redaction + skipped `ApiRequestHistory` double-audit, zombie grant cleanup on member removal, root move checks, folder force-delete request cleanup, doc child guard, real axios stream >2MB truncation, binary base64, GraphQL/urlencoded/path params/dynamic vars, cURL import/export, batched O(N) `resolveProjectTreeAccess`, paginated `access-matrix` + atomic batch save, Redis-backed execution rate limiter, daily history retention cron, and Socket.IO `API_WORKSPACE_UPDATED`.
- **Frontend overhaul:** new `ProjectApiSettingsPanel`, `lib/api/browser-executor.ts` (`Browser Direct (Localhost)` mode + 1-click SSRF retry), rewritten `ApiAccessMatrix` (paginated, search/filter, teams, bulk/copy/CSV, solid glass sticky column), `EnvironmentPanel` (project + personal, password inputs + eye + clearSecret + import/export/duplicate), `RequestEditor` (masked header safety, JSON arrays, GraphQL/urlencoded/formdata, `inherit`/`oauth2`, `Cmd+S`/`Cmd+Enter`, dirty guard, cURL/examples/settings), `ResponsePanel` (truncated banner, cookies, HTML sandbox preview, image/binary, search), `ApiTreePanel` (search, collapse/expand all, mobile `...` menu, duplicate), `HistoryPanel` (pagination/filters/clear/mobile cards), staff/portal parity fixes (`selectedEnvId` wired to execute, portal collection CRUD & folder sharing fixed, `api` module in `project-permissions.ts`), `CustomSelect` focus-trap fix, and `MarkdownView` unique IDs + split preview.
- Note: Postgres container was offline locally during implementation; apply `20261228120000_api_workspace_enterprise` with `npx prisma migrate deploy` when DB is up.

## 2026-12-20 (D7) — HRMS/Payroll depth

- **Backend:** employee loans (EMI schedule, interest, disbursement + settlement journals), salary revisions → arrears, manual arrears + bonus with statutory preview, payroll engine hooks (frozen order, claim-before-compute, TDS `extraTaxableIncome`), FnF settlement (gratuity/encashment/notice/loan recovery, idempotent journal), Form-16 (India-only, TDS breakdown, issue numbering, PDF). 7 new models + migration 110; `Loan`/`FnF` RBAC modules.
- **Frontend:** loans page, adjustments page (revisions/arrears/bonus), FnF list + detail, Form-16 page, my-payslips tabs, payroll layout tabs + exit FnF link.
- Verified: preflight GREEN (exit 0) — backend 268 suites / 2459 tests PASS, backend build, frontend build, docs links, live health; frontend tsc 0, lint 0 errors.

## 2026-12-19/20 (D8) — CRM Deals pipeline

- **Backend:** `Deal` + `DealActivity` models; Deal CRUD with `Deal`/`DealActivity` RBAC; stage move with won/lost side effects + activity log; activities CRUD/complete (parent-deal scoped); idempotent lead→deal conversion; kanban + metrics endpoints; quotation/invoice linkage (`Quotation.dealId`, delete guarded 409).
- **Frontend:** deals API client + stage constants; create/edit + lost-reason dialogs; kanban board with drag/drop + keyboard moves and sidebar/command-palette entries; list view with filters, sorting and metrics strip; deal detail with activity timeline and linked quotations/invoices; lead convert button + quotation deal preselect.
- Verified: backend 256 suites / 2252 tests PASS, frontend tsc 0, lint 0 errors, QA PASS.

## 2026-12-19 (D6) — Helpdesk upgrade

- **Backend:** `Ticket`/`KnowledgeBase` permission modules; ticket core hardening (scope re-checks, reply authz, validation, `resolvedAt`, reply-email bug); list pagination/search/CSV export; attachments (model + upload/download/delete with caps); SLA policies + deadline computation + 10-min breach cron; portal tickets (Client/ClientTeamMember source); KB categories/articles + public help-center read with rate limiter.
- **Frontend:** Helpdesk list (shared states, Pagination, CSV export); ticket detail (attachments, internal notes, SLA card/badges, priority/assignee controls); SLA policies page; portal ticket pages; staff KB pages; portal + public help center.
- Verified: `scripts/preflight.sh` GREEN (exit 0) — backend **251 suites / 2180 tests PASS**, backend build, frontend build, docs links, live health; frontend tsc 0, lint 0 errors.

## 2026-12-18/19 (D10) — Reports expansion

- **Backend:** `JournalEntry(companyId,date)` index; shared `utils/report.ts` (366-day range guard, CSV with formula escaping/BOM, 5000-row cap + `X-Export-Truncated`); new report endpoints: day book, cash flow, account statement (running balance), GSTR-3B summary; attendance register CSV with muster extraction (golden regression) and payroll register CSV.
- **Frontend:** Day Book, Cash Flow aur GSTR-3B report pages; ledger statement server export; attendance register export on both muster pages; payroll register export; Sidebar/CommandPalette entries.
- Verified: backend 240 suites / 2018 tests PASS, backend tsc 0, frontend tsc 0, lint 0 errors, docs links PASS.

## 2026-12-18 (D9) — Import/Export UI everywhere + CSV hardening

- **Shared FE:** `lib/download.ts` (blob download, filename from Content-Disposition, BOM strip, UTF-8 check) + `ExportButton` + `ImportDialog` (drop zone, template download via Bearer, outcome summary with row errors, never auto-closes).
- **Wired:** employees bulk import (template 404 fixed), attendance import, tasks CSV export/import, projects export, timesheets server export (client CSV removed), roster CSV upload.
- **Backend hardening:** CSV formula-injection guard on text cells, UTF-8 BOM on exports+templates, BOM strip + NUL reject on importers, RBAC on bulk-import routes, roster upload 5MB limit with temp cleanup, `X-Export-Truncated` at the 5000 cap (CORS-exposed).
- Verified: backend 233 suites / 1867 tests PASS, backend tsc 0, frontend tsc 0, lint 0 errors, QA PASS.

## 2026-12-18 (D11) — Email template editor

- **Backend:** template registry (9 types + variables + defaults single source), single-pass renderer with HTML-escaped body values, deterministic resolver (`isActive` + `updatedAt desc`), `/api/settings/email-templates` API (list/types/preview/CRUD; `Company.read`/`Company.update`), 6 senders wired with unchanged hardcoded fallbacks, legacy recruitment template API removed.
- **Frontend:** email template list page, editor with variable palette + sandboxed live preview, nav consolidation (recruitment templates page ab `/settings/email-templates` par redirect karta hai).
- Verified: backend 229 suites / 1826 tests PASS, backend build 0 errors, frontend tsc 0, lint 0 errors, frontend build PASS (144/144 pages), QA PASS. Live: preview variable substitution, duplicate type 409, RBAC 401/403.

## 2026-12-18 (Backlog remainder) — B5 factories, C5 ErrorState, C6 Pagination

- **B5:** integration test factories (`tests/integration/factories.ts`: company/user/employee builders + tracked cleanup), `tenant-scoping` suite refactored; integration **3 suites / 11 tests PASS** on `applizor_erp_test` only.
- **C5:** shared `ErrorState` (role=alert, retry with focus ring) + 6 pages migrated from console/toast-only load errors to visible error + retry.
- **C6 (first half):** shared `Pagination` component (aria-current, page-size select, bounds-disabled) + 6 dense pages migrated across 5 modules; remaining ad-hoc pagers listed in the sub-task report.
- **C7:** responsive table/card standard `.agent/rules/ui-rules.md` me documented + shared `MobileCardList` primitives; credit-notes page refactored (desktop table untouched).

## 2026-12-18 (E2E smoke) — B2 Playwright

- **B2:** frontend Playwright smoke suite (`@playwright/test`, `playwright.config.ts`, `npm run test:e2e`): login render, wrong-password 401, valid login → `/dashboard`, aur authenticated dashboard load with chunk-failure console assertion. 4/4 tests PASS, repeat-each=2 par 8/8 (no flake). `test-results/` + `playwright-report/` gitignored.

## 2026-12-18 (Test hygiene) — B3 coverage thresholds + B4 forceExit

- **B3:** backend `npm run test:coverage` (jest coverage config, `collectCoverageFrom` src) with thresholds below the measured baseline (statements 47 / branches 41 / functions 53 / lines 47 vs baseline 48.53/42.3/54.3/48.48); verified full coverage run exit 0.
- **B4:** `forceExit` hataya; full suite ab bhi clean exit deta hai (225 suites / 1742 tests, EXIT=0) — koi open handle nahi.

## 2026-12-18 (Perf setup) — k6 baseline

- **A12:** `scripts/load/k6-baseline.js` (health + authenticated dashboard summary; `VUS`/`DURATION`/`BASE_URL` env; p95 + failure thresholds) aur `okf/setup-architecture.md` me "Load & Performance" docs (k6 + Lighthouse). CI wiring nahi — pehle real measurement.

## 2026-12-18 (Env docs) — .env.example templates

- Root `.env.example`, `backend/.env.example`, `frontend/.env.example` add kiye (placeholders only, koi secret nahi); `.gitignore` me `!**/.env.example` negation taaki templates track ho saken jabki real `.env*` ignored rahen. `okf/setup-architecture.md` me pointer.

## 2026-12-18 (Dependencies) — Node 22 everywhere; residual major-gated advisories accepted

- `frontend/Dockerfile.prod` node:18 → 22 (active Dockerfiles/CI pehle se 22 the).
- `npm audit fix` (no `--force`) dono sides: sirf `glob` patch hua. Baaki advisories (next 16 critical, zod 4, nodemailer 10, cashfree-pg 6, uuid, bullmq) major upgrades maangte hain → user decision 2026-12-18: abhi accept risk, planned upgrade batch me karenge.

## 2026-12-18 (Backup & DR) — uploads backup, scheduled cron, restore drill record

- **Uploads backup:** `backend/scripts/backup.sh` ab DB dump ke saath uploads bhi archive karta hai (prod volume / dev bind auto-detect, sha256, same GFS retention, optional S3 upload).
- **Scheduling:** naya `scripts/install-backup-cron.sh` (idempotent, `# applizor-backup` tagged entries) daily 02:17 backup + Sunday 03:17 restore drill; default sirf print, `--install` server par.
- **Drill record:** 2026-12-18 restore drill PASS (checksum OK, restored Company=6/User=31/Payroll=14 live ke barabar, scratch DB dropped) — `okf/setup-architecture.md` me documented.

## 2026-12-18 (Ops safety) — PR quality gates + frontend rollback

- **CI:** `pull_request` par bhi quality gates (backend typecheck+tests, integration, frontend lint+build, compose validation, docs links); deploy job sirf `main` par chalta hai; PRs par purana run cancel-in-progress ho jata hai.
- **Rollback:** deploy ab frontend N-1 image bhi retain karta hai; `scripts/rollback.sh` backend + frontend dono roll back karta hai (`ROLLBACK_BACKEND`/`ROLLBACK_FRONTEND` se single service), aur frontend rollback par host nginx static assets rolled-back image se sync hote hain.

## 2026-12-18 (Issue fixes) — API share candidates, collection/folder delete, invoice numbering, dashboard density

- **API workspace share:** access panel ab sirf project-assigned staff (project members) aur project client team members ko grant candidate dikhata hai; pehle company ke saare users (inactive bhi) aa rahe the.
- **API workspace tree:** collections aur folders par delete action (manage-level only; read-only surfaces par nahi) staff aur portal dono me — danger confirm, toast, tree refresh, aur deleted node (ya descendant) ka selection clear. Non-empty node pehle 409 deta hai; doosri "Force delete" confirmation par `?force=true` se contents samet delete hota hai.
- **Invoice numbering:** legacy global unique index `Invoice_invoiceNumber_key` hata diya jabki numbering per-company generate hoti thi → nayi company ka pehla invoice 500 deta tha. Migration `20261218203000_invoice_number_per_company`; `isOrphanSystemEntry` ab invoice/credit-note lookup `companyId` se scope karta hai.
- **Dashboard:** KPI strip `xl` par 4, `2xl` par 6 columns — 100% zoom par labels truncate nahi hote.

Verified: backend 225 suites / 1742 tests PASS, backend tsc exit 0, frontend tsc exit 0, frontend lint 0 errors.

## 2026-12-18 (Batch 6 completion) — 48 modals → shared Dialog + mobile cards on last 2 dense pages

- **Dialog migration:** 48 hand-rolled modals across superadmin (tenants, coa, rules, plans), settings (leave-types, certificate-templates), LMS, HRMS (teams, attendance, leaves), recruitment, projects, portal, quotations, CRM contracts, payroll, accounting journal, leads aur public quotation pages ab shared `Dialog` par (focus trap, Escape, scroll lock, glass theme, `aria-labelledby` title). Forms, handlers, state aur width mapping preserved; duplicated headers aur double padding hataye.
- **Mobile cards (C2):** `accounting/reports/gstr-1` (4 tabs) aur `accounting/credit-notes` par `md` se neeche card lists, desktop tables untouched, same actions/permission gates/aria-labels, mobile loading skeleton.
- **a11y leftovers:** bache hue 10 `fixed inset-0` sirf non-modal hain (rich-text dismissers, sidebar/portal nav backdrops, lazy-loading spinners, Dialog/AlertDialog/Drawer primitives khud).

Verified: frontend `tsc --noEmit` exit 0, lint 0 errors (144 pre-existing exhaustive-deps warnings), frontend build PASS, QA gate PASS (Stage 1 spec compliance + Stage 2 build/security).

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
