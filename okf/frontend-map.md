---
type: FrontendMap
title: Frontend Map — Pages, Components, API Clients
description: Next 14 app-router structure, 170 routes grouped (routing-map me poora list), sidebar module map, auth localStorage flow, 22 API modules with duplicates marked, contexts/hooks, component inventory, styling system.
tags: [frontend, nextjs, components, api-client]
timestamp: 2026-12-11T00:00:00Z
---

# Frontend Map

Stack: Next.js **14.0.4** + React 18 + TypeScript, axios, Tailwind 3.4, Lucide icons, Lexical (rich text),
react-big-calendar, recharts, dnd (`@hello-pangea/dnd`). **Koi Radix/shadcn/clsx nahi** — UI components
hand-rolled hain, `lib/utils.ts#cn` sirf join-filter hai.

## App Structure

- `app/layout.tsx` (root): providers nesting `ToastProvider > AlertProvider > ConfirmationProvider > SocketProvider`.
- `app/(main)/layout.tsx`: client-side auth gate (token na ho to `/login`), `CurrencyProvider`, Sidebar + TopHeader + `<main class="app-main max-w-[1600px]">`.
- `app/portal/layout.tsx`: portal gate (token+user+`portalType=client` warna `/portal/login`).
- 7 nested layouts: accounting, attendance (pass-through), hrms (Suspense wrapper), payroll + recruitment (sticky tab bars), projects/[id] (header+permission tabs), sales (pass-through).
- `middleware.ts` auth **nahi** karta — host whitelist routing hai (allowed hosts: localhost:3000, app.applizor.com, applizor-erp.vercel.app, iam.applizor.com, api.iam.applizor.com; baaki `/_sites/<host>` rewrite — route exist nahi karta).

## Sidebar = Module Map (`components/Sidebar.tsx`)

70 items, static array + permission filtering (`usePermission().can`), category-grouped, `localStorage` me collapsed state:

| Category | Items |
|----------|-------|
| Main | Dashboard |
| HRMS (16) | Employees, Teams, Departments, Positions, Assets, Attendance (my-attendance), Holidays, My Leaves, Leave Approvals, Leave Balances, Shifts, Shift Roster, All Attendance, Leave Types, HR Policies, Certificates |
| Recruitment (5) | Job Openings, Candidates, Interviews, Kanban Board, Email Templates |
| CRM (6) | Leads, Clients, Client Memberships (settings/memberships), Quotations ⚠️ Lead module se gated, Quote Templates, Contracts |
| Finance (1) | Invoices |
| Payroll (9) | Payroll Cycles, Statutory Config, Compliance Rules, My Payslips, Salary Units, Structure Admin, Bulk Assignment, Salary Templates, Payroll Ledger |
| Accounting (7) | Chart of Accounts, Journal Entries, Trial Balance, Balance Sheet, Profit & Loss, GST Summary, AR/AP Aging |
| Operations (7) | Projects, Tasks, Calendar, Timesheets, Documents, Helpdesk, Email Center |
| LMS (5) | Students, Courses, Class Enrollments, Online Classes, LMS Certificates (hrms/certificates par hi jata hai) |
| Settings (7) | Roles & Permissions, Company Settings, Subscription Plans, Services, SaaS Subscription, S3 Storage, Email Settings |
| Platform Admin (6) | Platform Overview, Manage Tenants, Tenant Plans, Statutory Rules, COA Templates, Platform Accounting (role Super Admin) |

Student role ko sirf Dashboard + My Courses/Online Classes/My Certificates (renamed labels) dikhte hain.

## Auth Flow (frontend)

- Login page: `auth.login` → `POST /auth/login` → `/dashboard`; Google button backend SSO par redirect; SAML domain modal.
- Storage: `localStorage.token` (raw JWT) + `localStorage.user` (JSON). **Cookies/refresh tokens kahin nahi.**
- `useAuth()` (`contexts/AuthContext.tsx`, `lib/auth.ts` sirf re-export barrel): AuthProvider ek hi `GET /auth/profile` per session karta hai (module-level in-flight promise + token-keyed cache, StrictMode-safe; portal clients ke liye skip). Sab consumers (usePermission, Sidebar, TopHeader, SocketContext…) context se padhte hain, khud fetch nahi karte.
- Route protection sirf `(main)/layout` ka client check hai — bina token ke pehle `null` render hota hai phir redirect.
- 401 par axios interceptor storage clear karke `/login` (ya portal path par `/portal/login`) hard-redirect karta hai. Koi retry/queue nahi.
- Permission UI patterns: `usePermission().can(module, action)` (47 files), `<PermissionGuard module action>` (24), `AccessDenied` full-page (22 files), `useProjectPermissions` project-role matrix ke liye.

