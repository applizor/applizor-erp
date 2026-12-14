# Applizor ERP — Recon Inventory (Verified End-to-End Exploration)

Date: 2026-12-11 · HEAD: `7dff1f4` (main, synced origin/main)

> Note (2026-12-12): Phase A fixes ke baad ye inventory historical hai. Kuch listed dead libs/components (cms/tickets/sales libs, 6 crm components, InvoiceFilterBar/EmptyState, DropdownMenu/Tabs, Layout.tsx) delete ho chuke hain aur kuch scoping bugs fix hue. Current truth ke liye `okf/` aur `PROGRESS.md` dekho.
Method: 9 parallel explorers read actual source (clusters A–I). Temp file — iska content
fresh `okf/` docs me absorb hoga, phir ye file hatayi jayegi.

## 0. Verified Counts (main agent shell, 2026-12-11)

| Item | Count | Command basis |
|---|---|---|
| Backend route files | 68 | `ls backend/src/routes` |
| Backend controllers | 81 files | `find backend/src/controllers -name '*.ts'` (incl. dead `crm/` duplicates) |
| Backend services | 33 files | `ls backend/src/services` |
| Prisma models | 123 | `grep -c '^model ' schema.prisma` |
| Prisma enums | **0** | `grep -c '^enum '` — saare status free-string |
| Migrations | 71 | `ls -d backend/prisma/migrations/*/ \| wc -l` |
| Frontend pages (`page.tsx`) | 167 | `find frontend/app -name page.tsx` |
| Frontend layouts | 10 | `find frontend/app -name layout.tsx` |
| Frontend components | 101 `.tsx` | `find frontend/components` |
| Frontend API modules | 23 | `ls frontend/lib/api` |
| Backend LOC (`src/**/*.ts`) | ~47,409 | `wc -l` |
| Frontend LOC (app+components+lib+hooks+contexts) | ~84,352 | `wc -l` |

## 1. Stack & Request Lifecycle

- **Backend**: Express 4 + TypeScript (commonjs, `rootDir: "."` → build output `dist/src/server.js`),
  Prisma 5.22 + PostgreSQL, port **5000**. Scripts: `dev` (swagger gen + prisma generate + tsx watch),
  `build` (swagger + tsc + swagger.json copies), `start` = `node dist/server.js` ⚠️ (asal output
  `dist/src/server.js` — start path mismatch, Cluster A gotcha).
- **Frontend**: Next.js **14.0.4** App Router + React 18, port **3000**, axios, Tailwind 3.4 (hand-rolled
  shadcn-style UI — **no Radix/clsx/cva**, `cn()` is plain join), Lexical editor, socket.io-client.
  `next.config.js`: `ignoreBuildErrors + ignoreDuringBuilds = true` (build gate disabled).
- **PDF**: Gotenberg Chromium (`POST /forms/chromium/convert/html`) HTML→PDF + LibreOffice docx path +
  pdf-lib letterhead overlay — live code path (`pdf.service.ts`); GOTENBERG_URL required env.
- **Queue/Realtime**: BullMQ/Redis only if `REDIS_URL` set, warna inline fallback; 30s email sweep bhi
  chalti hai. Socket.IO rooms `company:/project:/user:` — **koi socket auth nahi**.
- **Request flow**: Next page → axios (`lib/api.ts`, Bearer from localStorage) → Express CORS/helmet/
  rate-limit → route mount → `authenticate` (JWT verify, user+roles+employee load, inactive/suspended
  reject) → AsyncLocalStorage `companyContextStore` → Prisma `$extends` extension auto-scopes har
  `companyId`-wale model par + har mutation par AuditLog → controller (PermissionService checks) →
  service → PostgreSQL / S3 / Gotenberg / gateway → JSON (`errorHandler` raw message bhi prod me deta hai).
- **Health**: `GET /health` hamesha 200 (DB fail par bhi, `status` field badalta hai). `GET /api/system/docs`
  raw swagger JSON deta hai (UI nahi); swagger-autogen sirf `server.ts` scan karta hai, koi `#swagger`
  annotation code me nahi.

## 2. Backend Core (Cluster A)

- `server.ts` (368 lines): CORS (FRONTEND_URL + localhost:3000/3001), helmet (CSP off), rate limiters
  (`tenantApiLimiter` /api/ 1000/15min prod, `authLimiter` login/register 30/15min; `apiLimiter` import
  hota hai par mount nahi), body 50mb, passport init, `/uploads` static (`ACAO: *`), scheduler init
  pre-listen, `initEmailQueue()` + `bootstrapAllEmailTemplates()` listen ke andar (unawaited).
  Duplicate mounts: `/api/employees` (employee + experience-letter), `/api/accounting` (accounting +
  reconciliation), bare `/api` (integration) mid-chain.
