# CRM Deals Pipeline (D8) — Implementation Spec

Date: 2026-12-19
Owner: architect (spec only; no application code in this change)
Status: Contract frozen. Devs must not invent routes, fields, error messages, permission modules or stage keys beyond this document.
Related: `docs/audit/2026-12-18-improvement-task-list.md` (D8), `okf/modules/crm-sales.md`, `okf/routing-map.md`, `okf/backend-map.md`, `okf/frontend-map.md`, `.agent/rules/ui-rules.md` (C5/C7 standards)

---

## 0. Verified current state (read from code, not assumed)

| What | Reality | Evidence |
|---|---|---|
| Deal entity | **Does not exist.** No `Deal`/`Opportunity` model, route, controller, page or nav entry anywhere. | `grep -i "deal" backend/prisma/schema.prisma` → none; `grep "\bDeal\b" backend/src frontend` → only email copy in `email.service.ts:1446,1450` |
| Lead model | `Lead` has `stage` (default `lead`), `status` (default `new`), `value Decimal?(12,2)`, `probability Int`, `currency`, `source`, `priority`, `tags String[]`, `assignedTo`, `createdBy`, `convertedToClientId` (**plain string, no FK**), `activities LeadActivity[]`, `quotations Quotation[]`. | `backend/prisma/schema.prisma:395-437` |
| Lead activity | `LeadActivity` mirrors what a deal activity needs (type/title/description/outcome/scheduledAt/completedAt/dueDate/assignedTo/createdBy/status) but has **no `companyId`** and no user FKs. | `backend/prisma/schema.prisma:439-464` |
| Lead routes | `/api/leads` with `authenticate` + `requireModule('crm')`; kanban, CRUD, stage move, convert-to-client, activities, follow-up, reengage. | `backend/src/routes/lead.routes.ts:24-49`; mounted at `backend/src/server.ts:173-174` |
| Lead kanban | `GET /leads/kanban/board` groups by `stage`, but `won`/`lost` columns filter by `status`; `PUT /leads/:id/stage` writes `{stage, status}` and logs a `LeadActivity`. Frontend board uses `@hello-pangea/dnd` + `KanbanMoveSelect` keyboard fallback. | `backend/src/controllers/lead.controller.ts:400-514`; `frontend/app/(main)/leads/kanban/page.tsx:18-26,53-87` |
| Lead → client conversion | `POST /leads/:id/convert-to-client` is transactional and idempotent (atomic `updateMany` claim on `convertedToClientId: null`), creates `Client`, sets lead `won/closed`, relinks quotations `leadId → clientId`. | `backend/src/controllers/lead.controller.ts:517-635` |
| Quotation links | `Quotation` has `leadId?` and `clientId?` (both plain FKs, no `dealId`); list filters by both; create derives currency from client else lead else company. | `backend/prisma/schema.prisma:466-530`; `backend/src/controllers/quotation.controller.ts:29-30,137-145,241-264` |
| Quotation → invoice | `InvoiceService.convertQuotationToInvoice` is idempotent via `convertedToInvoiceId`; client resolution = `quotation.clientId` → `lead.convertedToClientId`, else 400. | `backend/src/services/invoice.service.ts:810-862` |
| RBAC | `SYSTEM_MODULES` in `role.controller.ts` contains `Lead`, `LeadActivity`, `Quotation`, `Ticket`, `KnowledgeBase`…; there is **no `Deal`**. Permissions are checked with `PermissionService.hasBasicPermission` + `getScopedWhereClause(user, module, action, table, createdField, ownerField)`. `checkPermission(module, action)` middleware also exists. Role UI gains modules via `POST /roles/sync-permissions`. | `backend/src/controllers/role.controller.ts:7-21,43-96`; `backend/src/services/permission.service.ts:14-53,103-147`; `backend/src/middleware/auth.ts:133-169`; `frontend/hooks/usePermission.ts:8-59` |
| Tenancy | A Prisma extension auto-injects `companyId` into queries for every model that **has a `companyId` field** (via AsyncLocalStorage). Models without the field (e.g. `LeadActivity`) are not auto-scoped and must be scoped through their parent. Mutations on tenant models are auto audit-logged. | `backend/src/prisma/client.ts:8-11,80-140`; `backend/tests/integration/tenant-scoping.test.ts:17-141` |
| Prisma enums | **Zero enums** in the schema; all lifecycle fields are `String` (`Lead.stage/status`, `Ticket.status`, `Quotation.status`). Configurable per-project statuses exist only as the `ProjectStatus` table. | `grep "^enum " schema.prisma` → none; `backend/prisma/schema.prisma:666-682` |
| Migrations | Timestamped folders, e.g. `20261219090000_helpdesk_attachments`. | `backend/prisma/migrations/` |
| Shared UI | `Dialog`, `Pagination`, `ErrorState`, `EmptyState`, `MobileCardList`, `KanbanMoveSelect`, `PageHeader`, `AccessDenied`, `KanbanColumnSkeleton`, `PermissionGuard`, `usePermission().can`. | `frontend/components/ui/*`; `frontend/components/{AccessDenied,PermissionGuard}.tsx`; `frontend/hooks/usePermission.ts:61` |
| Nav | CRM entries in Sidebar (`Leads`, `Clients`, `Quotations`, …) and CommandPalette. | `frontend/components/Sidebar.tsx:131-137`; `frontend/components/ui/CommandPalette.tsx:76-80` |
| Tests | Backend Jest: unit `backend/tests/unit/**`, integration `backend/tests/integration/**` (`npm run test:integration`, real Postgres via `scripts/test-db-setup.sh`). Frontend gates: `npm run lint`, `npm run build`. | `backend/package.json:17-19`; `backend/jest.config.js:13,16`; `frontend/package.json:10,12` |

---

## 1. Goal, non-goals, success criteria

### Goal

Add a real **Deal/Opportunity** entity after lead qualification, with a sales pipeline:

1. `Deal` separate from `Lead` (lead = contact/intake, deal = money opportunity), one deal per converted lead.
2. Pipeline stages with kanban + list views, value, currency, probability, expected close date, owner.
3. Activities/notes per deal (same working model as lead activities).
4. Lead → Deal conversion (idempotent, transactional) and Deal ↔ Quotation/Invoice linking.
5. Pipeline metrics: per-stage totals, weighted value, win rate.