## API Layer

Axios instance `lib/api.ts`: baseURL browser me `getBaseUrl()/api`, SSR par `NEXT_PUBLIC_API_URL` warna `http://localhost:5000/api`; request par Bearer attach (+FormData par Content-Type delete); 401 handling upar jaisi.

20 modules `lib/api/*.ts` (har ek typed object export karta hai, types co-located). Note: `cms.ts`, `tickets.ts`, `sales.ts` Phase A (T10, 2026-12-12) me delete ho gaye kyunki unke endpoints backend me exist hi nahi karte the (neeche historical reason lines me):

| File | Endpoints/Area | Note |
|------|----------------|------|
| accounting.ts | COA, journal, reports, CSV download | |
| attendance.ts | attendanceApi, leavesApi, holidaysApi, leaveTypesApi, rostersApi | rostersApi me upload/sync-prev wrappers nahi |
| certificate.ts | certificateTemplateApi, certificateApi | |
| clients.ts | `/clients`, `/client-categories` | |
| ~~cms.ts~~ | ~~portal CMS ads~~ | deleted T10 — `/cms` ka koi backend mount nahi tha |
| document-templates.ts | templatesApi + DocumentTemplate type | ⚠️ documents.ts se duplicate type/api |
| documents.ts | documentTemplatesApi | ⚠️ upar wale se overlap; multipart shape alag |
| employee-documents.ts | mine/upload/delete | |
| employees.ts | employeesApi (`/employees`) | ⚠️ hrms.ts me dusra employeesApi bhi hai (project-members pages yahi use karte hain) |
| hrms.ts | departments/positions/employees/documents/shifts APIs | `documentsApi` `/documents/*` par hai, employee-documents par nahi |
| invoices.ts | CRUD + stats/summary | |
| leads.ts | `/leads` | convert legacy endpoint use karta hai |
| lms.ts | student/courses/enrollments/classes + payload mappers | |
| payments.ts | `/payments`, link, verify | |
| payroll.ts | process, post-to-accounting, components/structures/templates | |
| performance.ts | OKRs, reviews, exit/FnF | cycles wrappers nahi hain |
| policies.ts | get/create/delete | update nahi hai (page direct apiClient use karta hai) |
| quotations.ts | `/quotations` | |
| recruitment.ts | jobOpenings/candidates/interviews/offers | |
| ~~sales.ts~~ | ~~`/crm/sales*` call karta tha — mount exist nahi karta~~ | deleted T10; targets page direct `/sales/targets` use karta hai |
| subscriptions.ts | `/subscriptions` | |
| saved-views.ts | `/saved-views` CRUD (task board saved filters) | |
| teams.ts | `/employee-teams` | |
| ~~tickets.ts~~ | ~~`/tickets/mine`, DELETE, `/:id/comments` — teeno non-existent~~ | deleted T10; pages direct `/tickets/:id/reply` use karte hain |

Core libs: `auth.ts` (auth object + useAuth), `locale.ts` (raw fetch + manual Bearer ⚠️), `utils.ts` (cn), `utils/url.ts` (getBaseUrl/resolveUrl), `utils/clipboard.ts`.

## Contexts & Hooks

⚠️ `context/` aur `contexts/` **do dirs** hain (providers dono me bikhre hain):

| File | Deta hai |
|------|----------|
| context/AlertContext.tsx | AlertProvider, `useAlert()` (sirf 1 page import karta hai — Toast dominant hai) |
| context/ConfirmationContext.tsx | Promise-based `useConfirm()` (hooks/useConfirm sirf re-export hai) |
| context/CurrencyContext.tsx | Sirf `(main)` layout me; `useCurrency()` company currency |
| contexts/ToastContext.tsx | ToastProvider; `hooks/useToast` facade (`success/error/warning/info/notification`) |
| contexts/SocketContext.tsx | socket connect, `join-user/join-company`, notification par toast+ping; `useSocket()` |

Hooks: `usePermission`, `useProjectPermissions`, `useToast`, `useConfirm`, `hooks/useCurrency` ⚠️ (CurrencyContext se **alag** `useCurrency` — stateless INR formatter, naam clash!), `useAuth` (lib/auth.ts me hai, hooks/ me nahi).

## Components (101 tsx)