- **Middleware** (`src/middleware/` 8 files): `auth.ts` (`authenticate`, `checkPermission(module,action)`,
  `authorize(roles)`, `combinedAuth` — zero usage), `client.auth.ts` (portal), `superadmin.ts`
  (`requireSuperAdmin`: Super Admin/Platform Admin), `enforcePlanLimit.ts` (maxUsers/maxStorageGb,
  `requireFeature` fail-closed, `requireModule` fail-open jab enabledModules null), `rateLimiter.ts`
  (JWT decode se tenant key — par token me companyId claim hota hi nahi, isliye effectively per-user),
  `validate.ts` (Zod, routes me unused), `errorHandler.ts` (`AppError`, `asyncHandler`), `upload.ts`
  (multer memory 10MB, koi type filter nahi — utils/upload.ts me 6 typed variants alag).
- **Prisma extension** (`src/prisma/client.ts`): DMMF se tenant models auto-detect, queries me companyId
  inject, `findUnique→findFirst` rewrite, create par companyId fill (explicit value overwrite nahi),
  `StatutoryRule`/`Holiday` global rows (`companyId:null`) special-case, AuditLog exempt + har mutation
  par fire-and-forget audit row (password/token redact).
- **Socket** (`socket.ts`): single namespace, CORS permissive (non-prod me blocked origin bhi allow),
  `join-company/project/user` bina kisi membership check ke, `emitToUser` helper hai hi nahi.
- **Utils**: `jwt.ts` (secret fallback hardcoded `'your-super-secret-jwt-key-change-in-production'`,
  `verifyToken` unused), `password.ts` (bcryptjs — native bcrypt dep bhi hai, unused), `crypto.util.ts`
  (AES-256-GCM PII, bina ENCRYPTION_KEY plaintext passthrough!), `formula-evaluator.ts` (**`eval()`** par
  sanitized string), `context.ts` (AsyncLocalStorage), `http.ts` (Content-Disposition sanitize — latest commit).
- **Bypass-list inconsistency**: `authenticate` suspension-exempt = Super Admin/Platform Admin;
  `checkPermission` bypass = Admin/Super Admin; `PermissionService` bypass = Super Admin/Admin/Administrator;
  frontend `usePermission` = admin/administrator (Super Admin ko UI deny ho sakta hai jab API allow kare).

## 3. Database (Cluster B) — 123 models, 0 enums

Domain counts: Auth 4 · Company 2 · HRMS 19 · Payroll 9 · Accounting 11 · CRM/Sales 23 · Projects 17 ·
Recruitment 7 · LMS 11 · Documents 4 · Helpdesk 3 · Platform/SaaS 10 · Misc 3 = **123**.
Conventions: sab `id uuid`, money `Decimal(12,2)` (ledger 15,2; FX 18,8), 59 models ke paas companyId,
64 bina (parent-scoped ya global), **soft-delete bilkul nahi** (isActive 35 models par disable flag hai),
131 Cascade + 8 SetNull deletes, 98 models PascalCase tables (sirf 25 par `@@map` snake_case).
Seeders: sirf `backend/prisma/seed.ts` wired hai (admin `admin@applizor.com`/`password123`, company
"Applizor Softech LLP", TenantPlans, COA/statutory seeds, platform books). 13 aur seeder files hain —
3 unwired "seed everything" duplicates (ek to current schema par broken), lookup seeders overlap karte hain,
duplicate seed me password `admin123` hai. ⚠️ `schema.prisma.bak` + `accounting_schema_part.txt` confusion traps.

## 4. Frontend Shell (Cluster I)

- Layouts: root (Toast>Alert>Confirmation>Socket providers — `context/` vs `contexts/` split!),
  `(main)` (client auth gate: `useEffect` token check, sidebar+TopHeader), portal (apna gate),
  7 nested tab layouts. Root `middleware.ts` **auth nahi karta** — host whitelist routing hai,
  non-allowed host `/_sites/<host>` rewrite karta hai jahan route exist hi nahi karta.
- **Sidebar = module map** (`components/Sidebar.tsx:78-169`, 70 items): Main 1 (Dashboard) · HRMS 16 ·
  Recruitment 5 · CRM 6 · Finance 1 (Invoices) · Payroll 9 · Accounting 7 · Operations 7 · LMS 5 ·
  Settings 7 · Platform Admin 6 (Super Admin only). Permission-filtered (`usePermission().can`),
  student role ko sirf 4 items (renamed).
- Auth: token+user `localStorage` me (cookies/fe refresh tokens kahin nahi), 401 interceptor clear+redirect.
  Permission UI: `usePermission` (47 files), `PermissionGuard` (24), `AccessDenied` (22),
  `useProjectPermissions` (project role matrix).