### Non-goals (explicitly out of scope)

- No custom/configurable pipeline stages (no `DealStage` table or admin UI) — decision in §2.2.
- No changes to the existing lead kanban, lead stages, or lead → client conversion semantics (only the two additive hooks in §3.4/§4.6).
- No automatic lead → client conversion when a deal is won.
- No deal forecast/reporting beyond the metrics endpoint; no dashboard KPI changes.
- No email/notification on deal assignment or stage change (lead assignment email stays as-is).
- No scheduler-driven deal activity reminders.
- No direct `Invoice.dealId`; invoice linkage is read-only through `Quotation.convertedToInvoiceId`.
- No contract linking, no portal/public deal pages, no import/export, no soft delete/archive, no sales-target integration.
- No `Lead` stage/value removal or data migration from leads into deals (conversion copies fields at click time only).

### Success criteria

- A user with the right permissions can convert a lead exactly once into a deal, see it on the board, move it through stages with an activity trail, and read correct pipeline metrics.
- A quotation can be created against a deal and converted to an invoice using the deal's client.
- Cross-tenant ids are rejected everywhere; a role without `Deal` permission cannot read or mutate deals.
- Every task in §7 passes the two-stage QA gate (spec compliance + typecheck/tests/build).

---

## 2. Data model

### 2.1 Lifecycle (one deal per opportunity)

```
Lead (contact/intake) ──convert──► Deal (opportunity) ──stage──► won | lost
                                     │  ├─ Quotation.dealId (1..n)
                                     │  └─ clientId ──► Client ──► Quotation → Invoice
                                     └─ leadId (origin, immutable after creation)
```

- A lead may have **at most one** deal (`Deal.leadId` unique). Deleting the lead keeps the deal (`SetNull`).
- A deal may reference a client directly, or reach one through its origin lead's `convertedToClientId`.
- Quotations link to a deal optionally; existing `leadId`/`clientId` fields stay untouched.

### 2.2 Stage model decision: fixed `String` stage keys, **no `DealStage` table**

Decision: `Deal.stage String @default("qualification")` with the closed set `qualification | proposal | negotiation | won | lost`, shared by a backend constant (`backend/src/utils/deal.ts`) and a frontend constant (`frontend/lib/deal-stages.ts`).

Justification:
1. The whole schema uses `String` lifecycle fields and has **zero Prisma enums**; a table would be the only enum-like config besides `ProjectStatus`.
2. Stage keys are contract-bound: kanban columns, metrics grouping, won/lost side effects and probability rules all key off them. A configurable table needs per-company seeding, CRUD UI, reorder, delete/reassign semantics and its own permissions — none of which D8 asks for.
3. It is additive later: because `stage` is a `String`, a future `DealStage` lookup (like `ProjectStatus`) can be introduced and backfilled by `key` without a data migration.
4. Won/lost are **stages**, not a separate `status`, because side effects (closedAt, probability) are a pure function of the target stage and reopen is simply moving back to an open stage (§4.1).

### 2.3 Prisma schema (exact)

New models (append to `backend/prisma/schema.prisma`):

```prisma
model Deal {
  id                String         @id @default(uuid())
  companyId         String
  name              String
  description       String?
  leadId            String?        @unique
  clientId          String?
  stage             String         @default("qualification") // qualification | proposal | negotiation | won | lost
  value             Decimal?       @db.Decimal(12, 2)
  currency          String         @default("INR")
  probability       Int            @default(0)
  expectedCloseDate DateTime?      @db.Date
  closedAt          DateTime?
  lostReason        String?
  source            String?
  priority          String         @default("medium") // low | medium | high
  tags              String[]       @default([])
  ownerId           String?
  createdById       String?
  createdAt         DateTime       @default(now())
  updatedAt         DateTime       @updatedAt
  company           Company        @relation(fields: [companyId], references: [id], onDelete: Cascade)
  lead              Lead?          @relation(fields: [leadId], references: [id], onDelete: SetNull)
  client            Client?        @relation(fields: [clientId], references: [id], onDelete: SetNull)
  owner             User?          @relation("DealOwner", fields: [ownerId], references: [id])
  creator           User?          @relation("DealCreator", fields: [createdById], references: [id])
  activities        DealActivity[]
  quotations        Quotation[]

  @@index([companyId])
  @@index([stage])
  @@index([clientId])
  @@index([ownerId])
  @@index([expectedCloseDate])
  @@index([companyId, stage])
}

model DealActivity {
  id          String    @id @default(uuid())
  dealId      String
  type        String
  title       String
  description String?
  outcome     String?
  scheduledAt DateTime?
  completedAt DateTime?
  dueDate     DateTime?
  assignedTo  String?
  createdBy   String
  status      String    @default("pending") // pending | completed
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
  deal        Deal      @relation(fields: [dealId], references: [id], onDelete: Cascade)

  @@index([dealId])
  @@index([type])
  @@index([scheduledAt])
  @@index([status])
  @@index([assignedTo])
  @@index([dueDate])
}
```

Delta on existing models (only these lines):

| Model | Add |
|---|---|
| `Company` (`schema.prisma:108`) | `deals Deal[]` |
| `User` (`schema.prisma:18-61`) | `ownedDeals Deal[] @relation("DealOwner")`, `createdDeals Deal[] @relation("DealCreator")` |
| `Lead` (`schema.prisma:395`) | `deal Deal?` |
| `Client` (`schema.prisma:256`) | `deals Deal[]` |
| `Quotation` (`schema.prisma:466`) | `dealId String?`, `deal Deal? @relation(fields: [dealId], references: [id], onDelete: SetNull)`, `@@index([dealId])` |

Notes:
- `Deal` has `companyId`, so the Prisma tenant extension scopes it automatically and auto-audit-logs its mutations. `DealActivity` intentionally mirrors `LeadActivity` (no `companyId`): every activity route must scope through its parent deal (§6).
- `Deal.leadId @unique` is the idempotency anchor for conversion; Postgres allows many `NULL`s in a unique index, so standalone deals are unaffected.
- Money is `Decimal(12,2)` like `Lead.value`; JSON responses serialize decimals as **strings**.

### 2.4 Migration and rollback

