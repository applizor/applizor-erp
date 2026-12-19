---
type: Module
title: CRM & Sales
description: Clients (portal login samet), lead pipeline kanban + convert, quotations with public accept/signature, contracts lifecycle, sales targets — flows, duplicates aur FE mismatches samet.
tags: [crm, clients, leads, quotations, contracts, sales]
timestamp: 2026-12-11T00:00:00Z
---

# CRM & Sales

## Purpose

Deal flow: lead capture → pipeline stages → client conversion → **deal** (opportunity pipeline) → priced quotation (public link par
client sign bhi) → invoice (accounting) ya contract (alag creation) → sales targets tracking.

## Frontend

- Clients (4): list, create (inline category/sub-category + logo/profile uploads), [id] detail (linked quotations + documents tab approve/reject/download/delete), [id]/edit.
- Leads (6): index kanban redirect stub, kanban board (DnD, temperature cards), list ledger, create, [id] detail+activities, [id]/edit.
- Deals (3): `/deals` kanban board + list view (filters, metrics strip, export nahi), `/deals/[id]` detail (activities, linked quotations/invoices, stage move); lead detail se convert-to-deal.
- Quotations (7): list, create (880 lines — taxes/units/leads/clients/templates load, template apply/save-as), [id] detail (public link, duplicate, PDFs, send-email, convert, analytics), edit, templates CRUD.
- Contracts UI `/crm/contracts/*` (8): list, create (client/project/template select, phir create+send), [id] (company signature pad, send/remind, PDF, activity), edit, templates CRUD.
- Sales: `/sales/targets` (list+create, page **direct** `/sales/targets` call karta hai).
- Public: `/public/quotations/[token]` accept/reject + signature + PDFs.
- CRM home dashboard (`/crm`): leads/contracts/targets KPIs ⚠️ links galat hain (Gotchas).

Libs: `clients.ts`, `leads.ts`, `quotations.ts` sahi hain; `sales.ts` (dead-broken wrapper) Phase A T10 me delete ho gayi.

## Backend

Mounts: `/api/clients` (+requireModule crm), `/api/client-categories` (auth only), `/api/leads` (+requireModule crm), `/api/deals` (+requireModule crm), `/api/quotations` (public token routes samet), `/api/quotation-templates`, `/api/contracts` (+portal contracts alag mount), `/api/contract-templates`, `/api/sales`.

| File | Kaam |
|------|------|
| client.controller | CRUD (portal password bcrypt, welcome email portalAccess par), documents approve/reject/download/delete + notify email, logo/profile upload inline routes |
| clientCategory.controller | Category/sub CRUD — PermissionService import hai par call nahi karta, koi RBAC check nahi |
| lead.controller (1054 lines, live) | create/list scoped, kanban (`getLeadsKanban`: won/lost by status, baaki by stage), stage update, activities CRUD + complete, scheduleFollowUp, reengage email, **do convert endpoints** (enhanced + legacy) |
| deal.controller (D8) | Deal CRUD (scoped), stage move (won/lost side effects + activity), activities CRUD/complete (parent-deal scope), kanban (5 columns, 200 cap), metrics (byStage/won/lost/winRate/byOwner); lead→deal conversion idempotent (`Deal.leadId` unique + P2002 re-read) |
| controllers/crm/lead.controller + crm/sales.controller | ⚠️ dead duplicates, kabhi import nahi hote |
| quotation.controller (1356) | create (numbering, tax/discount math inclusive/exclusive, currency convert, reminders setup), update (items tx replace), convert-to-invoice, duplicate, PDFs, send-email (30d token auto), analytics, public link generate/revoke |
| quotation-public.controller | Token view (sent→viewed, viewCount, activity), accept/reject (signature+name+email), public PDFs (signed sirf accepted+signature par) |
| quotation-template.controller | JSON items templates, usageCount++, soft delete — apna PrismaClient ⚠️ |
| contract.controller + contract.service | Draft→send (portal link email/reminder)→company sign / client sign (status `signed`, edits block)→PDF; view/email-open counters; portal handlers (getMyContracts/sign/logView) isi me |
| contract-template.controller/service | Name/description/content CRUD, Contract module permission reuse |
| sales.controller | Targets create/list; `updateProgress` **stub** (achievedAmount kabhi update nahi) |

Services is module ke liye: `InvoiceService.generateNextNumber/createInvoice` (quotation convert), `CurrencyService.convert`, `PDFService.generateQuotationPDF/generateSignedQuotationPDF`, `SchedulerService.processQuotationReminders`, `ContractService` static methods.

## Prisma Models

