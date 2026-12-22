---
type: BackendMap
title: Backend Map — Models, Controllers, Services
description: 161 Prisma models domain-wise, 100 controllers (dead duplicates marked), 54 services with exports, Prisma tenant extension, seeders, migrations, dead schema.
tags: [backend, prisma, models, services, controllers]
timestamp: 2026-12-11T00:00:00Z
---

# Backend Map

Entry: `backend/src/server.ts` (mounts routing-map me). Client: `backend/src/prisma/client.ts` — `$extends`
extension jo companyId-context auto-inject karta hai, mutations par AuditLog likhta hai, aur query logging
har environment me on rakhta hai. ⚠️ Kuch controllers apna `new PrismaClient()` banate hain — un par extension
(tenant scoping + auto-audit) **apply nahi hota**: permission.service, leave-carry-forward, asset,
email-template, kanban, quotation-template, candidate, crm/* duplicates. Fresh code me hamesha shared client lo.

## Prisma Models (148, 0 enums — saare status free strings)

> Group-wise lists neeche ek purane pass ki snapshot hain; canonical totals hamesha `bash scripts/doc-counts.sh` se lo.

Auth (4): `User` (email unique, login link employee 1-1) · `Role` (companyId nullable = system roles, unique company+name) · `UserRole` · `RolePermission` (module × 4 levels, default none)
Company (2): `Company` (dual country String+FК, isPlatform books flag, email/payment/storage/sso Config JSONs, letterhead/PDF margin fields, geo radius/offDays) · `Branch`
HRMS (19): `Department`, `Position` (dept-scoped, companyId nahi), `EmployeeTeam`+`EmployeeTeamMember`, `Employee` (EMP code unique per company, email globally unique, PII app-encrypted, candidateId plain string), `Attendance` (unique employee+date), `LeaveType` (**global**, name unique), `EmployeeLeaveBalance`, `LeaveAccrual`, `LeaveRequest` (approvedBy plain strings), `Holiday` (date **globally** unique ⚠️), `Shift` (time strings), `ShiftRoster`, `Asset` (status default `Available`), `Policy` (status `DRAFT`), `PerformanceReviewCycle`, `PerformanceReview` (reviewerId plain), `OKR`, `KeyResult`, `ExitDetail` (employee unique 1-1)
Payroll (9): `Payroll` (unique employee+month+year) · `SalaryComponent` (statutoryCode optional) · `SalaryTemplate`+`SalaryTemplateComponent` · `StatutoryConfig` (1-1 company; 4 payable account ids plain strings, ESI payable field hai hi nahi) · `TaxDeclaration` (unique employee+FY) + `TaxInvestment` · `EmployeeSalaryStructure` (1-1) + `EmployeeSalaryComponent`
Accounting (11): `LedgerAccount` (live COA, unique company+code) · `JournalEntry`+`JournalEntryLine` (reconciledAt) · `TaxRate` · `Invoice` (number global unique + compound dono ⚠️) + `InvoiceItem` + `InvoiceItemTax` (snapshot) + `InvoiceActivity` + `InvoiceSequence` · `Payment` (transactionId unique, companyId nahi) · `Expense`+`ExpenseApproval`+`ExpenseApprovalConfig` — aur **dead**: `Account`+`Transaction` (legacy global COA, zero usages)
CRM/Sales (23): `Client` (portal password isi par) · `ClientCategory`+`ClientSubCategory` · `Lead` (relation name `companyRel` kyunki `company` string org name hai) + `LeadActivity` · `Quotation`+`QuotationItem`+`QuotationItemTax`+`QuotationActivity`+`QuotationTemplate` · `Estimate` ⚠️ relation-less orphan · `Subscription` (client billing) · `Contract`+`ContractActivity`+`ContractTemplate` · `UnitType` · `SalesTarget`
Projects (17): `Project`, `Task` (projectId optional SetNull, legacy assignedToId + TaskAssignee join dono) , `TaskComment`, `TaskHistory`, `ActiveTimer` (companyId plain string, no FK), `Sprint`, `Epic`, `TaskWatcher`, `TaskAssignee`, `TaskLink`, `ProjectMember` (Employee se join, User se nahi), `Milestone` (field naam literal `order` ⚠️), `ProjectNote`, `Timesheet` (companyId plain) , `AutomationRule`, `AutomationLog`, `ProjectIntegration`
Recruitment (7): `JobOpening` (publicId unique, dept/position plain strings) · `Candidate` · `Interview` · `InterviewScorecard` (1-1) · `OfferLetter` (1-1, templateId plain) · `BackgroundVerification` (1-1) · `OnboardingChecklist` (1-1)
LMS (11, sab `@@map` snake_case): `Student`, `Course`, `CourseEnrollment`, `OnlineClass`, `Lecture` (field `order`), `LectureProgress`, `Exam`, `ExamQuestion` (correctOption int), `ExamSubmission`, `CertificateTemplate`, `Certificate` (candidateId indexed par relation nahi; polymorphic flattened fields)
Documents (4): `Document` (multi-FK: client/invoice/employee/project/task, workflowType/status) · `DocumentTemplate` · `EmailTemplate` · `Policy` (HRMS ke saath shared — count usi group me hai)
Helpdesk (3): `Ticket`, `TicketComment` (model dead, controller TicketMessage use karta hai), `TicketMessage` (isInternal)
Platform/SaaS (10): `Country`, `State`, `Currency`, `ExchangeRate` ⚠️ relation-less (plain ISO strings) · `TenantPlan` (global catalog, USD default) · `TenantSubscription` (company unique 1-1) · `StatutoryRule` (effective-dated, company override nullable) · `SubscriptionPlan`+`Service` (tenant products) · `SamlConfig` (1-1)
Misc (3): `Notification` (companyId plain) · `AuditLog` · `EmailLog` (sentAt hi timestamp hai)

Naye models (2026-12): `CronJobRun` (scheduler run records, Misc) · `SavedView` (projects) · `PostingAccountMapping` (accounting) · `ProjectStatus` (projects — custom workflows) · `ProjectActivity` (project activity trail) · `TaskChecklistItem` (task checklists) · `CustomFieldDefinition`/`CustomFieldValue` (custom fields) · `ClientTeamMember`/`ProjectClientMember`/`TaskClientAssignee` (portal team) · API workspace: `ApiCollection`/`ApiFolder`/`ApiRequest`/`ApiEnvironment`/`ApiCollectionAccess`/`ApiFolderAccess`/`ApiRequestHistory`/`ApiDoc`. `CoaTemplate`/`CoaTemplateEntry` (platform COA templates + posting roles) bhi schema me hain par purane bundle me list nahi the. Total ab **148** (grep-verified 2026-12-18).

Cross-cutting: soft-delete kahin nahi (hard delete; `isActive` sirf disable flag 37 models); 20 models bina createdAt, 43 bina updatedAt; money `Decimal` dominant par leave/ratings `Float`; `Json` fields 54 jagah; plain-string "FKs" ~20 jagah (DB enforce nahi karta — list module files me).

## Controllers (92 files)

Live controllers module-wise module files me listed hain (handlers 1-line). Is map me sirf structure:

- **Dead duplicates (kabhi import nahi hote):** `controllers/crm/lead.controller.ts`, `controllers/crm/sales.controller.ts` — live code `controllers/lead.controller.ts` / `sales.controller.ts` use karta hai.
- **Recruitment-only kanban:** `controllers/kanban.controller.ts` project kanban nahi hai (leads/tasks boards apne controllers me hain).
- **Bade controllers:** lead (1054 lines), project (1084), task (1060), payroll (1218), invoice (1482), quotation (1356), certificate (855), timesheet (853) — kaam karte waqt pehle inhi ki bakwas/duplication sambhal ke.
- Portal: `portal.controller.ts` (dashboard/invoices/quotations/contracts/docs/milestones) + `portal.task.controller.ts` (tasks/comments/history) + `client.auth.controller.ts` (login).
- Platform: `platform.controller.ts` (tenants/plans/rules/accounting wrappers/checkout) + `auth/sso/role/company/branch/settings/subscription(-plan)/contract(-template)/...`.

## Services (45 files)

| Service | Kaam (exports gist) |
|---------|---------------------|
| payroll.service | Template→structure calc (flat/%/`FormulaEvaluator`), statutory toggle enforcement, TDS hardcoded slabs, attendance stats (LOP), bulk assign |
| statutory-rule.service | DB rule evaluation (percentage/slab array/fixed), company override wins; ptState ignore ⚠️ |
| payroll-accounting.service | Bulk month journal `PAYROLL-{y}-{MM}` (5000 Dr expense, 2100 net, payables 2400/2410/2420/2300) |
| accounting.service | Journal create/update/delete guards, running balances, reports (TB/BS/P&L/GST/aging/GL), invoice/payment ledger posting, reconcile backfill, CSV/PDF export |
| platform-accounting.service | Platform books only (SUB-{orderId} Dr 1000/Cr 4000), runWithoutCompanyContext |
| invoice.service | Numbering, create/update tax math (inclusive back-compute), cancel/delete rules, recurring, quotation convert, dashboard stats |
| payment.service | Razorpay/Cashfree/PayPal clients (config fallback env), signature verify |
| compliance.service | EPFO ECR (`#~#`) + ESIC return lines |
| coa-template.service | Country COA templates apply → LedgerAccounts (currency IN→INR warna USD) |
| currency.service | On-demand open.er-api.com sync, silent 1.0 fallback |
| document.engine | ⚠️ **dead** (docxtemplater, zero imports) |
| document.service | docx-templates path + `applyLetterhead` (kabhi called nahi) |
| pdf.service | Gotenberg HTML→PDF, letterhead CSS backgrounds + pdf-lib overlay, payslip/invoice/quotation/contract/offer generators |
| contract.service / contract-template.service | Contract lifecycle/signing/activity, template CRUD (pdf.service import unused) |
| email.service (1753 lines) | 6 providers, outbox, dept config resolution, ~35 notify* senders, DB templates |
| queue.service | BullMQ ya inline `enqueueOrExecute('email_dispatch', …)` |
| notification.service | DB row + socket emit `user:{id}`, mentions→automation, project/company emitters |
| automation.service | 6 triggers × 4 actions rule engine + AutomationLog |
| scheduler.service | 9 cron jobs (advisory-locked) — list platform-services me |
| leave-accrual.service | Monthly accrual + probation confirmations (scheduler + manual triggers) |
| attendance-security.service | Haversine, impossible travel, IP proximity (fail-open), GPS mock checks |
| roster-validator.service | offDay/leave/overlap/rest<11h validation, partial save |
| performance.service | OKR progress avg, FnF calc (gratuity/encashment) |
| recruitment.service | ⚠️ `parseResume` mock, match score % substring |
| permission.service | `hasBasicPermission`, scope (`getPermissionScope`), `getScopedWhereClause` (raw SQL ids), project access — apna PrismaClient ⚠️ |
| storage.service | S3-only upload/delete/stream/signed URL helpers |
| audit.service / history.service | logAction (companyId read bug ⚠️), task field-diff history |
| slack.service / teams.service | Inbound webhook→Task/Comment, outbound post/reply (Slack thread_ts sahi, Teams Graph replies) |
| locale.service | Static locale map; `getCompanyTimezone` stub Asia/Kolkata |
| cron-lock.service | `pg_try_advisory_xact_lock` wrapper |
| pdf.service / document.* | upar dekho |

## Seeders & Migrations

- Wired sirf `backend/prisma/seed.ts` (`npm run seed`): currencies/countries/states, TenantPlans, system roles (Admin+Super Admin), tenant company + admin (`admin@applizor.com`/`password123` — ⚠️ weak default password, env se change karo), COA bootstrap, StatutoryConfig codes 1001/2400/2420/2300/2430, 6 salary components, platform books company + 7 accounts.
- Lookup seeders (unwired, manual chalane par): `seed-saas.ts`, `seed-coa.ts`, `seed-plans.ts`, `seed-rules.ts` (IN/US/UK/AE/SG statutory), `seed-pt-slabs.ts` (⚠️ dusra PT slab set StatutoryConfig me — calc isey padhta hi nahi), `seed-accounts.ts` (⚠️ `type:'fincome'` typo + stale codes), plus scripts/ seeders (salary components, leave types…) aur 3 duplicate "seed everything" (`src/prisma/seed.ts` password `admin123`, `scripts/seed.ts` current schema par **broken**, `src/scripts/seed.ts`).
- Migrations: 92 folders, latest `20261217000000_salary_component_statutory_code`. Schema ke saath `.bak` file bhi padi hai (`schema.prisma.bak`) — Prisma load nahi karta, confusion trap hai.

## Dead Schema & Files

`Account`/`Transaction` models · `Estimate` (relation-less orphan) · `TicketComment` (unused) ·
`accounting_schema_part.txt` · `schema.prisma.bak` · `document.engine.ts` + `backend/templates/*.docx` ·
`invoice-public.routes.ts` · `controllers/crm/*` · `combinedAuth`, `validate`, `verifyToken`, `apiLimiter`.
Fresh docs inhein "dead" mark karke likhenge taaki koi in par kaam na kare.