- Command: `cd backend && npx prisma migrate dev --name crm_deals_pipeline` → folder `backend/prisma/migrations/<timestamp>_crm_deals_pipeline/migration.sql`.
- Expected SQL (order matters): `CREATE TABLE "Deal"`, `CREATE TABLE "DealActivity"`, unique index `Deal_leadId_key`, Deal indexes, `ALTER TABLE "Quotation" ADD COLUMN "dealId" TEXT`, `Quotation_dealId_idx`, FK `Quotation_dealId_fkey ... ON DELETE SET NULL`, FKs from Deal to Company/Lead/Client/User, FK DealActivity → Deal `ON DELETE CASCADE`.
- No existing rows are rewritten; all additions are new tables or a nullable column → deploy is safe on a live DB (`prisma migrate deploy` in CI/prod).
- Rollback (manual, only if needed): drop `Quotation_dealId_fkey`, `Quotation_dealId_idx`, `Quotation.dealId`, then `DealActivity`, then `Deal`. Deal data is lost; take a backup first.

---

## 3. API contract

### 3.0 Conventions (follow existing CRM controllers)

- Auth: `Authorization: Bearer <jwt>`; routes use `authenticate` + `requireModule('crm')`. Missing `req.user.companyId` → `400 { error: 'User must belong to a company' }`, missing user → `401 { error: 'Unauthorized' }`.
- Every handler checks `PermissionService.hasBasicPermission(user, <module>, <action>)` → `403 { error: 'Access denied: No <action> rights for <module>' }`, then resolves `scopeFilter = getScopedWhereClause(user, <module>, <action>, '<entityTable>', '<createdField>', '<ownerField>')` and includes `companyId` in the `where`.
- By-id scope miss returns **`404 { error: '<Entity> not found' }`** (no existence leak). This deliberately differs from the older lead endpoints (which return 403); do not copy the old behavior into new routes.
- JSON: camelCase; dates ISO-8601 (`expectedCloseDate` = `YYYY-MM-DD`); money = decimal string `"1234.50"`; arrays/objects as in §2.
- Errors are `{ error: string }` (optionally `details`); no error-code enum exists in this codebase, so the **message strings in §3.9 are the contract**.
- Pagination: `page` ≥ 1 (default 1), `limit` 1–100 (default 10). Envelope `{ deals, pagination: { page, limit, total, totalPages } }`.
- Route order: `/kanban` and `/metrics` are declared **before** `/:id`.

### 3.1 Routes

`backend/src/routes/deal.routes.ts`, mounted as `app.use('/api/deals', dealRoutes)` in `backend/src/server.ts` (after leads):

| # | Method | Path | Permission | Entity scope table/fields |
|---|---|---|---|---|
| 1 | POST | `/api/deals` | `Deal.create` | — (create) |
| 2 | GET | `/api/deals` | `Deal.read` | `Deal` / `createdById`,`ownerId` |
| 3 | GET | `/api/deals/kanban` | `Deal.read` | `Deal` / `createdById`,`ownerId` |
| 4 | GET | `/api/deals/metrics` | `Deal.read` | `Deal` / `createdById`,`ownerId` |
| 5 | GET | `/api/deals/:id` | `Deal.read` | `Deal` / `createdById`,`ownerId` |
| 6 | PUT | `/api/deals/:id` | `Deal.update` | `Deal` / `createdById`,`ownerId` |
| 7 | PUT | `/api/deals/:id/stage` | `Deal.update` | `Deal` / `createdById`,`ownerId` |
| 8 | DELETE | `/api/deals/:id` | `Deal.delete` | `Deal` / `createdById`,`ownerId` |
| 9 | GET | `/api/deals/:id/activities` | `DealActivity.read` + parent `Deal.read` | parent `Deal` check |
| 10 | POST | `/api/deals/:id/activities` | `DealActivity.create` + parent `Deal.read` | parent `Deal` check |
| 11 | PUT | `/api/deals/:id/activities/:activityId` | `DealActivity.update` + parent `Deal.read` | parent `Deal` check |
| 12 | DELETE | `/api/deals/:id/activities/:activityId` | `DealActivity.delete` + parent `Deal.read` | parent `Deal` check |
| 13 | POST | `/api/deals/:id/activities/:activityId/complete` | `DealActivity.update` + parent `Deal.read` | parent `Deal` check |

Lead route addition (`backend/src/routes/lead.routes.ts`, parameterized section):

| # | Method | Path | Permission |
|---|---|---|---|
| 14 | POST | `/api/leads/:id/convert-to-deal` | `Lead.update` (+ lead scope) **and** `Deal.create` |

No new quotation routes; existing `POST/GET/PUT /api/quotations*` gain the optional `dealId` (§3.7).

### 3.2 Deal CRUD shapes

`Deal` JSON (list/get/create/update responses) = all scalar fields from §2.3 plus, on get, `lead: {id,name} | null`, `client: {id,name} | null`, `owner: {id,name} | null`.

**POST `/api/deals`** body (whitelist; fields outside it, including `stage`, are ignored):
```json
{ "name": "Acme ERP rollout", "description": null, "leadId": null, "clientId": null,
  "value": "150000.00", "currency": "INR", "probability": 25,
  "expectedCloseDate": "2026-12-31", "source": "inbound", "priority": "medium",
  "tags": ["enterprise"], "ownerId": null }
```
- `name` required; a new deal always starts at `stage: 'qualification'`; `ownerId` defaults to `req.userId`; `createdById` = caller.
- `leadId`, `clientId`, `ownerId` must exist **in the caller's company** → else `400` (§3.9).
- Response `201 { message: 'Deal created successfully', deal }`.

**GET `/api/deals`** query: `stage`, `ownerId`, `clientId`, `leadId`, `search` (≤100 chars; matches `name`, `client.name`, `lead.name`, case-insensitive), `from`/`to` (createdAt, inclusive dates), `sortBy` ∈ `createdAt|updatedAt|expectedCloseDate|value` (default `createdAt`), `sortOrder` ∈ `asc|desc` (default `desc`; `expectedCloseDate` always nulls last), `page`, `limit`. Response `200 { deals: Deal[], pagination }`.

**GET `/api/deals/:id`** → `200 { deal: Deal & { lead, client, owner, activities: DealActivity[] (latest 20), quotations: [{id, quotationNumber, title, status, total, currency, convertedToInvoiceId}], invoices: [{id, invoiceNumber, status, total, currency}] } }`. `invoices` are the existing invoices referenced by `quotations[].convertedToInvoiceId` (tenant-scoped; missing ids skipped).