- API layer: axios `lib/api.ts` + 23 modules `lib/api/*.ts`. **Duplicates**: `employeesApi` do jagah
  (`employees.ts` vs `hrms.ts`), DocumentTemplate types do jagah, `useCurrency` do alag implementations,
  `lib/locale.ts` + exit page raw `fetch('/api/...')` (baseURL bypass).
- Pages 167 grouped: standalone/auth/public 7 · (main) singles 10 · hrms 26 · settings 18 · projects 14 ·
  payroll 14 · portal 11 · accounting 8 · crm 8 · leads 6 · lms 6 · superadmin 6 · quotations 7 ·
  recruitment 7 · invoices 4 · clients 4 · documents 3 · operations 2 · helpdesk 2 · attendance 2 · public 2.
  ⚠️ `/documents/test` dev page shipped hai; `public/debug-permissions.html` bhi.

## 5. Auth / RBAC / SSO (Cluster G)

- JWT Bearer, 7d expiry, `{userId}` sirf claim. Staff login = User table; **portal client login = Client
  table, same `generateToken(id)` format bina type claim ke** — alag middleware hi alag karta hai.
- RBAC: Role→RolePermission(module × CRUD levels `none|all|added|owned|added_owned`), canonical list
  `SYSTEM_MODULES` (**51 modules**) `role.controller.ts:6-19`. Seed duplicate list me EmployeeTeam+
  DocumentTemplate missing; FE union me 6 modules missing. Login permissions flattening first-role-wins.
- SSO asal me: **Google OAuth** (passport, pre-existing user chahiye, domain whitelist optional) +
  **SAML hand-rolled** (regex parse, **signature verification nahi**, issuer mismatch warn-only).
  Microsoft login hai hi nahi — `microsoft-auth.controller` email OAuth helper hai (PKCE, refresh token
  `.env` me copy karne ko kehta hai). Google/SAML dono token redirect URL me le jate hain.
- Password reset: sha256-hashed token + 1h expiry. Logout server-side nahi (sirf localStorage clear).

## 6. Platform / SaaS / Settings (Cluster G)

- **Do alag subscription systems**: (1) Platform SaaS `TenantPlan→TenantSubscription` (1 per company,
  limits: maxUsers/maxStorageGb, features whiteLabel, enabledModules — `enforcePlanLimit` middleware);
  (2) Tenant ke apne client memberships `Service→SubscriptionPlan→Subscription` (CRM billing, RBAC module
  `Subscription`). Plans seeded: starter $29/5u/1GB, growth $99/20u/10GB, enterprise $299/100u/100GB.
- Superadmin backend (`/api/platform`, `requireSuperAdmin`): tenants CRUD/onboard (tx me company+trial/
  active sub+admin+defaults), suspend/activate, plans, stats ⚠️ (ALS scoping se counts global nahi
  hone chahiye par ho sakte hain), statutory rules global+overrides, platform accounting (isPlatform
  company books, codes 1000/1100/3000/4000/4100/5400/5200, `SUB-{orderId}` idempotent posting),
  Cashfree/PayPal checkout+webhook (Cashfree signature). Register self-serve bhi company+trial+defaults banata hai.
- Settings API (`/api/settings`, sirf `authenticate` — **koi module RBAC nahi**): TaxRates, UnitTypes,
  EmailConfig (Company JSON, 6 providers, 12 dept overrides, masked secrets), PaymentConfig (Razorpay/
  Cashfree/PayPal keys, `whiteLabel` feature gate), StorageConfig (S3, live test), EmailLogs+retry,
  plan-features. Company profile/logo/signature/letterhead uploads `/api/company`. Settings UI pages
  18 hain par TaxRate/UnitType ka koi FE page nahi; `settings/leave-types` page API call hi nahi karta;
  `settings/users` FE `/users` call karta hai jo mount hai hi nahi (asal `/api/auth/` + invite).

## 7. HRMS (Cluster C)

- Master: Employee (EMP-NNNN, encrypted PII, candidateId plain string), Department, Position (dept-scoped),
  EmployeeTeam+members, Branch. Employee create = tx me User+role+leave balances seed.
- Attendance: punch check-in/out + `AttendanceSecurityService` (Haversine, impossible-travel >180km/h,
  IP-geo >800km fail-open, mocked GPS/accuracy checks) + company geofence (radius default 100m) +
  late >shift-start+15min. **Regularization flow exist hi nahi karta** — correction = manager manual
  upsert/delete seedha. `allowedIPs` enforcement commented out hai; ek din me dusra punch cycle
  unique(employee,date) ki wajah se unreachable.
- Leave: LeaveType **global** (companyId nahi, name globally unique), applicability dept/pos/status arrays,
  day-walk (workDays/holidays/sandwich), notice/probation/monthly/quarterly limits, LOP calc, approve→
  balance deduct, revert/delete→restore (reject already-approved par restore **nahi** hota). Monthly accrual
  cron (1st 00:00) + probation bonus cron (daily 00:01), advisory-lock wrapped. Carry-forward endpoint
  bina permission check, apna PrismaClient.
