---
type: Module
title: Client Portal & Public Pages
description: Alag client identity (Client table) portal — dashboard, quotations/contracts accept+sign, invoices pay, projects/tasks, documents — aur public token pages + careers apply.
tags: [portal, client, public, careers, token]
timestamp: 2026-12-11T00:00:00Z
---

# Client Portal & Public

## Purpose

Clients (customers) ko apna clean surface: apne invoices/quotations/contracts/projects/tasks/documents —
staff ERP se alag login, alag layout, alag identity. Aur public side: bina login token-link pages
(invoice/quotation) aur careers apply form.

## Frontend

- Portal (`/portal/*`, 11 pages, apna layout gate): login, dashboard, quotations (+[id] accept/reject signature ke saath + PDF), invoices (+[id] export/PDF/pay), contracts (+[id] view-log + client sign), projects (+[id] tasks/milestones), documents (list/upload/delete/download).
- Portal components: `components/portal/` (PortalTaskBoard, PortalTaskDetailModal, PortalCreateIssueModal, PortalFiles, PortalRoadmap).
- Public: `/public/invoices/[token]`, `/public/quotations/[token]` (bina login view/accept/reject/pay/PDF), `/careers/[companyId]` (public jobs + apply form).

## Backend

| Surface | Routes | Auth |
|---------|--------|------|
| Portal login | `POST /api/portal/login` | public — Client active+portalAccess password verify → **same JWT format** (`generateToken(client.id)`, koi type claim nahi) |
| Portal resources | `/api/portal/dashboard`, quotations list/detail/pdf/accept/reject, invoices list/export/detail/pdf, contracts list/detail/pdf, projects list/milestones/documents, milestones review, documents list/upload/download/delete, tasks CRUD+comments+docs+history (`portal.task.controller`) | `authenticateClient` (`middleware/client.auth.ts` — Client row dobara load, active+portalAccess check; ⚠️ company context store set nahi karta, handlers `clientId` se scope karte hain) |
| Portal contracts sign/view | `/api/portal/contracts/:id/sign`, `/view` | client — **dusre router** (`portalContractRouter` contract.routes se) par; list/detail/pdf portal.routes se aate hain (same prefix fallthrough) |
| Portal upload | `POST /api/portal/upload/editor-asset` aur portal.routes me `/upload/editor-asset` | client — ek hi controller, do registrations (duplicate) |
| Public tokens | `/api/invoices/public/:token*` (view/download/pay), `/api/quotations/public/:token*` (view/accept/reject/pdf/signed-pdf) | public — token+enabled+expiry guarded; view counters + activity logging IIS/UA/device ke saath |
| Careers | `GET /api/recruitment/public/jobs/:companyId`, `POST /api/recruitment/public/candidates` | public (recruitment module) |

Portal task controller staff task jaise hi automation triggers fire karta hai (create/status) aur socket updates bhejta hai — portal se bana task staff boards par dikhta hai, comments `clientId` author ke saath hote hain.

## Identity Model (dhyaan se)

- `Client` model par hi portal credentials hain: `password?` (bcrypt), `portalAccess=false`, `status`, `lastLogin` — staff User se alag table, alag login endpoint.
- Token format dono ka **ek jaisa** hai (secret bhi ek). Galat middleware se lookup fail hota hai isliye cross-use practical me nahi hota, par design me type claim na hona ek known weakness hai (auth-rbac Gotchas).
- FE storage: wahi `localStorage.token/user` keys + `portalType='client'` marker; 401 par interceptor portal paths ko `/portal/login` par bhejta hai.
- Quotation ownership portal me clientId **ya lead email match** se bhi milti hai (converted leads ke liye).

## Key Flows

1. **Portal login→dashboard**: OTP nahi, seedha password → JWT → `/portal/dashboard` (active projects, due invoices, task review buckets, staff comment feed).
2. **Quotation accept (portal ya public)**: detail khulne par `viewed` transition + VIEWED activity → accept par signature+name+email required → accepted + client/company emails + activity. Reject analogous.
3. **Invoice pay**: public/portal invoice → pay → gateway link (whiteLabel feature required — accounting) → verify/webhook par paid|partial. ⚠️ FE portal invoice pay page staff `POST /payments/link` ko **client token ke saath** call karta hai — us route par `authenticate` (staff) hai, client id User lookup fail karega; asal kaam public pay endpoint karti hai (`/invoices/public/:token/pay`). (FE code me seen; route staff-gated hai verified.)
4. **Contract sign**: portal contracts list (draft excluded) → detail view log → signature se sign (`signed`, company ko email) → PDF download.
5. **Milestone review**: portal client milestone approve/reject karta hai → completed + socket emit + manager notifications.
6. **Documents**: client upload → Document `status=submitted` + staff ko email/notification; staff client.controller se approve/reject karta hai (crm-sales).

## Gotchas

- Contract portal detail (`getContractById`) controller me client-ownership check nahi hai — companyClientId filter service me optional hai; sign/view dusre router se aate hain jahan checks aur hain. Dhyaan se audit karo is surface ko haath lagane se pehle.
- `GET /api/contracts/:id/pdf` (staff mount) bina auth ke hai — portal wala PDF authenticated route (`/api/portal/contracts/:id/pdf`) alag se hai (crm-sales Gotchas).
- Duplicate editor-asset registrations (portal.routes + portal.upload.routes).
- Careers apply me resume upload FE se jata hi nahi; job cards par "Remote/Hybrid · Full-Time" hardcoded text dikhta hai (job data se nahi).
- Public invoice by-id routes (`/api/invoices/:id/public`) token wale se alag, bina guard ke hain — accounting Gotchas dekho (ye portal-public ka bhi hissa hai kyunki wahi URLs hain).

## Related

- [auth-rbac.md](./auth-rbac.md) (token sameness) · [crm-sales.md](./crm-sales.md) (client/quotation/contract creation) · [accounting.md](./accounting.md) (public pay + gateways) · [recruitment.md](./recruitment.md) (careers backend)
- Test cases: TC-POR-* in `../test-cases.md`


## Portal Team (Client sub-users) — 2026-12-14

Main client (portal admin) ab apni team bana sakta hai; members apne login se sirf assigned projects par kaam karte hain.

- **Models:** `ClientTeamMember` (clientId parent, email global unique, status invited/active/disabled), `ProjectClientMember` (project-wise role manager/member/viewer + flags canManageTasks/canReviewMilestones/canUploadDocuments/canComment/canViewBudget), `TaskClientAssignee`; `TaskComment.clientMemberId`, `TaskHistory.clientMemberId`.
- **Login:** same `/api/portal/login`; pehle main `Client` phir `ClientTeamMember` (active). JWT me optional type claim (`client`/`client_member`); purane claim-less tokens compatible. `authenticateClient` `req.portalActor` set karta hai aur company context chalata hai.
- **Access resolver:** `backend/src/utils/portal-access.ts` `accessibleProjectWhere(actor)` / `getProjectAccess` — main client ko apne saare projects, member ko sirf assigned. Saare portal handlers isi se chalte hain (direct `project.clientId` checks nahi).
- **Endpoints:** staff `/api/clients/:id/team` (Client read/update), `/api/projects/:id/client-members` (Project + project manager guard); portal `/api/portal/team*` (main client only) incl. resend-invite aur project role assign.
- **Rules:** billing (invoices/quotations/contracts) sirf main client ko; member task edit/status ke liye `canManageTasks`, milestone review `canReviewMilestones`, document upload `canUploadDocuments`. In-app member notifications Phase 2.5 hai (abhi email notifications).