**PUT `/api/deals/:id`** body whitelist: `name, description, value, currency, probability, expectedCloseDate, source, priority, tags, ownerId, clientId`. Semantics: partial update; explicit `null` clears nullable fields (`value`, `expectedCloseDate`, `clientId`, `ownerId`, `description`); `name` cannot be null. `stage` or `leadId` present in the body → `400` (`'stage is updated via PUT /deals/:id/stage'` / `'leadId cannot be changed'`). Response `200 { message: 'Deal updated successfully', deal }`.

**DELETE `/api/deals/:id`** → if any quotation has `dealId = id`: `409 { error: 'Deal has linked quotations. Unlink or delete them first.' }`; else delete (activities cascade) → `200 { message: 'Deal deleted successfully' }`.

### 3.3 Stage move

**PUT `/api/deals/:id/stage`** body: `{ "stage": "proposal", "lostReason": "Budget cut" }`.

- `stage` required and ∈ `§2.2` set → else `400 { error: 'Invalid stage' }`.
- Same stage as current → `200 { message: 'Deal stage unchanged', deal }`, **no** activity row.
- Otherwise, in one `$transaction`: update deal per §4.1, write `DealActivity { type: 'stage_change', title: 'Stage changed <from> → <to>' }`.
- Response `200 { message: 'Deal stage updated', deal }`.
- Concurrency: last write wins; each committed change logs its own activity. No optimistic-lock 409 in v1.

### 3.4 Lead → Deal conversion

**POST `/api/leads/:id/convert-to-deal`** body (all optional): `{ "name": "...", "value": "250000.00", "expectedCloseDate": "2027-01-15", "ownerId": "uuid" }`.

Rules:
1. Lead must be visible under `Lead.update` scope → else `404 { error: 'Lead not found or access denied' }`.
2. `ownerId` (if sent) must be a company user → else `400 { error: 'Invalid owner' }`.
3. Inside one `$transaction`: if `deal.findFirst({ where: { leadId } })` exists → return it **without changes** (`alreadyConverted: true`).
4. Else create the deal copying `value` (body or `lead.value`), `currency` (`lead.currency`), `probability` (`lead.probability`), `source` (`lead.source`), `priority` (`lead.priority`), `tags` (`lead.tags`), `name` (body or `lead.name`), `expectedCloseDate` (body or null), `ownerId` (body or `lead.assignedTo` or caller), `createdById` caller, `leadId`; if `lead.convertedToClientId` is set, also `clientId = lead.convertedToClientId`.
5. Backfill quotations: `quotation.updateMany({ where: { leadId: id, dealId: null, companyId }, data: { dealId: deal.id } })`.
6. Write `LeadActivity { type: 'conversion', title: 'Lead converted to deal', description: 'Deal ID: <id>' }` **and** `DealActivity { type: 'created', title: 'Deal created from lead' }`.
7. Unique `leadId` is the idempotency key: on Prisma `P2002` (concurrent request won), re-read the deal and return `alreadyConverted: true`; the losing transaction's activities roll back, so nothing is duplicated. No `Idempotency-Key` header needed.
8. The lead is otherwise unchanged (no stage/status flip) — lead → client conversion still owns that.

Responses: `201 { message: 'Lead converted to deal', deal, alreadyConverted: false }`; subsequent calls `200 { message: 'Lead already converted to deal', deal, alreadyConverted: true }`.

Additive lead hooks (same task): `GET /api/leads/:id` response gains `deal: { id, name, stage } | null`; `convertLeadToClientEnhanced` sets `Deal.clientId = client.id` for the lead's deal when `clientId` is null.

### 3.5 Kanban and metrics

**GET `/api/deals/kanban`** query: `ownerId`, `search` (same base filter; permission scope applied):

```json
{ "columns": {
    "qualification": { "deals": [], "count": 12, "totalValue": "150000.00", "truncated": false },
    "proposal":      { "deals": [], "count": 0,  "totalValue": "0.00",      "truncated": false },
    "negotiation":   { "deals": [], "count": 0,  "totalValue": "0.00",      "truncated": false },
    "won":           { "deals": [], "count": 0,  "totalValue": "0.00",      "truncated": false },
    "lost":          { "deals": [], "count": 0,  "totalValue": "0.00",      "truncated": false } } }
```

- All five columns always present. `count`/`totalValue` are over the **full** filtered column; `deals` is capped at **200** per column (`truncated: true` when capped), ordered `expectedCloseDate asc nulls last, updatedAt desc`.
- Card = Deal scalars + `lead: {id,name} | null`, `client: {id,name} | null`, `owner: {id,name} | null`.

**GET `/api/deals/metrics`** query: `from`, `to` (createdAt window; `from` inclusive 00:00:00Z, `to` inclusive day → `< to + 1 day`), `ownerId`.

```json
{ "period": { "from": "2026-12-01", "to": "2026-12-31", "ownerId": null },
  "open": { "count": 8, "totalValue": "800000.00", "weightedValue": "320000.00" },
  "byStage": [ { "stage": "qualification", "count": 3, "totalValue": "300000.00", "weightedValue": "75000.00" } ],
  "won": { "count": 2, "totalValue": "200000.00" },
  "lost": { "count": 1, "totalValue": "50000.00" },
  "winRate": 66.67,
  "averageWonValue": "100000.00",
  "byOwner": [ { "ownerId": "uuid", "ownerName": "Asha", "openCount": 4, "openValue": "400000.00", "wonCount": 1, "wonValue": "100000.00" } ] }
```

Formulas (implemented in a pure `computeDealMetrics(deals)` helper, Decimal math, `ROUND_HALF_UP` to 2 dp):
- `value(d) = d.value ?? 0`; `weighted(d) = value × probability / 100`.
- `open` = stages `qualification|proposal|negotiation`.
- `byStage` always contains all 5 stages (zeros included), in §2.2 order.
- `winRate = won.count / (won.count + lost.count) × 100`, `0` when the denominator is 0.
- `averageWonValue = won.totalValue / won.count` (0 when no won).
- `byOwner` grouped by `ownerId` (`null` → `ownerId: null, ownerName: 'Unassigned'`), sorted by `openValue` desc.

### 3.6 Activities

Activity JSON = `DealActivity` scalars. `type` ∈ `call|email|meeting|note|task` (default `note`); `status` ∈ `pending|completed` (default `pending`).