- Shifts/Roster: Shift (times strings), RosterValidator (offDays, approved-leave buffer, double-booking,
  <11h rest rule, partial save). "PUBLISH" = batch upsert seedha — **ShiftRoster me status/draft field hi nahi**;
  roster controller me koi PermissionService check nahi. CSV upload backend-only (FE UI nahi).
- Onboarding: BGV + checklist API hai par **FE caller zero**; asal hire = kanban Hired (auto Employee) ya
  candidate page Onboard modal (sirf Employee create). Exit **do disconnected flows** hain जो `ExitDetail`
  unique par takrate hain: (A) self `/exit` clearance departments → FnF completed; (B) HR `/performance/exit`
  (FE yahi use karta hai) bina clearances.
- Performance: OKR+KeyResults, reviews, cycles; FnF = gratuity (≥5y: lastGross×15/26×years floored) +
  leave encashment (cap 30d), noticeRecovery hardcoded 0. FnF/cycles handlers par permission check nahi.
- Assets (price>0 par journal Dr Fixed Assets 1500/Cr Bank 1001), Policies (DRAFT/PUBLISHED, non-admin ko
  sirf PUBLISHED), EmployeeDocuments (apne docs), Timesheets+ActiveTimer (stop par draft Timesheet).
- FE: 26 hrms pages; muster ke 2 UIs (`hrms/admin` vs `hrms/attendance/register`), punch ke 2 UIs,
  leave-types ke 2 pages; legacy `attendance/settings/holidays` page galat endpoint `/attendance/holidays`
  call karta hai (broken); `Holiday.date` globally unique hai (do tenant same date holiday nahi rakh sakte).

## 8. Payroll (Cluster D)

- Engine (`payroll.service`): structure components (flat/%/formula via `FormulaEvaluator`) → monthly gross,
  LOP prorate attendance se, statutory components rule-engine se replace, net = gross − deductions.
  Statutory amounts **`StatutoryRule` DB rows** se aate hain (country rules seeded: IN PF 12/12@15k, ESI
  0.75/3.25@21k, PT slabs, US/GB/AE/SG bhi); `StatutoryConfig` page rates sirf toggles + ECR ke liye istemal hote hain.
- **PT toota hua hai**: `calculateProfessionalTax` private + never called; config `ptSlabs` likha jata hai par
  calc kabhi padhta nahi; rule service `ptState` ignore karta hai aur slab array expect karta hai jabki seed
  PT slabData state-keyed **object** hai → seeded PT = 0.
- TDS **code me hardcoded** FY2025-26 slabs (new/old), ₹50k std deduction, old-regime investment cap ₹2L,
  87A rebate, 4% cess; regime latest `approved` declaration se (kabhi bhi FY) — par `reviewInvestment`
  declaration status `approved` **kabhi set hi nahi karta** → TDS hamesha default new regime par chal sakta hai.
  Months remaining = `12−month+1` (calendar, FY nahi). Employer PF/ESI contributions compute hoke **drop** ho jate hain (journal me nahi).
- Posting do tareeke: (a) per-employee approve (individual journal, refs `PAYROLL-{m}-{y}-{emp}`, fallback codes
  PF 2205/PT 2210/TDS 2220 — mapping na ho to entry unbalanced → throw), (b) run bulk post (aggregate journal
  `PAYROLL-{y}-{MM}`, codes PF 2400/PT 2420/TDS 2300/ESI 2410 fallback). Dono status `paid` kar dete hain
  (posted ≠ disbursed conflated); `disburse` endpoint FE se kabhi call nahi hota.
- Route shadowing: salary-component/structure routers payroll.routes se pehle mount hai isliye FE unhi par padta hai
  (soft-delete vs hard-delete semantics alag!); `GET /payroll/declarations/pending` `:employeeId` ke peeche chhup gaya
  hai (FE tax-review page 404 kha sakta hai); FE `GET /payroll/structures` exist hi nahi karta (silent empty).
- Compliance: EPFO ECR text (`#~#` separator, UAN `employee.skills.uan`) + ESIC CSV lines — **Tally export code me hai hi nahi**.
- FE payroll 14 pages (run, payslips, structure wizard, templates, config+PTSlabs editor jo unused hai, rules
  `/platform/rules` se, tax declaration/review).

## 9. Accounting / Invoicing / Payments / Expenses (Cluster D)

