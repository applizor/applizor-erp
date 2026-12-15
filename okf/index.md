---
type: Index
title: Applizor ERP — Knowledge Bundle (Fresh, Code-Verified)
description: Single source of truth — 130 DB models, 68 route files, 81 controllers, 33 services, 167 frontend pages, 101 components. Har module ki file isI bundle me hai.
tags: [erp, hrms, payroll, accounting, crm, lms, projects, recruitment, saas]
timestamp: 2026-12-11T00:00:00Z
---

# Applizor ERP Knowledge Bundle

Full-stack multi-tenant ERP: HRMS, Payroll, Accounting, CRM/Sales, Projects, Recruitment,
LMS, Documents, Helpdesk, client Portal aur Platform SaaS — ek hi codebase, company-scoped data.

> Ye bundle 2026-12-11 ko code padhkar naya banaya gaya hai (purani okf/docs delete kar di gayi hain,
> binary docs `archive/` me hain). Koi number purani docs se copy nahi hai — sab `ls`/`grep`/schema se verified.

## Architecture

| Layer | Stack | Details |
|-------|-------|---------|
| Backend | Express 4 + TypeScript + Prisma 5.22 + PostgreSQL | Port 5000 — 68 route files, 81 controllers, 33 services, ~47k LOC |
| Frontend | Next.js 14.0.4 App Router + React 18 + axios | Port 3000 — 167 pages, 101 components, 23 API modules, ~84k LOC |
| PDF | Gotenberg (Chromium HTML→PDF + LibreOffice DOCX) + pdf-lib overlay | `pdf.service.ts` live path; letterhead Company-level |
| Auth | JWT Bearer (7d, localStorage) + RBAC | 49 permission modules, Google SSO + SAML; portal client alag identity |
| Queue | BullMQ (Redis, optional) | `email_dispatch` queue; bina Redis inline fallback + 30s sweep |
| Realtime | Socket.IO | Rooms `company:/project:/user:` (bina socket-auth ke — dekho platform-services) |
| Storage | S3-compatible (per-tenant config) | `storage.service.ts` S3-only; legacy `/uploads` static bhi serve hota hai |
| Payments | Razorpay / Cashfree / PayPal | WhiteLabel plan feature gate ke peeche |
| Tenancy | Shared DB, `companyId` column | Prisma `$extends` extension auto-scopes + har mutation par auto-audit |

Request lifecycle poori detail ke liye dekho: [setup-architecture.md](./setup-architecture.md) aur [backend-map.md](./backend-map.md).

## Bundle Structure

```
okf/
├── index.md                    ← You are here (master module map)
├── setup-architecture.md       ← Stack, env, run/deploy, preflight gate
├── routing-map.md              ← Frontend routes + backend API mounts poori list
├── backend-map.md              ← 130 models, controllers/services map
├── frontend-map.md             ← Pages, components, API clients, contexts/hooks
├── test-cases.md               ← Har module ke test cases + pass criteria (Task 9)
└── modules/
    ├── auth-rbac.md            ← JWT, roles/permissions, Google/SAML SSO
    ├── platform-saas.md        ← Superadmin, tenants, TenantPlans, platform books
    ├── settings.md             ← Company, branches, tax/unit, email/payment/storage config
    ├── hrms.md                 ← Employees, attendance, leave, roster, performance, exit
    ├── payroll.md              ← Salary structure, statutory rules, TDS, payslips, compliance
    ├── accounting.md           ← GL/journals, invoices, payments, expenses, reconciliation
    ├── crm-sales.md            ← Clients, leads, quotations, contracts, sales targets
    ├── projects-tasks.md       ← Projects, tasks, sprints/epics, timesheets, automation engine
    ├── recruitment.md          ← Jobs, candidates, interviews, offers, kanban hire
    ├── lms.md                  ← Students, courses, lectures, exams, auto-certificate
    ├── documents.md            ← Template engine, PDF/letterhead, certificates, letters
    ├── helpdesk.md             ← Tickets + threaded replies
    ├── portal-public.md        ← Client portal, public token pages, careers
    └── platform-services.md    ← Email outbox, notifications, scheduler, storage, integrations, search, audit
```

Root par aur files: `AGENTS.md` (agent loader + task routing) · `HANDOFF.md` (current state) ·
`CHANGELOG.md` · `TASK_TRACKER.md` (har task/module status + deploy-ready?) ·
`.agent/rules/` (development/ui/agent rules) · `.agent/subagents.md` (sub-agent routing) ·
`archive/` (purane blueprint docx/pdf/sql — docs nahi, record hai) ·
`docs/superpowers/` (design/plan process record).

## Master Module Map