- **GET `/:id/activities`** → `200 { activities: DealActivity[] }` ordered `createdAt desc`, `take 200`.
- **POST `/:id/activities`** body `{ type?, title (required), description?, outcome?, scheduledAt?, dueDate?, assignedTo? }`; `assignedTo` must be a company user → `400 { error: 'Invalid assignee' }`. → `201 { message: 'Activity created successfully', activity }`.
- **PUT `/:id/activities/:activityId`** whitelist `type, title, description, outcome, scheduledAt, dueDate, assignedTo, status`; setting `status: 'completed'` sets `completedAt = now()` if null (moving back to `pending` clears it). → `200 { message: 'Activity updated successfully', activity }`.
- **DELETE** → `200 { message: 'Activity deleted successfully' }`.
- **POST `/:activityId/complete`** body `{ outcome? }` → `status: 'completed'`, `completedAt = now()` (idempotent: already completed returns the row unchanged, `completedAt` not overwritten), `outcome` updated if sent → `200 { message: 'Activity completed', activity }`.
- Every activity route first resolves the parent deal under `Deal.read` scope; `activityId` must belong to `:id`, else `404 { error: 'Activity not found' }`.

### 3.7 Quotation / invoice integration

- `POST /api/quotations` accepts optional `dealId`: must exist in the company → else `400 { error: 'Invalid deal' }`; persisted; currency fallback becomes `client → lead → deal → company`.
- `GET /api/quotations?dealId=` filters by it; `GET /api/quotations/:id` includes `deal: {id,name} | null`; `POST /:id/duplicate` copies `dealId`.
- `InvoiceService.convertQuotationToInvoice`: include `deal` in the quotation query and resolve `clientId = quotation.clientId ?? quotation.deal?.clientId ?? lead.convertedToClientId`. If still none, keep the existing `400 'Quotation has no client. Convert the linked lead to a client first.'` (message unchanged; optional deal has no client → same hint applies). The existing self-heal `quotation.clientId = resolved` stays.

### 3.8 Validation summary

| Field | Rule | Error message |
|---|---|---|
| `name` | required, trimmed, 1–200 chars | `Deal name is required` / `Deal name must be 200 characters or less` |
| `value` | optional; number/decimal string, ≥ 0, ≤ 9999999999.99; >2 dp rounded HALF_UP | `Value must be a non-negative number` |
| `currency` | 3 uppercase letters; default `INR` | `Invalid currency` |
| `probability` | integer 0–100 | `Probability must be between 0 and 100` |
| `expectedCloseDate` | ISO date/datetime or null | `Invalid expected close date` |
| `stage` | §2.2 set | `Invalid stage` |
| `priority` | `low|medium|high` | `Invalid priority` |
| `tags` | array ≤ 20 strings, each ≤ 50 chars | `Invalid tags` |
| `lostReason` | ≤ 500 chars; stored only when target stage is `lost` (else ignored) | `Lost reason must be 500 characters or less` |
| `leadId`/`clientId`/`ownerId`/`assignedTo` | uuid of a record in the caller's company | `Invalid lead` / `Invalid client` / `Invalid owner` / `Invalid assignee` |
| `page`/`limit` | integers, limit 1–100 | falls back to defaults (no error), matching lead list |

### 3.9 Error catalog

| Status | Message (exact) |
|---|---|
| 400 | `User must belong to a company`, `Deal name is required`, `Deal name must be 200 characters or less`, `Value must be a non-negative number`, `Invalid currency`, `Probability must be between 0 and 100`, `Invalid expected close date`, `Invalid stage`, `Invalid priority`, `Invalid tags`, `Lost reason must be 500 characters or less`, `Invalid lead`, `Invalid client`, `Invalid owner`, `Invalid assignee`, `Invalid deal`, `stage is updated via PUT /deals/:id/stage`, `leadId cannot be changed` |
| 401 | `Unauthorized` |
| 403 | `Access denied: No <action> rights for <module>` |
| 404 | `Deal not found`, `Lead not found or access denied`, `Activity not found` |
| 409 | `Deal has linked quotations. Unlink or delete them first.` |
| 500 | `Failed to <verb> deal` (+ `details` in dev, same as lead controllers) |

---

## 4. Business rules & edge cases

### 4.1 Stage side effects (target stage determines state; all 25 transitions allowed)

| Target stage | `closedAt` | `probability` | `lostReason` | Activity |
|---|---|---|---|---|
| `qualification`/`proposal`/`negotiation` (also reopen) | `null` | unchanged | `null` | `stage_change <from> → <to>` |
| `won` | `now()` if null | forced `100` | `null` | `stage_change <from> → won` |
| `lost` | `now()` if null | forced `0` | body value if sent, else existing | `stage_change <from> → lost` |

No transition matrix in v1 (skipping stages is allowed); add guardrails only if the sales process later demands them. Same-stage move is a no-op (§3.3).

### 4.2 Duplicate / concurrent conversion

Two clicks or two users: `Deal.leadId` unique index + `P2002` catch → both callers get the same deal; exactly one deal, one quotation backfill, one pair of activity rows.

### 4.3 Won/lost reopen

Moving `won|lost` back to an open stage clears `closedAt` and `lostReason`, does not restore the previous probability, and logs the transition. A `won` deal corrected to `lost` (or vice versa) is allowed and applies the target-stage row of §4.1.

### 4.4 Delete rules

- Delete deal with linked quotation → `409` (financial traceability); FK is `SetNull` as defense in depth.
- Delete lead → deal survives with `leadId = NULL`; `DealActivity` text preserves history; `LeadActivity` is cascade-deleted as today.
- Delete client → `clientId = NULL`; delete owner user → `ownerId` stays a dangling plain id (same convention as `Lead.assignedTo`).
- Delete activity → hard delete.

### 4.5 Money, currency, probability

- `value = NULL` is allowed and treated as `0` in metrics/totals, displayed as `—`.
- No FX conversion of deal value; each record displays in its own `currency` (`useCurrency().formatCurrency`). A quotation keeps its own currency; mismatch is not blocked.
- Probability is user-entered except the `won`/`lost` overrides; no per-stage default.

### 4.6 Lead/client interplay

- Convert-to-deal does not modify lead stage/status; the lead detail shows the linked deal afterwards.
- Converting the lead to a client later backfills `Deal.clientId` (if null) but does not change deal stage.
- A deal can be created standalone (`leadId` null) and can be re-pointed to another client via `PUT /deals/:id` (same company only).