- GL: `LedgerAccount` running balances + `JournalEntry/Line` double-entry (autoPost par balance update),
  lock date guard, system-linked refs (`INV-/QTN-/PAY-/PAYROLL-...`) manual edit se blocked agar source exist kare,
  reports: trial balance (=running balances order), balance sheet (+virtual 3999 net-profit row), P&L (50xx→COGS
  isliye salary expense COGS me), GST summary (B2B agar client GSTIN len>5), aging (gross buckets, FIFO netting nahi),
  general ledger. Export CSV (+BOM "xlsx")/PDF (INR hardcoded). `GET /accounts` par lazy-seed sirf jab 0 accounts.
  Legacy `Account`/`Transaction` models **dead** (zero usages). Code constants: Cash 1000, Bank 1001, Debtors 1200,
  CGST/SGST/IGST out 2200/2201/2202, in 1300/1301/1302, Salaries Payable 2100, Sales 4000, Salary Exp 5000,
  Discount 5201; TDS Payable do codes coexist (2203 defaults vs 2300 payroll fallback).
- Invoice: sequence `INV-2026-00001`, item tax snapshots (`InvoiceItemTax`), tax-inclusive back-compute,
  send → PDF+email+public token → async ledger post (Dr Debtors total / Cr Sales / Cr GST by name-match /
  Dr Discount plug). Public token routes (`/public/:token*`) guarded hain, **par `GET /invoices/:id/public`
  aur `/public/pdf` bina token id se poora invoice dete hain** (security hole). `generate-link` draft→sent karta
  hai bina ledger post ke (reconcile backfill par nirbhar). Cancel (number retained, postings deleted) vs
  delete (sirf draft). Recurring invoices scheduler se (due +30d hardcoded). Quotation convert → invoice.
- Payments: Razorpay + Cashfree + **PayPal** (verify/capture only, webhook nahi), sab `whiteLabel` feature-gated
  (public pay bhi). Manual recordPayment synchronous tx. Delete payment reverses invoice + journal.
  Razorpay webhook env-secret se verify hota hai (company config ignore), Cashfree signature header se.
- Expenses: multi-level approval (amount thresholds, auto-approve agar config match na ho) — **GL posting kahin nahi**,
  FE page bhi nahi (API-only). Reconciliation: balance recompute + invoice backfill, per-line `reconciledAt`
  mark (bina company check ke!), aging.

## 10. CRM / Sales / Contracts (Cluster E)

- Client registry + portal login (password Client par), category/sub-category (sirf authenticate, koi RBAC check
  controller me bhi nahi), client documents approve/reject.
- Lead pipeline: stage kanban (lead→contacted→qualified→proposal→negotiation, won/lost by status), temperature
  derived (hot ≤7d), activities+follows-ups, cold re-engage email, **do convert endpoints** (enhanced vs legacy —
  enhanced FE use karta hai, `convertedToClientId` set karta hai). Lead→Quotation pehle convert kiye bina bhi ban sakta hai;
  Quotation→Invoice ke liye Client zaroori (lead converted self-heal ya 400).
- Quotation: `QUO-` numbering, per-item discount + multiple taxes, inclusive/exclusive, currency conversion,
  public token accept/reject (signature), signed PDF, analytics counters, reminders (scheduler) —
  ⚠️ reminder frequency casing bug: create `DAILY` store karta hai, scheduler lowercase `'daily'` compare karta hai
  → pehle reminder ke baad series ruk jati hai. Templates JSON items + usageCount. `Estimate` model orphan hai.
- Contract: draft→sent (portal link email)→company/client sign (client sign = `signed`, edits blocked)→PDF.
  **Quotation→Contract conversion endpoint exist nahi karta** (alag creation). ⚠️ `GET /api/contracts/:id/pdf`
  **bina auth ke** hai; portal getContractById me client-ownership check nahi. ContractTemplate Contract module hi reuse karta hai.
- Sales targets: list/create asal; `updateProgress` **stub** hai (achievedAmount kabhi update nahi hota) —
  CRM dashboard achievement hamesha (~0%) rahega. FE `lib/api/sales.ts` wrapper galat endpoints (`/crm/sales`) call karta hai (page direct `/sales/targets` use karke mask karta hai). Dead duplicate controllers `controllers/crm/*` kabhi import nahi hote.

## 11. Projects / Tasks / Timesheets / Automation (Cluster E)

- Project: members (employee-based `ProjectMember`, team bulk add), milestones, sprints, epics (real Epic model),
  notes/wiki, documents, SOW PDF. Detail endpoint financials mask karta hai (`canViewBudget` ya manager matrix) +
  stats/activity/efficiency. `news_cms` type project banane par subscription invoice auto-create side-effect.
  Roadmap page `/tasks?type=epic` use karta hai, Epic CRUD alag hai — **do "epic" concepts**.
