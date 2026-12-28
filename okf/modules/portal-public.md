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
3. **Invoice pay**: public/portal invoice → `POST /api/portal/invoices/:id/pay` (uses `paymentService` with `whiteLabel` check, ownership, and remaining balance guard) → gateway link → verify/webhook par `paid`/`partial`.
4. **Contract sign**: portal contracts list (draft excluded, `requireMainClient`) → detail view log → signature se sign (`draft` blocked; company sign required first; `signed` + company email) → PDF download (`company` included + `nosniff`).
5. **Milestone review**: portal client milestone approve/reject karta hai (duplicate blocked, remarks max 2000) → completed + socket emit (`project-portal:${id}`) + manager/admin notifications.
6. **Documents**: client upload (`TICKET_ATTACHMENT_*` dotless ext + MIME deny-list, `projectId` validated, `clientMemberId` tracked) → Document `status=submitted` + staff notification; download checks `companyId` via `StorageService.getFileStream`.

## Gotchas

- ✅ Contract portal detail ownership fixed 2026-12: `getContractById` ab client token par `contract.clientId !== req.clientId` check karke 404 deta hai (service `companyId` filter + controller ownership check); sign/view par bhi checks hain.
- ✅ `GET /api/contracts/:id/pdf` (staff mount) ab `authenticate` ke saath hai; portal wala PDF route (`/api/portal/contracts/:id/pdf`) alag authenticated hai (crm-sales Gotchas).
- Duplicate editor-asset registrations (portal.routes + portal.upload.routes).
- Careers apply me resume upload FE se jata hi nahi; job cards par "Remote/Hybrid · Full-Time" hardcoded text dikhta hai (job data se nahi).
- ✅ Public invoice by-id routes (`/api/invoices/:id/public`) 2026-12 me hata diye gaye — public access sirf token routes (`/public/:token*`) se hai (accounting Gotchas dekho).

## Related

- [auth-rbac.md](./auth-rbac.md) (token sameness) · [crm-sales.md](./crm-sales.md) (client/quotation/contract creation) · [accounting.md](./accounting.md) (public pay + gateways) · [recruitment.md](./recruitment.md) (careers backend)
- Test cases: TC-POR-* in `../test-cases.md`


## Portal Team (Client sub-users) — 2026-12-14

Main client (portal admin) ab apni team bana sakta hai; members apne login se sirf assigned projects par kaam karte hain.

- **Models:** `ClientTeamMember` (clientId parent, email global unique, status invited/active/disabled), `ProjectClientMember` (project-wise role manager/member/viewer + flags canManageTasks/canReviewMilestones/canUploadDocuments/canComment/canViewBudget), `TaskClientAssignee`; `TaskComment.clientMemberId`, `TaskHistory.clientMemberId`.
- **Login:** same `/api/portal/login`; pehle main `Client` phir `ClientTeamMember` (active). JWT me optional type claim (`client`/`client_member`); purane claim-less tokens compatible. `authenticateClient` `req.portalActor` set karta hai aur company context chalata hai.
- **Access resolver:** `backend/src/utils/portal-access.ts` `accessibleProjectWhere(actor)` / `getProjectAccess` — main client ko apne saare projects, member ko sirf assigned. Saare portal handlers isi se chalte hain (direct `project.clientId` checks nahi).
- **Endpoints:** staff `/api/clients/:id/team` (Client read/update), `/api/projects/:id/client-members` (Project + project manager guard); portal `/api/portal/team*` (main client only) incl. resend-invite aur project role assign.
- **Rules:** billing (invoices/quotations/contracts) sirf main client ko; member task create/edit/status ke liye `canManageTasks`, milestone review `canReviewMilestones`, document upload `canUploadDocuments`, comment `canComment`. Portal UI `320px+` mobile responsive (`MobileCard` lists + stacked layouts).
- **Hardening (2026-12-28, migration `20261228130000_client_portal_hardening`):** added `Document.clientMemberId`, `ApiRequestHistory.actorClientId`, and staff-only `ApiWorkspaceSettings.clientApiEnabled` (default `false`). Main client and members never manage API access grants/settings. Added `GET /api/portal/projects/:id`, `GET /api/portal/projects/:id/statuses`, `POST /api/portal/invoices/:id/pay`, staff `TaskDrawer` `visibility` toggle, inline Add/Invite Client Member modals (portal project + staff members page), `project-portal:${id}` Socket.IO room separation, `company.isActive`/subscription checks, normalized member login errors, and API grant cleanup on member removal.
