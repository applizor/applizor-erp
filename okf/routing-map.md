---
type: Routing
title: Routing Map — Frontend Pages + Backend API Mounts
description: Har URL ka sahi thikana. Backend 80 route files ke mounts (server.ts order), public/unauthenticated endpoints flagged, frontend 208 page routes grouped.
tags: [routing, api, frontend, routes]
timestamp: 2026-12-11T00:00:00Z
---

# Routing Map

Endpoint-level detail (METHOD + path + permission) har module file me hai. Ye file **mount map** hai: kaunsa URL kis file par jata hai.

## Backend Mounts (`backend/src/server.ts` order me)

Auth legend: `auth` = `authenticate` JWT staff · `client` = `authenticateClient` portal · `superadmin` = `requireSuperAdmin` · `public` = bina auth.

| Mount | Route file | Auth | Module file |
|-------|-----------|------|-------------|
| `/api/auth` (+`/sso/*` nested) | auth.routes, sso.routes | public endpoints + bell hooks; profile/users/invite auth | auth-rbac |
| `/api/roles` | role.routes | auth (RBAC andar controller me) | auth-rbac |
| `/api/branches` | branch.routes | auth | settings |
| `/api/audit-logs` | audit.routes | auth | platform-services |
| `/api/portal` | portal.routes | login public, baaki client | portal-public |
| `/api/company` | company.routes | auth | settings |
| `/api/invoices` | invoice.routes | auth + `/public/:token*` public (by-id public routes 2026-12 me hata diye) | accounting |
| `/api/clients` | client.routes | auth + requireModule(crm) | crm-sales |
| `/api/client-categories` | clientCategory.routes | auth only (koi RBAC check nahi) | crm-sales |
| `/api/leads` | lead.routes | auth + requireModule(crm) | crm-sales |
| `/api/payments` | payment.routes | webhook public (signature), baaki auth+whiteLabel | accounting |
| `/api/quotations` | quotation.routes | auth + `/public/:token*` public | crm-sales |
| `/api/quotation-templates` | quotation-template.routes | auth | crm-sales |
| `/api/departments` | department.routes | auth (permission andar) | hrms |
| `/api/positions` | position.routes | auth (permission andar) | hrms |
| `/api/employees` | employee.routes | auth + plan-limit + checkPermission | hrms |
| `/api/employee-teams` | employeeTeam.routes | auth | hrms |
| `/api/recruitment` | recruitment.routes | auth + `/public/*` public | recruitment |
| `/api/performance` | performance.routes | auth | hrms |
| `/api/attendance-leave` | attendance-leave.routes | auth per-route | hrms |
| `/api/shift-rosters` | shift-roster.routes | auth (**controller me permission check nahi**) | hrms |
| `/api/shifts` | shift.routes | auth | hrms |
| `/api/tickets` | ticket.routes | auth | helpdesk |
| `/api/assets` | asset.routes | auth | hrms |
| `/api/documents` | document.routes | auth (+storage plan-limit kuch par) | documents |
| `/api/document-templates` | document-template.routes | auth + checkPermission(DocumentTemplate) | documents |
| `/api/payroll/components` | salary-component.routes ⚠️ payroll.routes se pehle mount — FE yahi par padta hai | auth + checkPermission(Payroll) | payroll |
| `/api/payroll/structure` | salary-structure.routes ⚠️ pehle mount (GET/PUT yahi; POST payroll.routes par fallthrough) | auth + authorize(Admin/HR Manager) | payroll |
| `/api/payroll` | payroll.routes | auth + requireModule(payroll) | payroll |
| `/api/tax-declarations` | tax-declaration.routes (payroll/declarations ka duplicate, `/pending` nahi hai isme) | auth | payroll |
| `/api/sales` | sales.routes | auth | crm-sales |
| `/api/accounting` | accounting.routes | auth + requireModule(accounting) | accounting |
| `/api/automation` | automation.routes | ⚠️ **koi auth nahi** (cron-test GET triggers + Microsoft OAuth) | platform-services |
| `/api/upload` | upload.routes | auth (POST), editor-asset GET public | platform-services |
| `/api/portal/upload` | portal.upload.routes | client | portal-public |
| `/api` (bare) | integration.routes (paths self-prefixed `/integrations/*`, `/projects/:id/integrations`) | webhooks public, reply/list auth | platform-services |
| `/api/policies` | policy.routes | auth + checkPermission(Policy) | hrms |
| `/api/employee-documents` | employee-document.routes | auth | hrms |
| `/api/contracts` | contract.routes | auth + checkPermission(Contract); PDF route bhi auth (2026-12 fix) | crm-sales |
| `/api/contract-templates` | contract-template.routes | auth + checkPermission(Contract) | documents/crm-sales |
| `/api/portal/contracts` | contract.routes `portalContractRouter` (sign/view yahi se; list/detail/pdf portal.routes se fallthrough) | client | portal-public |
| `/api/projects` | project.routes | auth + requireModule(projects) + checkPermission(Project); automation-rules CRUD bhi yahi mount par | projects-tasks |
| `/api/tasks` | task.routes | auth (+kuch routes par checkPermission) | projects-tasks |
| `/api/timesheets` | timesheet.routes | auth + checkPermission(Timesheet) | projects-tasks |
| `/api/expenses` | expense.routes | auth (permission sirf configs handlers me) | accounting |
| `/api/exit` | exit.routes | auth | hrms |
| `/api/onboarding` | onboarding.routes | auth (FE caller nahi hai) | hrms |
| `/api/settings` | settings.routes | auth + `checkPermission('Company', read/update)` (GET /taxes, /units par read guard nahi) | settings |
| `/api/notifications` | notification.routes | auth (`PUT /read-all` `:id` se shadowed hai ⚠️) | platform-services |
| `/api/search` | search.routes | auth | platform-services |
| `/api/emails` | email.routes | auth | platform-services |
| `/api/subscription-plans` | subscription-plan.routes | auth; writes authorize(Admin/Super Admin) | platform-saas |
| `/api/subscriptions` | subscription.routes | auth (RBAC andar) | platform-saas |
| `/api/services` | service.routes | auth | platform-saas |
| `/api/certificates` | certificate.routes | auth | documents |
| `/api/employees` (dusra mount) | experience-letter.routes | auth | documents |
| `/api/accounting` (dusra mount) | reconciliation.routes | auth only | accounting |
| `/api/lms/students` | student.routes | auth | lms |
| `/api/lms/courses` | course.routes | auth | lms |
| `/api/lms/enrollments` | enrollment.routes | auth | lms |
| `/api/lms/classes` | class.routes | auth | lms |
| `/api/lms/lectures` | lecture.routes | auth | lms |
| `/api/lms/exams` | exam.routes | auth | lms |
| `/api/platform/coa` | coa-template.routes | auth; writes superadmin | accounting/platform-saas |
| `/api/platform` | platform.routes | public plans + auth + superadmin gate (router.use baad me) | platform-saas |
| `/api/currencies` | currency.routes | auth | accounting |
| `/api/bulk-import` | bulk-import.routes | auth | platform-services |