- Task: status sirf `todo|in-progress|review|done` validate hota hai (par `getMyTaskAnalysis` `'completed'` count
  karta hai — drift), multi-assignee (`TaskAssignee` + legacy `assignedToId` dono), subtasks (parentId), position
  drag ordering, comments (root-flattened replies, isInternal default true), history, bulk update (bina
  automation/socket ke!), portal tasks alag router se same automation triggers fire karte hain.
- Timesheet/Timer: manual+bulk draft entries, billable project se inherit (override sirf global scope), submit→
  approve/reject (manager/global), ActiveTimer start (auto-pause doosre timers)/pause/resume (resume par doosre
  timer ke seconds **kho jate hain**)/stop (12h cap, draft Timesheet auto-create). Timer FE caller sirf TaskDetailModal.
- Automation engine (`automation.service`): project-scoped rules, triggers `TASK_CREATED|TASK_ASSIGNED|
  TASK_STATUS_CHANGE|COMMENT_ADDED|MENTION_FOUND|TASK_REMINDER`, conditions (from/to status, assignee-changed,
  priority/type), actions `SEND_EMAIL|IN_APP_NOTIFICATION|TEAMS_NOTIFICATION|SLACK_NOTIFICATION`, recipients
  (assignee/client/custom/mentions/manager/members/creator), `AutomationLog` per execution. ⚠️ Naam ka confusion:
  `/api/automation/*` asal me **unauthenticated cron-test GET triggers + Microsoft OAuth** hai; rules ka CRUD
  `/api/projects/.../automation` par hai. FE automation page + `ProjectAutomationRuleModal` asal engine ke liye sahi wired hai.
- FE duplicate boards: global `/tasks` vs project `/projects/[id]/tasks` (~800 lines each), `/projects` vs
  `/operations/projects` dono shells, roadmap vs epics endpoints.

## 12. Recruitment / LMS / Documents / Certificates / Helpdesk (Cluster F)

- ATS: job openings (public careers `GET /public/jobs/:companyId` unauthenticated, apply bina resume upload),
  candidates (`applied→screening→interview→offer→hired|rejected` + free-text stage), kanban drag → Hired par
  **auto Employee create** (EMP-NNNN, dept/position name-match) + socket emit; offer accept sirf status `hired`
  karta hai (Employee nahi banata — do divergent "hired" outcomes). Interviews+scorecards (mean rating),
  offer PDF (DocumentTemplate `type='Offer Letter'` → fallback HTML, `useLetterhead:true` forced).
  Resume parse + match score **hardcoded mocks** hain; `sendMockEmail` kuch bhejta hi nahi.
- LMS: Student (optional login User, STU-NNNN, employee-link copy), Course, Enrollment (unique student+course),
  OnlineClass, Lecture+Progress (complete par enrollment % recompute), Exam (student ko `correctOption` strip hota hai,
  strict int grading, passingScore default 60) — **pass + saare lectures complete ⇒ enrollment completed + grade
  (A+≥90…) + auto Certificate issued**. Student gating role-name string match par hai.
- Documents engine **do live paths + ek dead**: (a) HTML `[BRACKET]` template → Gotenberg Chromium (`pdf.service`),
  (b) docx upload → `docx-templates` fill → Gotenberg LibreOffice (`document.service`), (c) `document.engine.ts`
  (docxtemplater+pizzip) + `backend/templates/*.docx` **dead code**. Letterhead tri-modal: image → CSS `@page`
  background, PDF → pdf-lib overlay, margins Company fields se (template margins HTML path par ineffective).
  Workflow: generate→publish(draft/pending_signature)→sign upload(submitted)→review approve/reject.
  ⚠️ FE Documents hub `POST /documents` call karta hai — **aisa route hai hi nahi** (asal `/documents/publish`);
  FE templates page multipart upload karta hai jabki backend JSON content expect karta hai (docx filePath branch unreachable).
- Certificates alag system: `CERT-<year>-NNNN`, templates `{{snake_case}}`, draft→issued→revoked, PDF **store** hoke
  download/email hota hai (Gotenberg inline re-implemented, letterhead nahi). FE settings page `{{camelCase}}`
  advertise karta hai — backend snake_case render karta hai, unknown keys literal reh jate hain.
  `Certificate.candidateId` indexed hai par relation nahi. Experience letter = hardcoded HTML alag endpoint,
  FE caller zero (certificate experience type ka duplicate).
- Helpdesk: tickets scoped list, `TicketMessage` threaded replies (internal flag), email notifications.
  `updateTicket` raw `req.body` mass-assign karta hai; `resolvedAt` controller set hi nahi karta;
  `TicketComment` model dead hai; FE `lib/api/tickets.ts` teen non-existent endpoints call karta hai
  (`/tickets/mine`, DELETE, `/:id/comments`).

## 13. Portal / Public surfaces (Clusters G/F/E)