`Client` (company, category/subCategory, GSTIN/PAN/TAN, currency INR default, **portalAccess+password+lastLogin — portal identity yahi hai**, receiveNotifications) · `ClientCategory`/`ClientSubCategory` · `Lead` (relation `companyRel` kyunki scalar `company` = lead ki org name hai; status new…, stage lead…, convertedToClientId plain string) + `LeadActivity` · `Quotation` (number globally unique + compound dono, publicToken unique, view/email counters, reminder fields, convertedToInvoiceId plain) + `QuotationItem` (unitPrice, tax legacy % + taxRateId + appliedTaxes teeno patterns) + `QuotationItemTax` + `QuotationActivity` + `QuotationTemplate` (items JSON required) · `Estimate` (⚠️ orphan — koi route/controller nahi) · `Contract` (client Cascade, creator required, templateId FK, signer fields; companySignerId plain) + `ContractActivity` + `ContractTemplate` · `SalesTarget` · `UnitType` (yahan bhi use hota hai)

## Key Flows

1. **Lead→Client**: create (stage lead/status new, assignee email agar creator alag ho) → kanban drag ya edit se stage move (temperature `lastContactedAt` se derived: hot ≤7d, warm ≤30d, else cold — store nahi hota) → activities/follow-ups `lastContactedAt/nextFollowUpAt` update karte hain; scheduler daily lead follow-up reminders (platform-services).
2. **Convert**: **enhanced** `POST /leads/:id/convert-to-client` (FE yahi use karta hai): fuller Client banta hai, lead `won/closed` + `convertedToClientId/convertedAt`, saari quotations `leadId→clientId` relink hoti hain (dono fields rehti hain), activity log. **Legacy** `POST /leads/:id/convert` (leadsApi wrapper use karta hai): lean Client, sirf status=converted. Quotation→Invoice enhanced fields par nirbhar hai.
3. **Quotation**: lead ya client ke against ban sakta hai (currency fallback client→lead→company) → send-email/generate-link (30d public token, status sent) → client public page dekhta hai (viewed) → accept signature ke saath ya reject → signed PDF available. Reminders scheduler se jab tak sent. Convert-to-invoice ke liye Client zaroori: agar sirf leadId hai to `lead.convertedToClientId` self-heal ya 400 "convert the lead first".
4. **Contract (alag creation)**: `POST /contracts {clientId, projectId?, templateId?}` draft → send (portal contracts link email) → portal view (VIEWED counter) → company sign aur client sign (client sign par status `signed`, edits blocked) → PDF download. **Quotation→Contract conversion endpoint exist nahi karta** — contract hamesha alag se banta hai.
5. **Project link**: contract existing `projectId` reference kar sakta hai; project creation independent hai (projects-tasks). Lead/quotation se project banane ka koi endpoint nahi.

## Gotchas

- ✅ Contract PDF auth fixed 2026-12: `GET /api/contracts/:id/pdf` ab `authenticate` ke saath hai (staff mount; pehle public tha). Portal `getContractById` ab client-ownership check karta hai (`contract.clientId !== req.clientId` → 404), sign/view par bhi.
- ✅ Quotation reminder casing fixed 2026-12: `utils/reminder-frequency.ts` canonical lowercase (`daily|weekly|3_days`) normalize karta hai; legacy `DAILY|WEEKLY|3_DAYS` rows bhi match hote hain, invalid value 400.
- Sales progress stub hai — CRM dashboard achievement percent published amounts (kabhi updated nahi) se banta hai. FE ka `lib/api/sales.ts` (jo `/crm/sales*` non-existent mounts call karta tha) T10 me delete ho gaya; targets page direct `/sales/targets` API use karta hai.
- CRM dashboard FE links broken: "New Lead" → `/leads/new` (asal `/leads/create`), Contracts → `/contracts` (UI `/crm/contracts` hai), aur `contract.totalValue`/`client.companyName` galat field names padhta hai (asal `contractValue`).
- Sidebar me Quotations item `Lead` module se gated hai, `Quotation` se nahi (galat gating).
- Kanban won/lost quirk: stage drag par status sirf won/lost columns par update hota hai — wapas drag karne par purana status reh sakta hai.
- ClientCategory & Sales par koi module permission check nahi (sirf authenticate+company scope); quotation-template `Quotation` module reuse karta hai permission ke liye.
- `Estimate` model schema me hai par pura orphan.

## Related

- [accounting.md](./accounting.md) (invoice convert, payments) · [projects-tasks.md](./projects-tasks.md) (contract project link) · [portal-public.md](./portal-public.md) (portal contracts/quotations) · [hrms.md](./hrms.md) (sales target employee)
- Test cases: TC-CRM-* in `../test-cases.md`