### 4.7 Dates and timezone

- `expectedCloseDate` is a date (`@db.Date`, no timezone), accepted as `YYYY-MM-DD` or ISO datetime (time part dropped).
- `closedAt`, `createdAt`, `updatedAt` are timestamps (UTC in DB).
- Metrics `from`/`to` filter `createdAt`: `from` = 00:00:00Z of that day inclusive; `to` = 00:00:00Z of the next day exclusive.

### 4.8 List/board scale

- Board caps 200 cards per column with `truncated`; list view is the full-data path with pagination.
- If a column is truncated the UI shows a "Showing first 200" hint linking to the list filtered by that stage.

### 4.9 Permission scope edges

- `owned` scope with `ownerId = NULL` → deal not visible to `owned` users (only `added` via `createdById`, or `all`). Expected Prisma semantics; do not special-case.
- Activity routes require both `DealActivity` permission and read access to the parent deal.

---

## 5. Frontend contract (C5/C7)

C5 = shared `EmptyState`/`ErrorState` + retry pattern. C7 = responsive table → mobile card standard. Follow `.agent/rules/ui-rules.md`, existing `ent-*` classes, `PageHeader`, `Dialog`, `useToast`, `useConfirm`, `PermissionGuard`, Liquid Glass themes (no hardcoded colors; non-glass branch identical to default theme).

### 5.1 Files

| File | Type | Purpose |
|---|---|---|
| `frontend/lib/deal-stages.ts` | new | `DEAL_STAGES` (key, label, chip color classes mirroring lead kanban), `isClosedStage` |
| `frontend/lib/api/deals.ts` | new | Typed wrappers for §3 routes (pattern: `lib/api/helpdesk.ts`) |
| `frontend/hooks/usePermission.ts` | edit | Add `'Deal' \| 'DealActivity'` to `PermissionModule` |
| `frontend/components/deals/DealFormDialog.tsx` | new | Create/edit form (shared `Dialog`) |
| `frontend/components/deals/DealLostReasonDialog.tsx` | new | Optional reason before committing a move to `lost` |
| `frontend/components/deals/DealBoard.tsx` | new | Kanban board |
| `frontend/components/deals/DealListView.tsx` | new | Table + mobile cards |
| `frontend/components/deals/DealMetricsStrip.tsx` | new | 3 KPI cards from `/deals/metrics` |
| `frontend/app/(main)/deals/page.tsx` | new | Board/list toggle, filters, metrics, New Deal |
| `frontend/app/(main)/deals/[id]/page.tsx` | new | Deal detail |
| `frontend/components/Sidebar.tsx` | edit | CRM entry `Deals` (`/deals`, module `Deal`, plan `crm`) |
| `frontend/components/ui/CommandPalette.tsx` | edit | `Deals` entry, module `Deal` |
| `frontend/app/(main)/leads/[id]/page.tsx` | edit | Convert to Deal / View Deal action |
| `frontend/app/(main)/quotations/create/page.tsx` | edit | `?dealId=` preselect + payload |

### 5.2 Board (`DealBoard`)

- Five columns in §2.2 order; labels `Qualification`, `Proposal`, `Negotiation`, `Won`, `Lost`; header shows `count` and formatted `totalValue`.
- Card: name (link to `/deals/[id]`), client or lead name, value (`formatCurrency`), probability `%`, expected close date (`formatDate`), owner initials, priority dot, tag chips (max 3 + `+n`).
- Drag/drop with `@hello-pangea/dnd` (same dependency as leads kanban) → `PUT /deals/:id/stage`; drop into `lost` opens `DealLostReasonDialog` first; drop into `won` commits directly. On API error the board reloads (no optimistic state left behind) and toasts.
- Keyboard alternative: `KanbanMoveSelect` on every card (`label="Move \"<name>\" to stage"`, same endpoint).
- Drag disabled (`disabled`) when `!can('Deal','update')`.
- Layout mirrors the leads board: `flex gap-6 overflow-x-auto snap-x hide-scrollbar`, column `min-w-[300px] max-w-[300px] snap-center`; page never overflows horizontally at 320 px.

### 5.3 List (`DealListView`)

- Filters: search input (debounced 300 ms), stage select (All + 5), owner select (company users, maps to `ownerId`), client select (company clients, maps to `clientId`).
- Desktop table columns: Deal (name + client/lead), Stage badge, Value, Probability, Expected close, Owner, Updated, row actions (Open, Edit, Delete).
- Mobile (< md): card list (`MobileCardList` primitives or the `ul md:hidden` pattern from `leads/list/page.tsx:271`); same data, actions in a footer row.
- `Pagination` component wired to the §3.0 envelope.
- Sort via column header on desktop for the 4 whitelisted fields.

### 5.4 Detail (`/deals/[id]`)

- Header: back link, name, stage badge, owner, actions `Edit` (dialog), stage `KanbanMoveSelect`-style select, `New Quotation` (link to `/quotations/create?dealId=<id>`), `Delete` (confirm; 409 toast keeps the page).
- Fields grid: value, currency, probability, expected close, source, priority, tags, created, closed, lost reason (only when lost).
- Links: origin lead (`/leads/[id]`) if present, client (`/clients/[id]`) if present.
- Activities: timeline (type icon, title, status, scheduled/due dates), add/edit dialog, complete button, delete with confirm; gated per `DealActivity` permissions.
- Linked quotations table: number, title, status, total, link to `/quotations/[id]`; linked invoices: number, status, total, link to `/invoices/[id]`.
- Missing/cross-tenant id → toast + `router.push('/deals')`.

### 5.5 Lead convert + quotation preselect

- Lead detail: when `can('Lead','update') && can('Deal','create')` and `lead.deal == null` → button `Convert to Deal` (confirm dialog only; value/close date are edited later on the deal); when `lead.deal != null` → link `View Deal` instead. Success toast + reload lead.
- Quotation create: read `dealId` from `useSearchParams()`; fetch the deal; preselect `leadId`/`clientId` from the deal (lead if `deal.leadId`, else client); include `dealId` in the create payload; show a removable chip `Deal: <name>`.

### 5.6 States (C5), mobile (C7), permissions, copy