- Client portal (`/app/portal/**`, 11 pages): login `POST /api/portal/login` (Client password+portalAccess),
  dashboard, quotations (accept/reject+signature), invoices (export/PDF/pay), contracts (view/sign — sign/view
  dusre router `portalContractRouter` par), projects+tasks (portal.task.controller, automation triggers bhi fire),
  milestones review, documents. FE invoice pay staff `/payments/link` ko client token ke saath call karta hai ⚠️.
- Public token pages: `/public/invoices/[token]`, `/public/quotations/[token]` (view/accept/reject/pay/PDF) —
  token+expiry guarded. Careers `/careers/[companyId]` public apply (resume nahi bhejta FE).
- Duplicate mounts: portal editor-asset upload do routes par; contracts list/detail/pdf portal.routes se,
  sign/view portalContractRouter se (same prefix fallthrough).

## 14. Shared services (Cluster H)

- **Email**: 6 providers asal code me (smtp nodemailer, microsoft Graph, google OAuth2 SMTP, ses SMTP-not-SDK,
  sendgrid API, mailgun API), per-tenant `Company.emailConfig` (default + 12 dept overrides), DB templates
  `{{key}}` + hardcoded themed fallback (17 themes). Outbox: `EmailLog` pending → BullMQ `email_dispatch`
  ya inline → 30s sweep bhi (dual processors!). `POST /emails/send` queued hone par hi 200 deta hai (baad ki
  failure sirf log me). Retry par attachments kho jate hain. ~35 `notify*` template senders departments ke hisab se.
- **Scheduler** (node-cron, Postgres advisory lock per job): hourly quotation reminders · monthly 1st leave accrual ·
  daily 00:01 probation · 01:00 recurring invoices · 09:30 task reminders (TASK_REMINDER rules) · 09:00 stuck-task
  reminders (≥2 din) · 00:05 lead follow-ups + quotation expire · 10:00 invoice reminders (company reminderSettings) ·
  10:30 contract reminders.
- **Storage**: S3-only service (per-tenant config warna env, no local fallback comment), legacy `/uploads` static abhi bhi serve hota hai.
- **Integrations**: Slack Events (message→Task/Comment create), Teams (Power Automate + Bot bodies, reply webhook→Graph),
  ⚠️ `replyToMessage` Teams stub throw karta hai; Slack reply me channel/thread args ulta hain; integration
  `accessToken` API se set hi nahi ho sakta (save sirf provider/channel/settings leta hai — outbound tokens unreachable).
- **Search**: global 5-table contains search (employees/clients/invoices/documents/leads, take 5 each).
  **Audit**: controller `logAction` `req.companyId` padhta hai jo `authenticate` set hi nahi karta → zyadatar
  audit rows companyId=null, company-filtered list me invisible. (Prisma extension wala auto-audit alag hai.)
- **Bulk import**: CSV employees/attendance/roster sync import + sample templates (FE modal URL singular
  `/template/` banata hai, backend plural `/templates/{type}` hai → 404 ⚠️).
- **Currency**: on-demand `open.er-api.com` fetch (no key, no cron), miss par silent `1.0` rate.
  **Locale**: static map (en-IN default…), `getCompanyTimezone` stub hamesha Asia/Kolkata.
- Notifications: `/api/notifications` PUT `/read-all` route `:id` ke peeche shadowed hai (404) — FE NotificationCenter
  wahi broken form use karta hai; `POST /mark-all-read` working hai. Socket rooms bina auth ke join (upar §2).

## 15. FE↔BE Broken Contracts (verified list)

1. FE Documents hub → `POST /documents` (route nahi; asal `/documents/publish`)
2. FE documents/templates multipart → backend JSON-only createTemplate (filePath branch unreachable)
3. FE `lib/api/tickets.ts` → `/tickets/mine`, `DELETE /tickets/:id`, `POST /tickets/:id/comments` (teeno nahi)
4. FE `lib/api/sales.ts` → `/crm/sales*` (mount nahi; page direct `/sales/targets` use karta hai)
5. FE payroll structures list → `GET /payroll/structures` (nahi; silent empty)
6. FE tax-review → `GET /payroll/declarations/pending` (shadowed by `:employeeId`)
7. FE profile → `PUT /auth/profile` (matches `PUT /auth/:id` updateUser, sirf isActive handle karta hai — save kaam nahi karega)
8. FE settings/users → `GET/PUT /users` (mount nahi; asal `/api/auth/*`)
9. FE legacy holidays → `/attendance/holidays` (mount nahi; asal `/api/attendance-leave/holidays`)
10. FE BulkImportModal → `/api/bulk-import/template/{type}` singular (backend plural + Bearer)
11. FE hrms/exit employees fetch bare `fetch('/api/employees')` bina auth header ke (us function me)
12. FE settings/certificate-templates `{{camelCase}}` placeholders (backend `{{snake_case}}` render karta hai)
13. FE portal invoice pay → staff `/payments/link` client token ke saath
14. CRM dashboard FE links `/leads/new`, `/contracts` (asal `/leads/create`, `/crm/contracts`) + galat field names
15. NotificationCenter → `PUT /notifications/read-all` (shadowed, 404)