Root: `Sidebar`, `TopHeader` (⌘K search, attendance check-in/out button, NotificationCenter, profile menu), `PermissionGuard`, `AccessDenied`, `NotificationCenter`, `SignaturePad`. `components/Layout.tsx` (dead) Phase A T10 me delete ho gaya; `components/image.png` abhi bhi stray asset hai.

`ui/` (28 + Editor 2, T10 me DropdownMenu/Tabs delete hue): Button, Card, Badge, Input, Textarea, Select, CustomSelect, MultiSelect, CurrencySelect, Label, Switch, Table family, Dialog, Drawer, AlertDialog, ConfirmDialog, QuickAddModal, ScrollArea, Portal, Skeleton, LoadingSpinner, RichTextEditor/PagedRichTextEditor (Lexical), SlabBracketEditor, Toast/ToastContainer, aur **`PageHeader`** (saare pages ka standard header: title+subtitle+icon+actions).

Domain dirs (T10 ke baad): `hrms/` 11 (BulkImportModal, DocumentPreviewModal, attendance/LeaveBalanceCards, recruitment modals, timesheets modals), `quotations/` 6, `tasks/` 11 (KanbanTaskCard, TaskBoard, TaskDrawer, TaskCommentsPanel, TaskHistoryPanel, TaskAttachmentsPanel, TaskFilterBar, TaskExportButton, CommentItem, SavedViewsMenu, KanbanMoveSelect), `projects/` 5, `portal/` 5, `invoices/` 3 (InvoiceEmptyState/InvoiceFilterBar delete ho gaye), `clients/` 4, `skeletons/` 4, `leads/` 3, `recruitment/` 3 (ScheduleInterviewModal hrms copy ka duplicate), `settings/` 3, `dashboard/` 2 (AdminEnterprise + Student). `crm/` ke 6 components (KanbanBoard + 5 lead modals) T10 me delete ho gaye kyunki zero importers the.

Per-domain pattern: `*FilterBar` + `*EmptyState` + `*ListSkeleton` triplets (invoices/clients/leads/quotations).

## Theming System (Liquid Glass)

- `context/ThemeContext.tsx`: `AppTheme = 'default' | 'liquid-glass' | 'liquid-glass-dark'`; `data-theme` `<html>` par; localStorage `app_theme`; default par attribute removed (isliye default look bilkul purana rehta hai).
- Tokens `globals.css` ke `[data-theme="liquid-glass"]` / `[data-theme="liquid-glass-dark"]` blocks me (`--glass-bg`, `--glass-text`, `--glass-muted`, `--glass-accent`, `--glass-blur`…), utilities `.glass-*`; tailwind.config me `backdropBlur.glass`, `boxShadow.glass`, `colors.glass.*`.
- Blur sirf shell (Sidebar/TopHeader) aur overlays (Dialog/Drawer/AlertDialog/Toast) par; cards/tables/inputs solid translucency par (scroll perf).
- Switcher: TopHeader profile menu, `/settings/appearance` page, Sidebar → Settings → Appearance (bina module gate).
- Naya component add karte waqt default branch ke saath `isGlass ? 'glass-x' : ''` pattern follow karo (14 primitives me maujood).

## Styling System

- `tailwind.config.js`: `primary` petrol-blue scale (600 `#0b4d6e`), `brand` (dark/teal/blue), soft motion tokens (180/280ms), koi plugins nahi.
- `app/globals.css` (~563 lines): CSS vars (primary, semantic colors, radius/shadow/motion), **`.ent-*` component-class layer** (`.ent-table`, `.ent-card`, `.ent-button-*`, `.ent-badge-*`, inputs, page title) — pages Tailwind utilities ke saath ye classes mix karte hain. Naya page banate waqt PageHeader + ent-classes hi convention hai (details `.agent/rules/ui-rules.md` me).
- `public/` me sirf `debug-permissions.html` hai. `types/` me sirf `cms.ts` (CMS interfaces) — baaki types har lib/api file me co-located hain.

## Frontend Gotchas (quick)

- Auth purely client-side hai; middleware token check nahi karta.
- Build gates disabled hain next.config me (lint/type ignore) — type errors build nahi rokde.
- `/documents/test` dev page aur `public/debug-permissions.html` production tree me shipped hain.
- Hardcoded fallbacks: `http://localhost:5000/api` (3 jagah), portal page me `http://<subdomain>.localhost:3001`, middleware allowed-domains hardcoded list.
- Broken FE↔BE contracts ki poori list relevant module files ke Gotchas me hai (documents/tickets/sales/payroll/profile/settings-users sabse bade hain).
