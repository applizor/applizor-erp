---
type: Configuration
title: AGENTS.md — AI Context Loader
description: Task-wise routing — pehle kaunsi okf file padho, phir code. Fresh code-verified bundle (2026-12-11).
tags: [agents, okf, context, configuration]
timestamp: 2026-12-11T00:00:00Z
---

# Applizor ERP — AI Agent Instructions

Is project ki saari knowledge **`okf/` bundle** me hai (fresh; counts 2026-12-18 ko re-verified: 154 models, 76 route files, 203 pages). Purani docs (`docs/`, purani `okf/`, `.agent/rules` duplicates) delete ho chuki hain; binary blueprints `archive/` me hain.

## Loading Order (har task ke liye)

1. `okf/index.md` — master map (module table, architecture, quick reference). Hamesha pehle.
2. Task ke hisab se **neeche wali table se ek module file** — poora bundle ek saath mat padho.
3. Zaroorat par sirf: `okf/routing-map.md` (URL dhundhna), `okf/backend-map.md` (model/service dhundhna), `okf/frontend-map.md` (page/component/lib dhundhna), `okf/setup-architecture.md` (chalana/deploy).
4. Raw source files sirf tab, jab OKF summary specific detail ke liye insufficient ho.

## Task → Pehle Ye Padho

| Task | Pehle padho |
|------|-------------|
| Payroll calculation / payslip / statutory / TDS bug | `okf/modules/payroll.md` (+ hrms attendance LOP ke liye) |
| Attendance, leave, roster, shifts, performance, onboarding, exit | `okf/modules/hrms.md` |
| Employee master / departments / teams | `okf/modules/hrms.md` |
| Journal, COA, trial balance, GST reports, invoices, payments, expenses, reconciliation | `okf/modules/accounting.md` |
| Clients, leads, quotations, contracts, sales targets | `okf/modules/crm-sales.md` |
| Projects, tasks, sprints/epics, timesheets, timers, automation rules | `okf/modules/projects-tasks.md` |
| Jobs, candidates, interviews, offers, kanban hire | `okf/modules/recruitment.md` |
| Students, courses, lectures, exams, enrollments | `okf/modules/lms.md` |
| PDF generation, templates, letterhead, certificates, experience letter | `okf/modules/documents.md` |
| Tickets / helpdesk | `okf/modules/helpdesk.md` |
| Login, JWT, roles, permissions, SSO (Google/SAML), password reset | `okf/modules/auth-rbac.md` |
| Tenants, plans, limits, superadmin, subscription purchase | `okf/modules/platform-saas.md` |
| Company settings, branches, tax rates, email/payment/storage config | `okf/modules/settings.md` |
| Client portal, public token pages, careers | `okf/modules/portal-public.md` |
| Email, notifications, scheduler/cron, Slack/Teams, search, audit, bulk-import, currency | `okf/modules/platform-services.md` |
| Naya API endpoint | `okf/routing-map.md` + concerned module file, phir `.agent/rules/development-rules.md` |
| DB model / schema change | `okf/backend-map.md` + concerned module file |
| Koi bhi UI page/component | `okf/frontend-map.md` + concerned module file, phir `.agent/rules/ui-rules.md` |
| UI copy text (labels, buttons, errors, empty states) | `.agent/rules/ui-rules.md` + concerned module file ke page descriptions |
| Test likhna / deployment se pehle check | `okf/test-cases.md` + `TASK_TRACKER.md` |
| Project chalana / env / deploy problem | `okf/setup-architecture.md` |
| "Abhi project kis haal me hai?" / handoff | `HANDOFF.md` + `TASK_TRACKER.md` |

## Rules (binding)

- **Zero hallucination**: koi bhi path/count/endpoint bina `ls`/`grep`/file-read verify kiye mat likho. Numbers hamesha command se lo.
- **Scope lock**: approve kiya hua scope hi karo; expansion par pehle user approval. Destructive actions (delete/migrate/deploy) explicit confirmation ke baad hi.
- **Evidence before completion**: test/lint/build/preflight chalao, output report karo. Bina evidence "done" nahi.
- Poore rules: `.agent/rules/development-rules.md`, `.agent/rules/ui-rules.md`, `.agent/rules/agent-rules.md`. Subagent routing: `.agent/subagents.md`.
- Global workspace rules (`~/.config/opencode/AGENTS.md`) bhi laagu hain; is file ke task-specific instructions unke upar hain jahan conflict ho (project-specific routing yahi decide karti hai).

## OKF Maintenance

Significant change aaya to concerned module file update karo, counts badle to `okf/index.md`/maps bhi badlo, `TASK_TRACKER.md` status + `CHANGELOG.md` entry + zaroorat par `HANDOFF.md` update karo. Ek hi fact ek hi jagah likho — duplicate copies mat banao (purani docs ki sabse badi problem yehi thi).

## Ek Line Me Project

Multi-tenant ERP (Express+Prisma/PostgreSQL backend port 5000, Next.js 14 frontend port 3000), modules: HRMS, Payroll, Accounting, CRM/Sales, Projects, Recruitment, LMS, Documents, Helpdesk, client Portal, Platform SaaS. Deployment gate: `bash scripts/preflight.sh` bina PASS hue deploy nahi.
