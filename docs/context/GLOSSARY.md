# Glossary

Purpose: Domain terms as they actually appear in this codebase. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

| Term | Definition (1 line) | Evidence location |
|------|---------------------|-------------------|
| **Tenant / Company** | Ek customer organization; har tenant ka data `Company` row ke `companyId` se scope hota hai. | `backend/prisma/schema.prisma:104` (`model Company`); `backend/src/prisma/client.ts` (scoping) |
| **Client** | Tenant ka customer jo portal par login karta hai (staff user nahi). | `backend/prisma/schema.prisma:250` (`model Client`, `portalAccess` flag :269) |
| **ClientTeamMember** | Client ke organization ka extra member jo portal par `client_member` actor ban ke aata hai. | `backend/prisma/schema.prisma:313`; `backend/src/utils/portal-access.ts:16` |
| **ProjectClientMember** | Kisi project par assign kiya gaya client team member (portal project access). | `backend/prisma/schema.prisma:1057`; `backend/src/utils/portal-access.ts:41` |
| **TaskClientAssignee** | Task par assign kiya gaya client team member. | `backend/prisma/schema.prisma:1000` |
| **Portal actor** | Portal request karne wala identity: main `client` ya `client_member`; access decisions `portal-access.ts` me centralize hain. | `backend/src/utils/portal-access.ts:4-16` |
| **PortalAuthToken** | Portal ki invite/reset/change-password one-time tokens (identity lifecycle). | `backend/prisma/schema.prisma:341`; commit `5d1fbeb` |
| **Lead** | Pre-sales prospect, client banne se pehle. | `backend/prisma/schema.prisma:383` (`model Lead`) |
| **Quotation** | Client/lead ko diya gaya price quote (items + taxes + templates). | `backend/prisma/schema.prisma:454` (`model Quotation`) |
| **Contract** | Client ke saath agreement; template se banta hai, portal par sign hota hai. | `backend/prisma/schema.prisma:2171` (`model Contract`) |
| **OKF** | Open Knowledge Format — repo ka `okf/` documentation bundle (index, maps, module files) jo agents/humans ke liye canonical hai. | `okf/index.md` |
| **StatutoryRule** | Effective-dated statutory rule (PF/ESI/PT/CPF etc.) global ya company override ke saath; payroll amounts inhi se aate hain. | `backend/prisma/schema.prisma:2862`; `backend/src/services/statutory-rule.service.ts` |
| **PostingAccountMapping** | Posting role (e.g. salary payable, PF payable) → `LedgerAccount` ka mapping; journals isi se accounts chunte hain. | `backend/prisma/schema.prisma:2124`; `backend/src/services/posting-account.service.ts:9` (`POSTING_ROLES`) |
| **SOW** | Statement of Work PDF for a project (global letterhead standard). | `backend/src/controllers/project.controller.ts:1896`; route `backend/src/routes/project.routes.ts:34` (`/:id/sow`) |
| **Roster** | Shift roster — employee/date par shift assignment (`ShiftRoster`). | `backend/prisma/schema.prisma:1468` (`model ShiftRoster`); `backend/src/services/roster-validator.service.ts` |
| **LOP** | Loss of Pay days (unpaid leave/absence) jo payroll deductions me jate hain. | `backend/src/controllers/leave.controller.ts:795`; `backend/src/controllers/payroll.controller.ts:319` |
| **FnF** | Full & Final settlement on exit (earnings, dues, deductions ka statement). | `backend/src/services/performance.service.ts:50-53` (`calculateFnF`); route `backend/src/routes/performance.routes.ts:13` |
| **ECR / ESIC** | Statutory returns: EPFO ECR (Electronic Challan-cum-Return) aur ESIC monthly return files. | `backend/src/services/compliance.service.ts:260` (ECR), `:320` (ESIC), `:54` (IN exports) |
| **TenantPlan vs SubscriptionPlan** | Do alag systems: `TenantPlan` = platform → tenant limits/modules (maxUsers, enabledModules); `SubscriptionPlan` = tenant apne clients ko bechta hai (companyId, price, service). | `backend/prisma/schema.prisma:2811` (`TenantPlan`) vs `:2432` (`SubscriptionPlan`); `okf/modules/platform-saas.md` |
| **API Workspace** | In-app Postman replacement: collections, folders, requests, environments, access grants, history aur docs. | `backend/prisma/schema.prisma:3080` (`ApiCollection`), `:3116` (`ApiRequest`), `:3138` (`ApiEnvironment`); `okf/modules/api-workspace.md` |