Top-level non-API: `GET /health` (hamesha 200), `GET /api` (version banner), `GET /api/system/docs` (swagger JSON), `/uploads` static, socket.io `/socket.io/`.

⚠️ Dead mount: `invoice-public.routes.ts` file hai par **kabhi mount/import nahi hoti** — asal public invoice routes `invoice.routes.ts` ke andar hain.

## Frontend Routes (208 pages, `page.tsx` verified 2026-12-18)

Standalone/auth/public (7): `/`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/sso-callback`, `/careers/[companyId]`

`(main)` singles (10): `/dashboard`, `/calendar`, `/tasks`, `/profile`, `/payments`, `/notifications`, `/my-documents`, `/emails`, `/search`, `/sales/targets`

| Section | Pages | Grouped list |
|---------|-------|--------------|
| hrms | 26 | admin, assets, attendance, attendance/register, certificates (+new, [id], [id]/edit), departments, employees (+new, [id]), exit, holidays, leaves (+approvals, balances, types), my-attendance, performance/okrs, policies, positions, roster, shifts, teams, timesheets |
| settings | 18 | index hub, audit-logs, billing, certificate-templates, company, email, leave-types, locations (+create), memberships, payments, roles (+create, [id]), services, storage, subscription-plans, users |
| projects | 14 | index, new, [id] (overview, automation, backlog, files, financials, members, milestones, roadmap, settings, tasks, timesheets, wiki) |
| payroll | 14 | components, config, my-payslips, payslips, rules, run, structure (+bulk, [employeeId]), tax-declaration, tax-review, templates (+create, [id]) |
| portal | 11 | login, dashboard, contracts (+[id]), documents, invoices (+[id]), projects (+[id]), quotations (+[id]) |
| accounting | 8 | chart-of-accounts, journal, reports (aging, balance-sheet, gst-summary, ledger/[accountId], profit-loss, trial-balance) |
| crm | 8 | index, contracts (+create, [id], [id]/edit, templates, templates/create, templates/[id]/edit) |
| leads | 6 | index (→kanban redirect), create, list, kanban, [id], [id]/edit |
| lms | 6 | students, courses (+[id], [id]/classroom), enrollments, classes |
| superadmin | 6 | dashboard, tenants, plans, rules, coa, accounting |
| quotations | 7 | index, create, [id], [id]/edit, templates (+create, [id]/edit) |
| recruitment | 7 | jobs, candidates (+[id]), interviews (+[id]/scorecard), board, templates |
| invoices | 4 | index, create, [id], [id]/edit |
| clients | 4 | index, create, [id], [id]/edit |
| documents | 3 | index, templates, test (dev page ⚠️) |
| operations | 2 | projects, timesheets/approvals |
| helpdesk | 2 | index, [id] |
| attendance | 2 | settings/config, settings/holidays |
| public | 2 | invoices/[token], quotations/[token] |

Sum (snapshot): 7+10+26+18+14+14+11+8+8+6+6+6+7+7+4+4+3+2+2+2+2 = **167**. Grouping purane pass ki hai; canonical total `bash scripts/doc-counts.sh` → `frontend pages` se lo.
Modules detail har page ke liye module files me.

## Route-level Gotchas (quick list)

- Shadowing: `salary-component/structure` routers payroll se pehle; `GET /payroll/declarations/pending` `:employeeId` ke peeche chhupa hai; FE tax-review usi URL ko call karta hai.
- `PUT /notifications/read-all` `/:id` route se shadowed (FE NotificationCenter yahi broken call karta hai; `POST /mark-all-read` chalti hai).
- Duplicate registration: `POST /invoices/:id/revoke-link` do baar same file me.
- Fallthrough split: `/api/portal/contracts` list/detail/pdf `portal.routes` se, sign/view `portalContractRouter` se.
- Public surfaces jinhe dhyaan se rakho: recruitment public jobs/candidates, quotations/invoices `public/:token*`, platform plans catalog, careers page, `GET /api/upload/editor/*`, payments webhook + Cashfree platform webhook (signature-checked handlers me).
- Host-based routing: frontend `middleware.ts` allowed hosts (`localhost:3000`, `app.applizor.com`, `applizor-erp.vercel.app`, `iam.applizor.com`, `api.iam.applizor.com`) ke bahar `/_sites/<host>` rewrite karta hai — aisa route app me exist nahi karta.
