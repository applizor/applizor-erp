# Route Map

Purpose: Thin index of top-level route sections; full mounts and page routes live in the canonical file. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

Canonical (do not duplicate): [`okf/routing-map.md`](../../okf/routing-map.md) has the complete backend mount table (80 route files, mount order, auth legend) and the grouped frontend page list (208 `page.tsx` routes).

Endpoint-level detail (METHOD + path + permission) is in [`okf/modules/*.md`](../../okf/modules/). This file only lists the top-level sections.

## Backend Sections (`/api` prefix)

| Section | Mounts (summary) |
|---------|------------------|
| Auth & RBAC | `/auth` (+ `/sso/*`), `/roles` |
| Company & Settings | `/company`, `/branches`, `/settings` |
| Portal (client identity) | `/portal`, `/portal/upload`, `/portal/contracts` |
| CRM & Sales | `/clients`, `/client-categories`, `/leads`, `/quotations`, `/quotation-templates`, `/sales` |
| Accounting & money | `/invoices`, `/payments`, `/accounting`, `/expenses`, `/currencies` |
| HRMS | `/employees`, `/departments`, `/positions`, `/employee-teams`, `/attendance-leave`, `/shifts`, `/shift-rosters`, `/performance`, `/policies`, `/assets`, `/exit`, `/onboarding`, `/employee-documents` |
| Payroll & Tax | `/payroll`, `/payroll/components`, `/payroll/structure`, `/tax-declarations` |
| Projects & Tasks | `/projects`, `/tasks`, `/timesheets`, `/automation` |
| Recruitment | `/recruitment` |
| Documents & Contracts | `/documents`, `/document-templates`, `/certificates`, `/contracts`, `/contract-templates` |
| Helpdesk | `/tickets` |
| LMS | `/lms/students`, `/lms/courses`, `/lms/enrollments`, `/lms/classes`, `/lms/lectures`, `/lms/exams` |
| Platform & SaaS | `/platform`, `/platform/coa`, `/subscription-plans`, `/subscriptions`, `/services` |
| Platform services | `/emails`, `/notifications`, `/search`, `/audit-logs`, `/upload`, `/bulk-import`, `/` (integration routes) |

Non-API top-level: `GET /health`, `GET /api`, `GET /api/system/docs`, `/uploads` static, `/socket.io/`. Dead mount note and route-level gotchas (shadowing, duplicate registration): `okf/routing-map.md`.

## Frontend Sections

`okf/routing-map.md` ke "Frontend Routes" section me grouped list hai (hrms, settings, projects, payroll, portal, accounting, crm, leads, lms, superadmin, quotations, recruitment, invoices, clients, documents, operations, helpdesk, attendance, public, plus standalone/auth pages). Yahan repeat nahi kiya.