## 16. Dead / Duplicate Code Inventory

- Dead: `document.engine.ts` + `templates/*.docx` · `applyLetterhead` (document.service) · `Account`/`Transaction`
  models · legacy `accounting_schema_part.txt`, `schema.prisma.bak` · `invoice-public.routes.ts` (unmounted) ·
  `controllers/crm/lead|sales.controller` · `combinedAuth` · `validate` middleware · `verifyToken` · `apiLimiter`
  (unmounted) · `calculateProfessionalTax` · `InvoiceService.sendOverdueReminders` · `PaymentService.createOrder` ·
  `Estimate` model · `TicketComment` model · `Company.letterheadDoc` · `components/Layout.tsx` ·
  `components/image.png` · FE `components/crm/KanbanBoard.tsx` · duplicate seeders (4) · `libreoffice-convert` dep unused.
- Duplicate systems: employeesApi ×2 · DocumentTemplate types ×2 · useCurrency ×2 · context vs contexts ·
  salary component/structure CRUD ×2-3 (mount precedence!) · tax declaration routes ×2 · exit flows ×2 ·
  muster UIs ×2 · punch UIs ×2 · boards `/tasks` vs project tasks · shells `/projects` vs `/operations/projects` ·
  epics (Task type vs Epic model) · lead convert ×2 · payroll posting ×2 · subscription concepts ×2 ·
  template systems ×5 (Document/Certificate/Contract/Quotation/Email) · notification systems (Alert vs Toast) ·
  upload systems (generic vs typed) · PrismaClient instances alag-alag kai controllers me (extension bypass!).
- Apna `new PrismaClient()` wale controllers (extension bypass — tenant scoping/audit nahi milta): permission.service,
  leave-carry-forward, asset, email-template, kanban, quotation-template, candidate, crm duplicates, settings? (verify per file fresh docs time par).

## 17. consolidated Env Vars (cluster reads se)

Backend zaroori (bina = exit): `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `GOTENBERG_URL`.
Backend optional: `NODE_ENV`, `PORT` (5000), `JWT_EXPIRES_IN` (7d), `REDIS_URL`, `ENCRYPTION_KEY`,
`BACKEND_URL`, `GOOGLE_CLIENT_ID/SECRET/CALLBACK_URL`, `MICROSOFT_TENANT_ID/REFRESH_TOKEN` (email OAuth),
`SMTP_*`/`EMAIL_FROM`/`SUPPORT_EMAIL` (platform email fallback), gateway env fallback (`RAZORPAY_KEY_ID/SECRET`,
`CASHFREE_APP_ID/SECRET_KEY`, `PAYPAL_CLIENT_ID/SECRET`), `TASK_STUCK_REMINDER_DAYS`.
Frontend: `NEXT_PUBLIC_API_URL` (default `http://localhost:5000/api`).
⚠️ GOTENBERG_URL requiredVars me hai par default bhi rakha hai (default kabhi apply nahi hota).

## 18. Security / Permission Inconsistencies (top list)

1. `GET /api/contracts/:id/pdf` bina auth. 2. `GET /api/invoices/:id/public (+pdf)` bina token (UUID hi access hai).
3. Socket rooms bina auth join. 4. SAML signature verification nahi. 5. Settings routes par module RBAC nahi
(koi bhi tenant user email/payment/storage config badal sakta hai). 6. Roster controller par permission check nahi.
7. Shift-roster/notes/members kuch update/delete handlers company re-check nahi karte. 8. `updateTicket` mass-assign.
9. `updateUser` bina company guard. 10. Automation GET triggers (`/api/automation/*`) bina auth. 11. Public editor
asset GET bina auth. 12. Interview by-id handlers bina company check. 13. JWT hardcoded fallback secret (env
ho to issue nahi). 14. localStorage tokens 7 din, koi refresh/revocation nahi. 15. Portal/staff token format same (bina type claim).

## 19. Fresh Docs ke liye Module Mapping (Task 3–6 input)

`okf/modules/`: auth-rbac (§5) · platform-saas (§6 superadmin/plans) · settings (§6) · hrms (§7) ·
payroll (§8) · accounting (§9 GL/invoice/payment/expense/reconcile) · crm-sales (§10) ·
projects-tasks (§11 + timesheets) · recruitment (§12 ATS) · lms (§12 LMS) · documents (§12 engine/certificates) ·
helpdesk (§12 tickets) · portal-public (§13) · platform-services (§14).
Backend mounts master list §1 + har module section me di hai — routing-map wahi se banega.