- C5 per surface: board loading = `KanbanColumnSkeleton` ×5; list loading = skeleton rows + `MobileCardSkeleton`; empty = `EmptyState` (`No deals yet` + `New Deal` when allowed + secondary `Convert a lead` link); error = `ErrorState` with Retry (never console-only); denied = `<AccessDenied />` when `!can('Deal','read')` before rendering data.
- C7: no horizontal page overflow at 320 px; board scrolls inside its own container; detail stacks to one column; dialogs full-height scroll on small screens.
- Gating: page read; create button `can('Deal','create')`; edit/stage `can('Deal','update')`; delete `can('Deal','delete')`; activity controls per `can('DealActivity', action)`; every gated control also hidden server-side by RBAC (never security by UI only).
- Copy: plain, no emoji, no exclamation; `Deal`, `Stage`, `Won`, `Lost`, `Expected close`; error toast uses the server `error` message when present.

---

## 6. Security

1. **Tenant isolation**: every Deal query carries `companyId` (tenant extension) *and* the permission scope clause; by-id routes count/find within scope before any read or mutation. Cross-tenant ids → 404.
2. **Relation validation**: `leadId`, `clientId`, `ownerId`, `assignedTo`, `dealId` from request bodies are validated with `findFirst({ where: { id, companyId } })`; raw FK assignment from body is forbidden. This prevents cross-company relations (e.g. attaching another tenant's client).
3. **Parent-scoped activities**: `DealActivity` has no `companyId`; each activity route resolves the parent deal under `Deal.read` scope first, and requires `activity.dealId === :id`.
4. **RBAC per action**: `Deal.{create,read,update,delete}` and `DealActivity.{create,read,update,delete}`; conversion additionally requires `Deal.create`; plan gate `requireModule('crm')`.
5. **Mass assignment**: explicit whitelists on create/update/activity payloads; `stage` and `leadId` cannot be changed via generic update.
6. **No leakage in errors**: scope misses are 404; 403 only for permission-level denials.
7. **Audit**: Deal mutations are auto audit-logged by the Prisma extension; DealActivity writes happen inside the same company context and are covered by the deal-level activity trail.
8. **Operational**: after deploy an admin must run Roles → Sync Permissions (`POST /roles/sync-permissions`) so `Deal`/`DealActivity` rows exist for every role.

---

## 7. Atomic tasks

Every task: implement → run verification → `@qa-reviewer` Stage 1 (spec compliance) + Stage 2 (typecheck/tests/build). No task is done without PASS. Legacy A/R: not applicable here.

### 7.1 Parallel groups (after the contract in this document is frozen)

Short IDs in the tables (`B1`, `F2`, …) mean `D8-B1`, `D8-F2`, ….

```
G1: B1
G2 (∥): B2, B7
G3 (∥): B3, B5
G4: B4
G5: B6
G6: F1
G7: F2
G8 (∥): F3, F5, F6
G9: F4
```

### 7.2 Backend tasks

| ID | Goal (one sentence) | Files in scope | Depends on | Acceptance criteria (testable) | Verify |
|---|---|---|---|---|---|
| **D8-B1** | Add the Deal/DealActivity schema and the additive Quotation link, then generate the migration. | `backend/prisma/schema.prisma`, `backend/prisma/migrations/<ts>_crm_deals_pipeline/migration.sql` | — | Exactly §2.3 models/back-relations; `prisma validate` passes; migration applies to a copy of the real schema with no row rewrites; `Quotation.dealId` nullable + indexed; unique `Deal_leadId_key` present; rollback SQL recorded in the migration PR note. | `cd backend && npx prisma validate && npx prisma migrate dev --name crm_deals_pipeline && npx prisma generate` |
| **D8-B2** | Implement Deal CRUD (create/list/get/update/delete with scope, validation, whitelists) and register the module/routes. | `backend/src/utils/deal.ts` (new), `backend/src/controllers/deal.controller.ts` (new), `backend/src/routes/deal.routes.ts` (new), `backend/src/server.ts`, `backend/src/controllers/role.controller.ts`, `backend/tests/unit/crm/deal-validation.test.ts` (new), `backend/tests/integration/crm/deal-crud.test.ts` (new) | B1 | §3.1 rows 1,2,5,6,8; §3.2; §3.8; §3.9; `'Deal'`+`'DealActivity'` in `SYSTEM_MODULES`; list scoped/paginated; cross-tenant id → 404; delete blocked 409; PUT rejects `stage`/`leadId`; unit + integration tests green. | `cd backend && npx tsc --noEmit && npx jest tests/unit/crm --silent && npm run test:integration -- tests/integration/crm/deal-crud.test.ts` |
| **D8-B3** | Implement the stage-move endpoint with won/lost/reopen side effects and activity logging. | `backend/src/controllers/deal.controller.ts`, `backend/src/utils/deal.ts`, `backend/tests/integration/crm/deal-stage.test.ts` (new) | B2 | §3.3; §4.1 table all rows; no-op produces no activity; activity written in the same transaction; invalid stage 400; out-of-scope 404; tests cover move, won, lost, reopen, won→lost, no-op, invalid. | `cd backend && npx tsc --noEmit && npm run test:integration -- tests/integration/crm/deal-stage.test.ts` |
| **D8-B4** | Implement DealActivity CRUD + complete with parent-deal scoping. | `backend/src/controllers/deal.controller.ts`, `backend/src/routes/deal.routes.ts`, `backend/tests/integration/crm/deal-activities.test.ts` (new) | B3 | §3.1 rows 9–13; §3.6; parent scope enforced; activity of another deal → 404; complete idempotent (completedAt not overwritten); assignee company validation; delete hard-deletes. | `cd backend && npx tsc --noEmit && npm run test:integration -- tests/integration/crm/deal-activities.test.ts` |
| **D8-B5** | Implement idempotent lead→deal conversion plus the two additive lead hooks. | `backend/src/controllers/lead.controller.ts`, `backend/src/routes/lead.routes.ts`, `backend/tests/integration/crm/deal-conversion.test.ts` (new) | B2 | §3.4 all rules; 201 then 200; `Promise.all` of two requests yields the same deal id and one activity pair; quotations backfilled once; `GET /leads/:id` includes `deal`; client conversion backfills `deal.clientId`; lead stage/status unchanged by conversion. | `cd backend && npx tsc --noEmit && npm run test:integration -- tests/integration/crm/deal-conversion.test.ts` |
| **D8-B6** | Implement the kanban board and metrics endpoints with the pure metrics helper. | `backend/src/controllers/deal.controller.ts`, `backend/src/routes/deal.routes.ts`, `backend/src/utils/deal.ts`, `backend/tests/unit/crm/deal-metrics.test.ts` (new), `backend/tests/integration/crm/deal-board-metrics.test.ts` (new) | B4 | §3.1 rows 3–4 before `/:id`; §3.5 shapes; 200 cap + truncated; all 5 stages always present; win rate zero-denominator 0; HALF_UP 2 dp; owner/date filters; scope applied; unit + integration green. | `cd backend && npx tsc --noEmit && npx jest tests/unit/crm --silent && npm run test:integration -- tests/integration/crm/deal-board-metrics.test.ts` |
| **D8-B7** | Link Quotations to Deals and let invoice conversion resolve the client from the deal. | `backend/src/controllers/quotation.controller.ts`, `backend/src/services/invoice.service.ts`, `backend/tests/integration/crm/deal-quotation-link.test.ts` (new) | B1 | §3.7; create with `dealId` persists; other-company deal → 400 `Invalid deal`; list filter + detail include + duplicate copy; invoice conversion uses `deal.clientId` before lead self-heal; no deal client → existing 400 message; existing quotation tests still pass. | `cd backend && npx tsc --noEmit && npm run test:integration -- tests/integration/crm/deal-quotation-link.test.ts` |

### 7.3 Frontend tasks

| ID | Goal (one sentence) | Files in scope | Depends on | Acceptance criteria (testable) | Verify |
|---|---|---|---|---|---|
| **D8-F1** | Add the deals API client, stage constants and permission union entries. | `frontend/lib/api/deals.ts` (new), `frontend/lib/deal-stages.ts` (new), `frontend/hooks/usePermission.ts` | B2 | Typed wrappers for every §3 route with request/response types; 5 stage constants match §2.2 exactly; `'Deal'`/`'DealActivity'` in `PermissionModule`; no `any` in exported signatures (existing `any` style inside wrappers allowed); lint/build pass. | `cd frontend && npm run lint && npm run build` |
| **D8-F2** | Build the create/edit deal dialog and the lost-reason dialog. | `frontend/components/deals/DealFormDialog.tsx` (new), `frontend/components/deals/DealLostReasonDialog.tsx` (new) | F1 | Create mode (no stage field) + edit mode (no stage/lead fields); §3.8 validation mirrored inline; owner/client/lead selects load company data; saving state disables submit; server `error` shown as toast/inline; dialogs keyboard-accessible (focus trap, Esc close via shared `Dialog`). | `cd frontend && npm run lint && npm run build` |
| **D8-F3** | Build the `/deals` board page with drag/drop, keyboard moves, nav entries and C5/C7 states. | `frontend/app/(main)/deals/page.tsx` (new), `frontend/components/deals/DealBoard.tsx` (new), `frontend/components/Sidebar.tsx`, `frontend/components/ui/CommandPalette.tsx` | F2 | §5.2 + §5.6; 5 columns with counts/values; DnD calls `PUT stage`; lost drop asks reason; `KanbanMoveSelect` works; drag disabled without update permission; denied page for no read; loading/empty/error states; Sidebar + CommandPalette CRM entries; 320 px no page overflow. | `cd frontend && npm run lint && npm run build` |
| **D8-F4** | Add the list view, filters, pagination and metrics strip to the deals page. | `frontend/app/(main)/deals/page.tsx`, `frontend/components/deals/DealListView.tsx` (new), `frontend/components/deals/DealMetricsStrip.tsx` (new) | F3 | §5.3 + §5.6 + metrics cards (open value, weighted value, win rate) from `/deals/metrics`; debounced search; Pagination envelope; mobile cards; truncated-column hint links to list filtered by stage; view toggle keeps filters. | `cd frontend && npm run lint && npm run build` |
| **D8-F5** | Build the deal detail page with fields, stage control, activities and linked quotations/invoices. | `frontend/app/(main)/deals/[id]/page.tsx` (new) | F2 | §5.4 complete; permissions per action; activity CRUD + complete; quotation/invoice links; delete confirm and 409 handling; edit dialog reuses `DealFormDialog`; 404 redirect; C5 states; C7 stacking. | `cd frontend && npm run lint && npm run build` |
| **D8-F6** | Wire lead → deal conversion on the lead detail and the `dealId` preselect on quotation create. | `frontend/app/(main)/leads/[id]/page.tsx`, `frontend/app/(main)/quotations/create/page.tsx` | F1, B5, B7 | §5.5 both parts; convert hidden unless permitted and no existing deal; `View Deal` shown after conversion; quotation payload includes `dealId`; preselect correct target; removable deal chip; no regression of existing lead convert button. | `cd frontend && npm run lint && npm run build` |

### 7.4 Post-implementation documentation (orchestrator stage 5, after QA PASS)

- Update `okf/modules/crm-sales.md` (Deal model/routes/pages), `okf/routing-map.md` (`/deals`), `okf/backend-map.md`, `okf/frontend-map.md`; add a `PROGRESS.md` entry and `CHANGELOG.md` line. Not a dev sub-task.

---

## 8. Definition of done / acceptance checklist

- [ ] `Deal`, `DealActivity` and `Quotation.dealId` exist exactly as §2.3; migration applied forward and rollback documented.
- [ ] All 14 endpoints in §3.1 implemented with §3.9 messages; no invented route/field beyond this spec.
- [ ] `Deal`/`DealActivity` in `SYSTEM_MODULES`; `usePermission` union updated; sync-permissions step documented.
- [ ] Cross-tenant ids rejected on every route; activities parent-scoped; relation ids company-validated.
- [ ] Conversion is idempotent under concurrency; quotations backfilled once; lead untouched otherwise.
- [ ] Won/lost/reopen rules match §4.1; reopen clears closedAt/lostReason.
- [ ] Delete with linked quotation → 409; lead/client deletion keeps the deal.
- [ ] Board, list, detail and dialogs meet C5/C7; no horizontal overflow at 320 px; every gated control honors permissions.
- [ ] Backend unit + integration tests green; `npx tsc --noEmit` clean; `frontend npm run lint && npm run build` clean.
- [ ] Every task in §7 passed `@qa-reviewer` Stage 1 + Stage 2.
