# Database Schema

Purpose: Index of the 148 Prisma models by domain, tenancy shape and migrations. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from `scripts/doc-counts.sh` (re-run for the current tree)

Canonical per-model detail (fields, relations, gotchas, dead models): [`okf/backend-map.md`](../../okf/backend-map.md). Source of truth: `backend/prisma/schema.prisma`.

## Counts

| Item | Command | Result |
|------|---------|--------|
| Models | `grep -c '^model ' backend/prisma/schema.prisma` | **148** |
| Enums | `grep -c '^enum ' backend/prisma/schema.prisma` | **0** (statuses are free strings) |
| Models with `companyId` | script over schema model blocks | **66 / 148** |
| Migrations | `ls -d backend/prisma/migrations/*/ \| wc -l` | **102** |

## Models by Domain (index grouping snapshot)

Grouping is this file's index only; membership/detail `okf/backend-map.md` me hai.

| Domain | Count | Representative models |
|--------|-------|-----------------------|
| Auth & RBAC | 4 | User, Role, UserRole, RolePermission |
| Company & tenancy | 2 | Company, Branch |
| Client & portal identity | 5 | Client, ClientTeamMember, PortalAuthToken, ClientCategory, ClientSubCategory |
| CRM, sales & contracts | 14 | Lead, LeadActivity, Quotation, QuotationItem, QuotationTemplate, Estimate, Contract, ContractTemplate, Policy, SalesTarget |
| Projects & tasks | 26 | Project, ProjectStatus, Task, TaskComment, TaskAssignee, TaskClientAssignee, Sprint, Epic, Milestone, Timesheet, ActiveTimer, AutomationRule, SavedView, Notification |
| HRMS core | 14 | Employee, Attendance, LeaveType, LeaveRequest, EmployeeLeaveBalance, Holiday, Shift, ShiftRoster, Asset, Department, Position |
| Payroll | 9 | Payroll, SalaryComponent, SalaryTemplate, StatutoryConfig, TaxDeclaration, EmployeeSalaryStructure |
| Accounting & expenses | 16 | LedgerAccount, PostingAccountMapping, JournalEntry, JournalEntryLine, Invoice, Payment, Expense, TaxRate (+ legacy Account, Transaction) |
| Documents & templates | 3 | Document, DocumentTemplate, EmailTemplate |
| Recruitment | 7 | JobOpening, Candidate, Interview, InterviewScorecard, OfferLetter, BackgroundVerification, OnboardingChecklist |
| Performance & exit | 5 | PerformanceReviewCycle, PerformanceReview, OKR, KeyResult, ExitDetail |
| LMS & certificates | 12 | Student, Course, CourseEnrollment, Lecture, Exam, ExamQuestion, ExamSubmission, Certificate, CertificateTemplate |
| Platform SaaS | 13 | TenantPlan, TenantSubscription, SubscriptionPlan, Service, Subscription, StatutoryRule, SamlConfig, Country, State, Currency, ExchangeRate, CoaTemplate |
| Platform services & audit | 3 | EmailLog, CronJobRun, AuditLog |
| API workspace | 8 | ApiCollection, ApiFolder, ApiRequest, ApiEnvironment, ApiCollectionAccess, ApiFolderAccess, ApiRequestHistory, ApiDoc |
| Helpdesk | 3 | Ticket, TicketComment, TicketMessage |

## Tenancy

- Tenant scope = `companyId` column on 66 models (grep 2026-12-18).
- Enforcement is the Prisma `$extends` extension in `backend/src/prisma/client.ts` (auto filter + `companyId` injection + auto `AuditLog`), fed by `AsyncLocalStorage` from `backend/src/utils/context.ts`. There is **no** Postgres RLS.
- Some models carry `companyId` as a plain string without FK relation (e.g. ActiveTimer, Timesheet, Notification, Estimate per `okf/backend-map.md`), so the DB does not enforce referential integrity there.

## Migrations

- Directory: `backend/prisma/migrations/` — **99** migration folders (counted this session).
- Applied by `npx prisma migrate deploy` in CI deploy (`.github/workflows/ci.yml`) and `deploy-ubuntu.sh`.

## Newer Models (present in schema; listed in `okf/backend-map.md` as 2026-12 additions)

`CronJobRun, SavedView, PostingAccountMapping, ProjectStatus, ProjectActivity, TaskChecklistItem, CustomFieldDefinition, CustomFieldValue, ClientTeamMember, ProjectClientMember, TaskClientAssignee, PortalAuthToken` and API workspace group `ApiCollection, ApiFolder, ApiRequest, ApiEnvironment, ApiCollectionAccess, ApiFolderAccess, ApiRequestHistory, ApiDoc`; plus `CoaTemplate` / `CoaTemplateEntry`. All verified present by `grep '^model ' backend/prisma/schema.prisma` in this session.