| Module file | Models (domain) | Route files | Frontend section (pages) |
|-------------|-----------------|-------------|--------------------------|
| auth-rbac | User, Role, UserRole, RolePermission (4) | auth, role, sso (3) | login, register, forgot/reset, sso-callback |
| platform-saas | TenantPlan, TenantSubscription, SubscriptionPlan, Service, Subscription, SamlConfig, StatutoryRule + Country/State/Currency/ExchangeRate (10) | platform, subscription, subscription-plan, service (4) | superadmin/* (6), settings/billing, subscription-plans, services |
| settings | Company, Branch (2) + TaxRate, UnitType | settings, company, branch (3) | settings/* (18) |
| hrms | 19 (Employee, Attendance, LeaveType/Balance/Accrual/Request, Shift/Roster, Holiday, Policy, Asset, ExitDetail, BGV, OnboardingChecklist, OKR/KR, PerformanceReview/Cycle, Department, Position, EmployeeTeam/Member) | 13 | hrms/* (26) + attendance/settings (2) + calendar |
| payroll | 9 (Payroll, SalaryComponent/Template/TemplateComponent, StatutoryConfig, TaxDeclaration/Investment, EmployeeSalaryStructure/Component) | payroll, salary-component, salary-structure, tax-declaration (4) | payroll/* (14) |
| accounting | 11 (LedgerAccount, JournalEntry/Line, Invoice/Item/ItemTax/Activity/Sequence, TaxRate, Payment, Expense/Approval/Config) + legacy Account/Transaction (dead) | accounting, reconciliation, invoice, invoice-public (dead), payment, expense, currency, coa-template (8) | accounting/* (8), invoices (4), payments (1), public/invoices |
| crm-sales | 23 (Client/Category/SubCategory, Lead/Activity, Quotation/Item/Tax/Activity/Template, Estimate (orphan), Contract/Activity/Template, SalesTarget, UnitType…) | 8 | clients (4), leads (6), quotations (7), crm (8), sales (1), public/quotations |
| projects-tasks | 17 (Project, Task/Comment/History/Assignee/Watcher/Link, Sprint, Epic, Milestone, ProjectMember/Note/Integration, Timesheet, ActiveTimer, AutomationRule/Log) | project, task, timesheet, automation (4) | projects (14), tasks, operations (2) |
| recruitment | 7 (JobOpening, Candidate, Interview, InterviewScorecard, OfferLetter, BGV, OnboardingChecklist) | recruitment (1) | recruitment/* (7), careers/[companyId] |
| lms | 11 (Student, Course, CourseEnrollment, OnlineClass, Lecture, LectureProgress, Exam, ExamQuestion, ExamSubmission + Certificate/Template share) | student, course, enrollment, class, lecture, exam (6) | lms/* (6) |
| documents | Document, DocumentTemplate (+Certificate/Template in LMS group) | document, document-template, certificate, experience-letter (4) | documents (3), my-documents, hrms/certificates |
| helpdesk | Ticket, TicketComment (dead), TicketMessage (3) | ticket (1) | helpdesk (2) |
| portal-public | Client portal fields (Client model par) | portal, portal.upload (2) | portal/* (11), public/* (2) |
| platform-services | Notification, EmailLog/Template, AuditLog, Country/State/Currency/ExchangeRate (shared) | email, notification, integration, search, audit, upload, bulk-import (7) | emails, notifications, search, settings/audit-logs |

Totals ka cross-check: routes 3+4+3+13+4+8+8+4+1+6+4+1+2+7 = **68** ✓ · models domain-wise
backend-map me (Auth 4, Company 2, HRMS 19, Payroll 9, Accounting 11, CRM 23, Projects 17,
Recruitment 7, LMS 11, Documents 4, Helpdesk 3, Platform 10, Misc 3 = **123**) ✓ · plus 7 naye models (2026-12 Phase A/B + integrations): `CronJobRun, SavedView, PostingAccountMapping, ClientTeamMember, ProjectClientMember, TaskClientAssignee, ProjectStatus` → **130**

## Quick Reference

| Area | Key fact (verified) |
|------|---------------------|
| DB | PostgreSQL via Prisma; **0 enums** — status sab free strings; soft-delete nahi (`isActive` disable flag 35 models par) |
| Tenancy | 59/130 models par `companyId` (naye models ke saath ab ~63); enforcement Prisma extension se (DB RLS nahi); 4 models plain companyId bina FK (ActiveTimer, Timesheet, Notification, Estimate) |
| Auth | Staff JWT (`User`) aur portal JWT (`Client`) **same token format, bina type claim** — middleware alag hai; refresh token/cookies nahi |
| RBAC | 49 modules (`SYSTEM_MODULES` role.controller.ts), levels none/all/added/owned/added_owned; bypass lists inconsistent hain — dekho auth-rbac Gotchas |
| Payroll | Amounts `StatutoryRule` DB rows se; TDS slabs **code me hardcoded**; PT wiring tooti hui hai (payroll Gotchas dekho) |
| Accounting | Double-entry journals refs `INV-/QTN-/PAY-/PAYROLL-…`; system postings manual edit se protected; account codes hardcoded service me |
| Email | 6 providers (SMTP/Microsoft Graph/Google/SES-SMTP/SendGrid/Mailgun), DB outbox `EmailLog`, BullMQ ya inline |
| Payments | Razorpay/Cashfree/PayPal — sab `whiteLabel` plan feature ke peeche; PayPal webhook nahi (verify-only) |
| SaaS plans | **Do systems**: TenantPlan (platform→tenant limits) vs SubscriptionPlan (tenant→clients billing) |
| Scheduler | 9 cron jobs, Postgres advisory lock — list platform-services me |
| Tests | Backend Jest (`npm test`); pre-deploy gate `bash scripts/preflight.sh` — sab working modules PASS bina deployment nahi. Dekho test-cases + TASK_TRACKER |

## Pehle Kya Padho (task-wise)

Agent/developer ke liye shortcut `AGENTS.md` root par hai. Insaan ke liye:

- Naya kaam kis module me hai → yehi map upar
- API endpoint dhundhna hai → [routing-map.md](./routing-map.md)
- DB model/service dhundhna hai → [backend-map.md](./backend-map.md)
- Page/component dhundhna hai → [frontend-map.md](./frontend-map.md)
- Chalana/deploy karna hai → [setup-architecture.md](./setup-architecture.md)
- Test/deployment se pehle → [test-cases.md](./test-cases.md) + `TASK_TRACKER.md`
