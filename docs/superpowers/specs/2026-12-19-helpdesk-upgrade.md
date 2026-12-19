# Helpdesk Upgrade (D6) — Implementation Spec

Date: 2026-12-19
Owner: architect (spec only; no application code in this change)
Status: Contract frozen. Devs must not invent routes, fields, error codes or permission modules beyond this document.
Related: `docs/audit/2026-12-18-improvement-task-list.md` (D6), `okf/modules/helpdesk.md`, `okf/test-cases.md` (TC-HLP-01/02/03), `docs/context/KNOWN_ISSUES.md`, `.agent/rules/ui-rules.md` (C5/C7 standards), `DESIGN.md`

---

## 0. Verified current state (read from code, not assumed)

| What | Reality | Evidence |
|---|---|---|
| Models | `Ticket` (`companyId, subject, description, category, priority, status, createdAt, updatedAt, resolvedAt, assignedToId, clientContactId, createdById`), `TicketComment` (**unused in code**), `TicketMessage` (`ticketId, senderId?, content, isInternal, createdAt`). No attachments, SLA, KB, or client relation. `clientContactId` is a dangling column: no `ClientContact` model exists and the field is never read/written. | `backend/prisma/schema.prisma:2355-2404`; grep `clientContactId` in `backend/src` → none |
| Routes | `POST /`, `GET /`, `GET /:id`, `PUT /:id`, `POST /:id/reply` mounted at `/api/tickets`; `authenticate` only. No plan/module gating, no rate limit beyond the global limiter. | `backend/src/routes/ticket.routes.ts:1-19`, `backend/src/server.ts:207`, `:75` (`tenantApiLimiter` on `/api/`) |
| RBAC | Checks use module `'Ticket'` via `PermissionService`, but `'Ticket'` is **not** in `SYSTEM_MODULES` → only roles named Admin/Administrator/Super Admin pass (name bypass); the Role UI cannot grant it. Sidebar gates Helpdesk by module `'Ticket'`; the FE union has no `'Ticket'`. | `backend/src/controllers/ticket.controller.ts:23,45,97,111,147,187`; `backend/src/services/permission.service.ts:24-28`; `backend/src/controllers/role.controller.ts:7-20`; `backend/src/prisma/seed.ts:5-18`; `frontend/components/Sidebar.tsx:178`; `frontend/hooks/usePermission.ts:8-57` |
| Detail access | `getTicketById` filters by `companyId` only, no scope re-check (the code comments admit it); all messages incl. internal are returned. | `ticket.controller.ts:151-172` |
| Reply | `addReply` has **no permission check at all** (company check only); anyone in the company can reply to any ticket, set `isInternal: true`, send empty content. | `ticket.controller.ts:236-311` |
| Update | Mass assignment already fixed with `TICKET_UPDATABLE_FIELDS` whitelist + assignee company validation. `resolvedAt` is never set. Status/priority are not validated. | `ticket.controller.ts:179-233`; stale `KNOWN_ISSUES.md` entry "mass-assignment" |
| Reply email bug | `notifyTicketReply` reads `reply.message`, but `TicketMessage` has `content` → runtime error, swallowed by the controller's try/catch. | `backend/src/services/email.service.ts:2012`; `ticket.controller.ts:303-305` |
| Notifications | In-app via `notifyUserEvent(agent.id, 'ticket_created'/'ticket_reply', …)` with preference keys in the catalog; email via `notifyNewTicket` / `notifyTicketReply`. Support audience = users whose role has `Ticket.updateLevel all/added`. | `backend/src/services/notification-preference.service.ts:26-27,55-68`; `email.service.ts:1974-2027`; `ticket.controller.ts:13-31` |
| Storage | Tenant-aware abstraction: `uploadFile`, `getFileStream`, `getFileBuffer`, `getFileUrl`, `getSignedFileUrl` (S3 presign or Microsoft share link), cross-tenant key guard. Keys are prefixed with `companyId/`. | `backend/src/services/storage.service.ts:231-236,268-298,397-435,471-502` |
| Upload middleware | multer memory storage; image filters 2MB; document filter (pdf/doc/docx/images) 10MB; leave attachment 5MB; `documentUpload` in `middleware/upload.ts`. | `backend/src/utils/upload.ts:1-88`; `backend/src/middleware/upload.ts` |
| Portal | `authenticateClient` resolves `PortalActor { actorType: 'client' | 'client_member', clientId, memberId?, companyId }`, runs company context; `requireMainClient` gates billing. Portal notifications support client/member recipients. Portal nav has no tickets/KB. | `backend/src/middleware/client.auth.ts:46-168`; `backend/src/routes/portal.routes.ts`; `backend/prisma/schema.prisma:921-947`; `frontend/app/portal/layout.tsx:73-86` |
| Company settings | `Company.timezone` exists (default `Asia/Kolkata`), plus `enabledModules`, `storageConfig`, `invoiceSettings` JSON columns. No generic settings table. | `backend/prisma/schema.prisma:123,137,161,165` |
| Scheduler | `SchedulerService.scheduleJob(expression, jobKey, label, fn, opts)` with `CronLockService` cross-replica lock and `CronJobRun` tracking; `node-cron` installed. | `backend/src/services/scheduler.service.ts:12-120` |
| Audit | Mutations are audit-logged automatically by the Prisma extension when company context is present (staff and portal both set it). | `backend/src/prisma/client.ts:165-199`; `client.auth.ts:147-150` |
| Frontend | Only two pages: list (no pagination, no export, no permission gate) and detail (thread + status toggle). Shared primitives available: `Pagination`, `EmptyState`, `ErrorState`, `MobileCardList`, `AccessDenied` (`components/AccessDenied.tsx`), `ExportButton` (`components/import-export/ExportButton.tsx`), `formatDate/formatDateTime` (`lib/format`). | `frontend/app/(main)/helpdesk/page.tsx`; `frontend/app/(main)/helpdesk/[id]/page.tsx`; `frontend/components/ui/{Pagination,EmptyState,ErrorState,MobileCardList}.tsx` |
| Known issues | TC-HLP-02 (internal flag has no filter) **open**; TC-HLP-03 **resolved** (dead `lib/api/tickets.ts` removed); TC-DOC-05 (documents hub hits `POST /documents` instead of `/documents/upload`) is a Documents-module issue, **out of D6 scope**. | `okf/test-cases.md:152-154`; `TASK_TRACKER.md:38,55` |

---

## 1. Goal & non-goals

### Goal (v1)

Close the Freshdesk-class gaps that matter for an ERP helpdesk, on the existing ticket core:

1. **Attachments** on tickets and replies (staff + portal), private, tenant-scoped, served through authorized endpoints.
2. **SLA** per priority: configurable first-response / resolution minutes, due timestamps, breach detection + notifications.
3. **Portal tickets**: client admin and client team members create, list, view and reply from the client portal; staff see the client on the ticket.
4. **Knowledge base**: staff CRUD of categories/articles, portal read, public help-center read.
5. **Correctness quick wins**: internal-note visibility rule, reply authorization, detail scope check, `resolvedAt` lifecycle, reply-email bug, pagination/search/CSV export, and registering `Ticket`/`KnowledgeBase` in the permission catalog.

### Non-goals (explicitly out of this change)

- No email-to-ticket ingestion, no inbound mailbox parsing.
- No canned responses/macros, no CSAT surveys, no agent collision detection, no ticket merge/split, no escalation chains, no chat widget.
- No SLA business hours / holiday calendars / pause-on-customer-wait. SLA clock is calendar time (24×7) in v1.
- No virus scanning service. v1 mitigates with size/mime/extension allowlists, private storage, auth-gated download and `Content-Disposition: attachment` + `nosniff` (see §8).
- No rich text in KB articles (plain text, `whitespace-pre-wrap`); no KB images/file attachments; no KB full-text/vector search (substring `q` filter only).
- No attachments in outbound ticket emails.
- No plan/module gating for helpdesk or KB routes (there is none today; adding it would risk locking out existing tenants). Sidebar visibility stays permission-driven.
- No changes to `TicketComment` (unused) and no cleanup of the dangling `clientContactId` column.
- No public ticket submission (KB public read only; tickets stay behind staff or portal auth).
- No mobile app or realtime socket for tickets (existing polling/refresh behavior stays).

---

## 2. Feature set & priority

| # | Feature | Priority | v1 | Later |
|---|---|---|---|---|
| a | Attachments on tickets/replies | P0 | Staff + portal upload/download/delete, caps, allowlist | Email attachments, virus scan, previews |
| b | SLA | P1 | Per-priority policy, due timestamps, breach cron + notifications, badges | Business hours, pause states, escalation |
| c | Knowledge base | P2 | Staff CRUD, portal read, public help center | Rich text, search, images |
| d | Portal tickets | P1 | Client org creates/lists/views/replies, attachments | Public submission, per-member visibility |
| e | Internal filter + quick wins | P0 | Internal visibility rule, reply authz, scope check, `resolvedAt`, email bug, pagination/search/export, permission catalog | TicketComment cleanup, realtime |

---

## 3. Contract decisions (frozen)

1. **Client visibility of tickets**: all portal identities of one client org (main client + team members) see and reply to all tickets of that `clientId`. This mirrors a shared client inbox. Per-member ticket privacy is not in v1.
2. **Internal notes**: visible only to staff who (a) hold `Ticket.update` and (b) either have `all` update scope or are the assignee. Ticket creators without update permission and all portal users never see them.
3. **Attachments are always private**: never expose a direct storage URL. Download goes through an authenticated endpoint after the same access check as the ticket.
4. **SLA clock** starts at `Ticket.createdAt`, calendar time, absolute UTC instants. `Company.timezone` is display-only. No rounding (exact minutes).
5. **SLA policy change** applies to new tickets and to existing unresolved tickets only when their priority changes; it never retroactively rewrites existing tickets in bulk.
6. **Portal-created tickets** have `createdById = null`, `source = 'portal'`, `clientId`/`clientMemberId` set. Staff can assign/update them exactly like staff tickets.
7. **KB article slugs** are generated once at create (`slugify(title)` + `-2`, `-3`… on collision, max 80 chars) and kept stable on rename. Same rule for category slugs.
8. **Statuses** are `open | in-progress | resolved | closed`; `in_progress` is accepted on write and normalized to `in-progress`. Priorities are `low | medium | high | urgent`.
9. **No enums**: new columns follow the existing String-with-documented-values style; validation is at the API layer.
10. **KB content** is plain text (max 50 000 chars), rendered as text. HTML is never rendered as HTML.

---

## 4. Database changes

All migrations live in `backend/prisma/migrations/`. They are additive except `Ticket.createdById` (required → optional, a loosening). Run them in order; each has its own rollback note.

### 4.1 `Ticket` additions / changes

```
model Ticket {
  // existing fields unchanged ...
  createdById            String?              // CHANGED: was String (required)
  clientId               String?              // NEW
  clientMemberId         String?              // NEW -> ClientTeamMember
  source                 String  @default("staff")   // NEW: staff | portal
  firstResponseDueAt     DateTime?            // NEW
  resolutionDueAt        DateTime?            // NEW
  firstRespondedAt       DateTime?            // NEW
  firstResponseBreachedAt DateTime?           // NEW
  resolutionBreachedAt   DateTime?            // NEW

  creator      User?              @relation("TicketCreator", fields: [createdById], references: [id]) // CHANGED optional
  client       Client?            @relation(fields: [clientId], references: [id], onDelete: SetNull) // NEW
  clientMember ClientTeamMember?  @relation(fields: [clientMemberId], references: [id], onDelete: SetNull) // NEW
  attachments  TicketAttachment[] // NEW

  // keep existing indexes; ADD:
  @@index([clientId])
  @@index([companyId, status])
  @@index([resolutionDueAt])
  @@index([firstResponseDueAt])
}
```

Back-relations to add: `Client.tickets Ticket[]`, `ClientTeamMember.tickets Ticket[]`.

### 4.2 `TicketMessage` additions

```
model TicketMessage {
  // existing ...
  senderType     String  @default("user") // NEW: user | client | client_member | system
  clientId       String?                 // NEW
  clientMemberId String?                 // NEW
  client         Client?           @relation(fields: [clientId], references: [id], onDelete: SetNull) // NEW
  clientMember   ClientTeamMember? @relation(fields: [clientMemberId], references: [id], onDelete: SetNull) // NEW
  attachments    TicketAttachment[]      // NEW
}
```

Back-relations: `Client.ticketMessages TicketMessage[]`, `ClientTeamMember.ticketMessages TicketMessage[]`. Keep `senderId`/`sender` for staff.

### 4.3 New model `TicketAttachment`

```
model TicketAttachment {
  id             String   @id @default(uuid())
  companyId      String
  ticketId       String
  messageId      String?
  fileName       String            // original name, display only
  filePath       String            // storage key, e.g. "<companyId>/tickets/<ticketId>/<uuid>-<safeName>"
  fileSize       Int
  mimeType       String
  uploadedById   String?           // staff uploader
  createdAt      DateTime @default(now())

  ticket    Ticket         @relation(fields: [ticketId], references: [id], onDelete: Cascade)
  message   TicketMessage? @relation(fields: [messageId], references: [id], onDelete: Cascade)
  uploader  User?          @relation("TicketAttachmentUploader", fields: [uploadedById], references: [id], onDelete: SetNull)

  @@index([ticketId])
  @@index([messageId])
  @@index([companyId])
}
```

Back-relation: `User.ticketAttachments TicketAttachment[] @relation("TicketAttachmentUploader")`.

### 4.4 New model `HelpdeskSlaPolicy`

```
model HelpdeskSlaPolicy {
  id                   String   @id @default(uuid())
  companyId            String
  priority             String   // low | medium | high | urgent
  firstResponseMinutes Int
  resolutionMinutes    Int
  isActive             Boolean  @default(true)
  createdAt            DateTime @default(now())
  updatedAt            DateTime @updatedAt

  @@unique([companyId, priority])
  @@index([companyId])
}
```

Default matrix (seeded lazily per company on first `GET /api/tickets/sla-policies` via upsert, inside one transaction):

| Priority | First response | Resolution |
|---|---|---|
| urgent | 60 min | 480 min (8h) |
| high | 240 min | 1440 min (24h) |
| medium | 480 min | 2880 min (48h) |
| low | 1440 min | 4320 min (72h) |

### 4.5 New models `KbCategory` / `KbArticle`

```
model KbCategory {
  id          String   @id @default(uuid())
  companyId   String
  name        String
  slug        String
  description String?
  sortOrder   Int      @default(0)
  isActive    Boolean  @default(true)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  articles    KbArticle[]

  @@unique([companyId, slug])
  @@index([companyId])
}

model KbArticle {
  id               String   @id @default(uuid())
  companyId        String
  categoryId       String?
  title            String
  slug             String
  excerpt          String?
  content          String   // plain text
  status           String   @default("draft") // draft | published
  isPublicForPortal Boolean @default(true)
  authorId         String?
  views            Int      @default(0)
  publishedAt      DateTime?
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt

  category KbCategory? @relation(fields: [categoryId], references: [id], onDelete: SetNull)

  @@unique([companyId, slug])
  @@index([companyId, status])
  @@index([categoryId])
}
```

### 4.6 Migration list (in order)

| Migration name | Contents | Rollback |
|---|---|---|
| `20261219090000_helpdesk_attachments` | §4.3 + back-relation | Drop `TicketAttachment` table (data loss expected; storage objects must be deleted separately by prefix `tickets/`). |
| `20261219091000_helpdesk_sla` | §4.1 SLA columns/indexes + §4.4 | Drop `HelpdeskSlaPolicy`, drop the 5 SLA columns + 2 indexes. |
| `20261219092000_helpdesk_portal_tickets` | §4.1 client/source columns + `createdById` nullable + §4.2 | Only after confirming zero portal tickets/sender rows: delete rows with `source='portal'` / `senderType<>'user'`, drop columns/relations, then `ALTER COLUMN createdById SET NOT NULL`. |
| `20261219093000_helpdesk_knowledge_base` | §4.5 | Drop `KbArticle`, `KbCategory`. |

Rules for all: `npx prisma validate` before generating; no data backfill except `source` default `staff` and `senderType` default `user` (Prisma defaults cover existing rows); all `companyId` columns stay plain strings (tenant isolation is applied by the Prisma extension, same as every other model).

---

## 5. API contracts

### 5.0 Conventions

- Base: `/api`. Staff auth = existing `authenticate`; portal auth = `authenticateClient`.
- Error body is always `{ "error": "<message>" }` (existing convention). Status codes used: 400, 401, 403, 404, 409, 413, 429, 500.
- Dates are ISO-8601 UTC strings. IDs are UUID strings.
- Pagination: `page` (default 1, ≥1), `pageSize` (default 20, max 100); list envelope `{ data, total, page, pageSize }`.
- Tenant `companyId` always comes from auth context, never from the body/query.
- Every new route performs a server-side permission/ownership check; the UI gate is never the security boundary.

### 5.1 Existing staff routes (hardened)

| Route | Permission | Behavior |
|---|---|---|
| `POST /api/tickets` | `Ticket.create` | Validate `subject` 3–200, `description` 1–20 000, `category` ≤50, `priority` ∈ set (default `medium`). Compute SLA deadlines. Response 201 = ticket detail summary. |
| `GET /api/tickets` | `Ticket.read` (scope) | Filters: `status` (incl. `all`, accepts `in_progress`), `priority`, `assignedToId`, `mine=true`, `q` (≤100, substring on subject, case-insensitive), `slaState` (`breached|on_track|met|none`), `page`, `pageSize`, `sort` (`createdAt|updatedAt|priority`, default `createdAt:desc`). Returns the §5.0 envelope. |
| `GET /api/tickets/export` | `Ticket.read` (scope) | Same filters; CSV via `utils/report.ts` helpers (`escapeCsvFormula`, `withCsvBom`, `buildContentDisposition`), row cap `REPORT_EXPORT_ROW_CAP` (5000) + `X-Export-Truncated: true` header when capped. Columns: id, subject, category, priority, status, source, assignee, creator, client, createdAt, resolvedAt, firstResponseDueAt, resolutionDueAt, slaState. |
| `GET /api/tickets/:id` | `Ticket.read` (scope) | 404 if outside company/scope (same where clause as list). Messages filtered per §3.2. Includes ticket-level attachments (`messageId: null`), client block, SLA block. |
| `PUT /api/tickets/:id` | `Ticket.update` (scope) | Whitelist unchanged. Validate `status`/`priority` (400 `Invalid status` / `Invalid priority`). `resolved`/`closed` → set `resolvedAt = now` if null; `open`/`in-progress` → clear `resolvedAt`. Priority change recomputes deadlines (§6.3). Assignee change notifies the new assignee (`ticket_assigned`). |
| `POST /api/tickets/:id/reply` | `Ticket.read` (scope) | `content` 1–20 000 required (400 `Message content is required`). `isInternal=true` additionally requires `Ticket.update` (403 `Access denied: cannot post internal notes`). Internal notes do not stamp first response and do not notify the client. Public staff reply stamps `firstRespondedAt` once (§6.3) and runs the notification matrix (§7). |
| `GET /api/tickets/sla-policies` | `Ticket.read` | Ensures defaults, returns 4 rows. |
| `PUT /api/tickets/sla-policies/:priority` | `Ticket.update` | Body `{ firstResponseMinutes, resolutionMinutes, isActive? }`; ints 1–525 600 (400 `Invalid SLA minutes`); unknown priority → 404 `SLA policy not found`. |

Route ordering: declare `/export` and `/sla-policies*` **before** `/:id`.

Scope rule for detail/update/reply (matches list): `getScopedWhereClause(user, 'Ticket', action, 'Ticket', 'createdById', 'assignedToId')` AND `companyId`. Admin keeps `all`.

### 5.2 Attachments (staff)

| Route | Permission | Contract |
|---|---|---|
| `POST /api/tickets/:id/attachments` | `Ticket.read` (scope) | `multipart/form-data`, field `files` (≤5), optional `messageId` (must belong to this ticket → else 400 `Message does not belong to this ticket`). Per file: ≤10 MB, non-empty, extension allowlist. Response 201 `{ attachments: [{ id, fileName, fileSize, mimeType, messageId, createdAt, downloadUrl }] }`. |
| `GET /api/tickets/:id/attachments/:attachmentId` | `Ticket.read` (scope) | Streams the file. 404 unknown id or wrong ticket. Internal-message attachments require internal visibility (§3.2). Headers: stored `Content-Type` only if allowlisted else `application/octet-stream`; `Content-Disposition: attachment` via `buildContentDisposition`; `X-Content-Type-Options: nosniff`; `Cache-Control: private, no-store`. |
| `DELETE /api/tickets/:id/attachments/:attachmentId` | uploader or `Ticket.update` | Deletes DB row + storage object (`StorageService.deleteFile`). 204. |

Allowlist (extension → accepted): `pdf, png, jpg, jpeg, webp, gif, txt, csv, md, log, json, doc, docx, xls, xlsx`. Hard-deny regardless of extension: `text/html`, `image/svg+xml`, `application/javascript`, `application/x-msdownload`, `application/x-sh`, `application/x-executable`. Caps: 10 MB/file, 5 files/request, 20 files/ticket total (400 `Attachment limit reached for this ticket`). Storage key: `tickets/<ticketId>/<uuid>-<safeName>` passed to `StorageService.uploadFile` (which prefixes `companyId/`). On partial failure delete already-uploaded keys and return 500 `Failed to upload attachment`.

### 5.3 Portal tickets

All: `authenticateClient`; scope = `{ companyId: actor.companyId, clientId: actor.clientId }` on every query. Portal responses never include `isInternal` messages, internal attachments, assignee internals beyond name, or SLA policy minutes beyond the due dates.

| Route | Request | Response / rules |
|---|---|---|
| `GET /api/portal/tickets` | `status?`, `page`, `pageSize` | Envelope; item `{ id, subject, priority, status, source, createdAt, updatedAt, messageCount (public only), lastMessageAt, resolutionDueAt, slaState }`. |
| `POST /api/portal/tickets` | `{ subject (3–200), description (1–20000), priority?, category? }` | 201 detail. Server sets `companyId/clientId/clientMemberId/source='portal'/createdById=null`, SLA deadlines, notifies support users, returns creator display `{ name: client or member name }`. |
| `GET /api/portal/tickets/:id` | — | 404 if not in scope. Messages where `isInternal=false`, attachments of those messages + ticket-level. Includes `clientCreator: { name, email }`. |
| `POST /api/portal/tickets/:id/reply` | `{ content (1–20000) }` | `isInternal` in body → 400 `Internal notes are not allowed`. Creates `TicketMessage` with `senderType='client'|'client_member'`, `clientId`, `clientMemberId` (member token), `senderId=null`. Notifies assignee and staff creator (§7). |
| `POST /api/portal/tickets/:id/attachments` | multipart `files` | Same caps/allowlist as §5.2. `uploadedById=null`. |
| `GET /api/portal/tickets/:id/attachments/:attachmentId` | — | Same headers as §5.2 after portal scope + internal check. |

### 5.4 Knowledge base

Public (no auth, declared before any auth middleware in `kb.routes.ts`; rate-limited by a new `publicHelpCenterLimiter`):

| Route | Response |
|---|---|
| `GET /api/kb/public/:companyId/categories` | `[{ id, name, slug, description, sortOrder }]` active categories of an active company. 404 `Help center not found` if company missing/inactive. |
| `GET /api/kb/public/:companyId/articles?category=&q=&page=&pageSize=` | Envelope of `{ id, title, slug, excerpt, categoryId, views, publishedAt }` where `status='published' AND isPublicForPortal=true`; `q` substring on title/excerpt. |
| `GET /api/kb/public/:companyId/articles/:slug` | `{ id, title, slug, excerpt, content, category, views, publishedAt }`; increments `views` best-effort. 404 `Article not found`. |

Staff (module `KnowledgeBase`):

| Route | Permission | Notes |
|---|---|---|
| `GET /api/kb/categories` | read | Company-scoped, includes `articleCount`. |
| `POST /api/kb/categories` | create | `name` 2–80 required, `description` ≤300, `sortOrder` 0–9999, `isActive?`. Slug auto. 201. |
| `PUT /api/kb/categories/:id` | update | Same validators; slug unchanged. |
| `DELETE /api/kb/categories/:id` | delete | Articles keep existing (`categoryId → null`). 204. |
| `GET /api/kb/articles` | read | Filters `status`, `categoryId`, `q`, pagination; excludes `content` in list. |
| `POST /api/kb/articles` | create | `title` 3–200, `categoryId?` (company-owned), `excerpt?` ≤300, `content` 1–50 000, `status?` (`draft|published`), `isPublicForPortal?`. Slug auto. `publishedAt` set on first publish. |
| `GET /api/kb/articles/:id` | read | Full article. |
| `PUT /api/kb/articles/:id` | update | Partial update of same fields; status publish/unpublish keeps `publishedAt` history. |
| `DELETE /api/kb/articles/:id` | delete | 204. |

### 5.5 Response shapes (frozen)

Ticket summary (list items):

```json
{
  "id": "uuid", "subject": "string", "category": "string", "priority": "medium",
  "status": "open", "source": "staff",
  "createdAt": "ISO", "updatedAt": "ISO", "resolvedAt": null,
  "createdById": "uuid|null",
  "creator": { "id": "uuid", "firstName": "string", "lastName": "string", "email": "string" },
  "client": { "id": "uuid", "name": "string" },
  "clientMember": { "id": "uuid", "name": "string" },
  "assignedToId": "uuid|null",
  "assignee": { "id": "uuid", "firstName": "string", "lastName": "string" },
  "messageCount": 3,
  "firstResponseDueAt": "ISO|null", "resolutionDueAt": "ISO|null",
  "firstRespondedAt": "ISO|null",
  "firstResponseBreachedAt": "ISO|null", "resolutionBreachedAt": "ISO|null",
  "slaState": "on_track"
}
```

`creator`, `client`, `assignee`, `clientMember` are `null` when unset. Portal summaries add `lastMessageAt` and expose `clientCreator: { name, email }` instead of `creator`.

Ticket detail adds:

```json
{
  "messages": [{
    "id": "uuid", "senderType": "user", "content": "string", "isInternal": false,
    "createdAt": "ISO",
    "sender": { "id": "uuid", "firstName": "string", "lastName": "string" },
    "clientSender": { "id": "uuid", "name": "string" },
    "memberSender": { "id": "uuid", "name": "string" },
    "attachments": [{ "id": "uuid", "fileName": "a.pdf", "fileSize": 1234, "mimeType": "application/pdf", "downloadUrl": "/api/tickets/<id>/attachments/<aid>" }]
  }],
  "attachments": [],
  "sla": {
    "policy": { "firstResponseMinutes": 480, "resolutionMinutes": 2880 },
    "firstResponseDueAt": "ISO", "resolutionDueAt": "ISO",
    "firstRespondedAt": null,
    "firstResponseBreachedAt": null, "resolutionBreachedAt": null,
    "state": "on_track"
  }
}
```

### 5.6 Error messages (exact strings)

`Ticket not found`, `Access denied`, `Access denied: Cannot create tickets`, `Access denied: cannot post internal notes`, `Invalid status`, `Invalid priority`, `Invalid assignee`, `Assignee not found in this company`, `Subject is required`, `Subject must be 3-200 characters`, `Description is required`, `Description must be at most 20000 characters`, `Message content is required`, `Message content must be at most 20000 characters`, `Internal notes are not allowed`, `No file uploaded`, `Attachment limit reached for this ticket`, `File type not allowed`, `File too large (max 10MB)`, `Message does not belong to this ticket`, `Attachment not found`, `Invalid SLA minutes`, `SLA policy not found`, `Category name is required`, `Category already exists`, `Article not found`, `Help center not found`, `Invalid page or pageSize`.

---

## 6. Business rules & edge cases

### 6.1 Ticket lifecycle

- Create accepts any client-supplied `status`? **No** — create always `open`; any `status` in the create body is ignored (400 if present and not `open`? Frozen: ignore silently to stay backward compatible).
- `resolvedAt` is the single resolution timestamp for both `resolved` and `closed`.
- Reopen (`resolved|closed → open|in-progress`): `resolvedAt = null`; SLA state recomputes from stored due timestamps (breach timestamps are **not** cleared; a reopened overdue ticket shows breached again).
- Duplicate reply submissions: no idempotency key in v1; double-click prevented client-side (`sending` state). Two identical messages are allowed (they are distinct rows).
- Empty ticket thread: detail returns `messages: []` (TC-HLP-01 behavior preserved).

### 6.2 Internal notes (TC-HLP-02 resolution)

- Staff list/detail: internal messages included only under §3.2; otherwise filtered out server-side.
- Portal: always excluded, including attachment downloads of internal messages (404 to portal).
- `isInternal` is accepted only from users with `Ticket.update`.
- Reply notifications: internal note → no client notification, no first-response stamp.

### 6.3 SLA computation

- On create: if an active policy exists for the priority → `firstResponseDueAt = createdAt + firstResponseMinutes`, `resolutionDueAt = createdAt + resolutionMinutes`.
- First response: the first **public** staff message (`senderType='user'`, `senderId != ticket.createdById`) sets `firstRespondedAt = now` once (same transaction as the message insert). For portal tickets (`createdById = null`) any staff public message counts.
- Priority change on an unresolved ticket: recompute `firstResponseDueAt` only if `firstRespondedAt` is null; recompute `resolutionDueAt` always (from `createdAt` + new policy). Breach timestamps are not cleared.
- Breach detection job (`*/10 * * * *`, jobKey `ticket_sla_breach_check`, through `SchedulerService.scheduleJob` + `CronLockService`): for tickets not `resolved|closed`, in batches of 200 per run:
  - `firstResponseDueAt < now AND firstRespondedAt IS NULL AND firstResponseBreachedAt IS NULL` → set `firstResponseBreachedAt = now`, notify.
  - `resolutionDueAt < now AND resolutionBreachedAt IS NULL` → set `resolutionBreachedAt = now`, notify.
  - Returns rows updated (tracked in `CronJobRun.rowsProcessed`).
- `slaState`: `none` (no `resolutionDueAt`), `met` (resolved/closed and not breached), `breached` (any breach timestamp, or a due time in the past and not resolved, or first response overdue), else `on_track`.
- Timezone: minutes are added to the UTC instant; no DST/business-hour math. UI displays in `Company.timezone` via `lib/format`.

### 6.4 Attachments

- Counts are enforced at insert time inside a transaction (`SELECT count` then insert); a race may exceed the cap by at most one request, acceptable and documented.
- Filename sanitization: strip path separators, control chars; keep extension; truncate to 120 chars. Storage key is unique (`uuid`), so duplicate names never overwrite.
- Zero-byte files rejected (`No file uploaded`).
- Deleting a message cascades its attachments rows, but storage objects are deleted by the controller before/after deleting the row (best effort; orphaned objects are a documented low-risk gap).
- Download of a missing storage object: 404 `Attachment not found` (never 500 with a raw S3 error).

### 6.5 Knowledge base

- Slug collisions auto-suffix (`-2`…), max 80 chars; rename keeps slug.
- Delete category: `categoryId` becomes null, articles stay.
- Public read of a draft/unpublished or non-public article → 404 (no existence leak).
- `views` increment is best-effort and never fails the request.
- `content` is plain text: FE renders with `whitespace-pre-wrap`; no `dangerouslySetInnerHTML` anywhere.

### 6.6 Money / timezone / currency

Not applicable to amounts; no money fields are introduced. All timestamps UTC; display uses company timezone.

---

## 7. Notifications & email matrix

| Trigger | In-app recipient | Preference key | Email |
|---|---|---|---|
| Staff/portal creates ticket | support users (existing `resolveSupportUsers`) | `ticket_created` | `notifyNewTicket` (creatorName = staff name or client/member name) |
| Staff public reply | ticket client org (`clientId`, or `clientTeamMemberId` when `clientMemberId` set) | new `ticket_reply` client wiring | `notifyTicketReply` with portal link `/portal/tickets/:id` |
| Staff internal note | none | — | none |
| Client/member portal reply | assignee + staff creator (existing pattern) | `ticket_reply` | `notifyTicketReply` staff link `/helpdesk/:id` |
| Assignee changed | new assignee | new `ticket_assigned` | none |
| SLA breach | assignee, else support users | new `ticket_sla_breach` | new `notifyTicketSlaBreach(ticket, email)` |

Code changes: add `ticket_sla_breach` and `ticket_assigned` to the event key list and both default maps in `notification-preference.service.ts`; add the two email senders in `email.service.ts`; fix `notifyTicketReply` to use `reply.content` and accept an optional link override (backward-compatible default = staff link).

---

## 8. Security requirements (all mandatory for acceptance)

1. **Tenant scoping**: every query includes `companyId` from auth (`user.companyId` / `actor.companyId`); portal queries additionally include `clientId`. Cross-tenant ticket/attachment/KB access returns 404.
2. **Attachment access control**: no direct/public URLs; authorize through the ticket (staff scope or portal scope) before touching storage; internal-message attachments follow internal visibility; storage key tenant prefix enforced by `StorageService` (`isStorageKeyAllowedForCompany`); downloads use `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` + `Cache-Control: private, no-store`; stored MIME served only if allowlisted.
3. **Upload safety**: multer memory storage (no temp files), per-file/request/ticket caps, extension allowlist, hard MIME deny list, filename sanitization, never trust client MIME alone.
4. **XSS**: ticket/KB content rendered as text only; no `dangerouslySetInnerHTML` for user content (DOMPurify exists in frontend but v1 does not need it because nothing renders HTML).
5. **Rate limits**: global `tenantApiLimiter` covers all authenticated routes; add `publicHelpCenterLimiter` (60 req/min/IP) for `/api/kb/public/*`. Upload routes inherit the global limiter plus multer caps.
6. **RBAC**: server-side checks on every route per §5; `isInternal` privilege; SLA policy writes require `Ticket.update`; KB writes require `KnowledgeBase.*`.
7. **Portal isolation**: portal serializers exclude internal notes, staff-only fields and other clients' data; `isInternal` rejected at the API, not just hidden in UI.
8. **SLA timezone correctness**: store/compare UTC `DateTime`; never compare local strings; display-only timezone conversion.
9. **Audit**: ticket/attachment/KB mutations are auto-audited by the Prisma extension (company context present in both staff and portal flows); no secrets are stored in new columns.
10. **Email content**: existing templates strip tags from user content; ticket/KB plain text is passed through the same stripping before interpolation.

---

## 9. Frontend contract (C5/C7)

All `(main)` pages: permission gate first (`AccessDenied` from `@/components/AccessDenied` before rendering data UI), `PageHeader`, `ent-*` classes, hand-rolled `components/ui` only, toasts via `useToast`, destructive confirms via `useConfirm`. Every list page has exactly four states: loading skeletons (desktop rows + `MobileCardSkeleton` in the same branch), empty (`EmptyState`), error (`ErrorState` with retry), denied. Dense lists use the desktop table (`≥ md`) + `MobileCardList` (`< md`) standard with parity of columns/actions.

### 9.1 `/helpdesk` (staff)

- Gate: `can('Ticket','read')`.
- Header actions: `New Ticket` (create), `Export CSV` (`ExportButton` from `components/import-export`, request = `GET /tickets/export` with current filters), `SLA Policies` link (gate `can('Ticket','update')`).
- `HelpdeskFilterBar`: status select (open/in-progress/resolved/closed/all), priority, assignee, breached toggle, debounced `q` search (≥2 chars), clear.
- Table/card columns: subject + `#id.slice(0,8)`, priority badge, status badge, SLA badge (`breached` rose / `on_track` slate / `met` emerald / `none` hidden), source badge (`portal` for client tickets), assignee, creator/client name, createdAt, message count. Row → `/helpdesk/[id]`.
- Create dialog: existing fields; on success toast + refresh.
- `Pagination` wired to envelope `total`.

### 9.2 `/helpdesk/[id]` (staff)

- Gate: `Ticket.read`; per-action gating for update controls.
- Header: subject, `#id`, status/priority/SLA badges, actions (resolve/reopen, assign assignee select, priority select) gated by `can('Ticket','update')`.
- Thread: original description, messages (internal notes styled distinctly and only rendered if server returned them), attachments per message + ticket-level list (download via authorized blob fetch, delete gated), reply box with `Internal note` toggle (only when `can('Ticket','update')`), attachment picker (≤5, 10MB each, client-side pre-check), upload progress + per-file error toasts.
- Sidebar cards: Ticket info (category/priority/assignee), Client card for portal tickets (client/member name + email), SLA card (policy, due times, state, breach times).
- States: loading skeleton, error with retry, 404 message, reply-sending disabled state.

### 9.3 `/helpdesk/sla-policies` (staff)

- Gate: `can('Ticket','update')` (else `AccessDenied`).
- Four priority rows (badge + two number inputs in minutes + active switch), inline validation (1–525600), Save per row, toast on success; error state if load fails. Reachable from `/helpdesk` header (sidebar entry optional; if the Sidebar entry shape is extended, use `module: 'Ticket'`).

### 9.4 `/helpdesk/kb` (staff KB management)

- Sidebar entry `Knowledge Base` (`BookOpen`, module `KnowledgeBase`). Gate: `can('KnowledgeBase','read')`.
- Two tabs: Categories (list/create/edit/delete) and Articles (filter status/category/search, paginated table + mobile cards, create/edit dialog with title, category, excerpt, plain-text content textarea with char counter, public toggle, draft/published toggle, delete confirm).
- Empty/error/loading/denied states per standard; `Pagination` on articles.

### 9.5 Portal

- Menu additions in `frontend/app/portal/layout.tsx`: `Support Tickets` (`LifeBuoy`, `/portal/tickets`), `Help Center` (`BookOpen`, `/portal/help`).
- `/portal/tickets`: list (status filter, pagination), `New Ticket` dialog (subject, description, priority, category), C5 states, mobile card layout.
- `/portal/tickets/[id]`: public thread only, reply box, attachments list/upload, SLA due badge (client-facing wording: `Response due`, `Resolution due`), client-creator info.
- `/portal/help` + `/portal/help/[slug]`: KB browse/search/detail via `/api/kb/public/${user.companyId}/...` (no auth on those calls), plain-text article rendering.
- Public help center `/help/[companyId]` + `/help/[companyId]/[slug]` (outside the portal gate, mirroring `/careers/[companyId]`): same public KB UI, no login.

### 9.6 Data/API layer

- Add typed API wrappers in `frontend/lib/api/helpdesk.ts` (tickets, attachments, SLA, KB) using the shared axios client `lib/api.ts`; do **not** resurrect the deleted broken `lib/api/tickets.ts`.
- Envelope types shared by staff + portal where identical.

---

## 10. Task graph

Order = dependency order. Schema tasks (B4 → B5 → B7 → B9) are **serialized** because they all edit `backend/prisma/schema.prisma`. Everything else follows the "parallel-safe groups" column. Each task is one dev pass with its own verification command.

### Phase 1 — quick wins (no schema)

| ID | Goal | Files in scope | Depends on | Acceptance criteria | Verify |
|---|---|---|---|---|---|
| D6-B1 | Register `Ticket` and `KnowledgeBase` in the permission catalog. | `backend/src/controllers/role.controller.ts`, `backend/src/prisma/seed.ts`, `backend/src/scripts/seed.ts`, `backend/src/scripts/seed_agent_roles.ts`, `backend/src/scripts/fix_admin_permissions.ts`, `frontend/hooks/usePermission.ts` | — | `'Ticket'` and `'KnowledgeBase'` present in all 5 backend lists and the FE union; no other list changes; Role UI can assign them after restart. | `cd backend && npm run build`; `cd frontend && npm run lint`; `grep -c "KnowledgeBase" backend/src/controllers/role.controller.ts backend/src/prisma/seed.ts` → ≥1 each |
| D6-B2 | Harden the ticket core (authz, scope, validation, `resolvedAt`, reply-email bug). | `backend/src/controllers/ticket.controller.ts`, `backend/src/services/email.service.ts` (content field + optional link), `backend/tests/unit/helpdesk/*.test.ts` | B1 | Detail enforces scope (404 cross-scope); reply requires read scope and valid content; internal requires update; status/priority validated; resolve/reopen manages `resolvedAt`; `notifyTicketReply` uses `content`; unit tests cover each rule. | `cd backend && npx jest tests/unit/helpdesk --runInBand && npm run build` |
| D6-B3 | Paginate/search/sort ticket list + CSV export. | `backend/src/controllers/ticket.controller.ts`, `backend/src/routes/ticket.routes.ts`, `backend/tests/unit/helpdesk/ticket-list.test.ts` | B2 | Envelope `{data,total,page,pageSize}`; filters per §5.1; `q` capped; export respects filters, 5000-row cap + truncation header; route order `/export` before `/:id`. | same as B2 |
| D6-U1 | Upgrade `/helpdesk` list to C5/C7 + pagination + export. | `frontend/app/(main)/helpdesk/page.tsx`, new `frontend/components/helpdesk/HelpdeskFilterBar.tsx`, `frontend/lib/api/helpdesk.ts` | B3 | §9.1 implemented; four states; mobile cards at 320 px with no horizontal scroll; export button hidden without read permission. | `cd frontend && npm run lint && npm run build` |

Parallel-safe: B1 ∥ B2 (disjoint files). U1 after B3.

### Phase 2 — attachments

| ID | Goal | Files in scope | Depends on | Acceptance criteria | Verify |
|---|---|---|---|---|---|
| D6-B4 | `TicketAttachment` schema + migration + staff upload/download/delete endpoints. | `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261219090000_helpdesk_attachments/`, `backend/src/controllers/ticket.controller.ts` (or new `ticket-attachment.controller.ts`), `backend/src/routes/ticket.routes.ts`, `backend/src/utils/upload.ts` (new `uploadTicketFiles`), `backend/src/services/storage.service.ts` (only if a helper is missing), tests | B2 | §4.3 + §5.2 implemented; caps/allowlist enforced; download authorized + safe headers; delete removes storage object; tests for cross-tenant, internal-message, oversize, bad-mime, cap. | `cd backend && npx prisma validate && npx prisma migrate dev --name helpdesk_attachments && npx jest tests/unit/helpdesk --runInBand && npm run build` |
| D6-U2a | Attachments + internal-note toggle + message filtering in `/helpdesk/[id]`. | `frontend/app/(main)/helpdesk/[id]/page.tsx`, `frontend/components/helpdesk/AttachmentList.tsx`, `frontend/components/helpdesk/AttachmentUploader.tsx` | B4 | Upload/download/delete with progress and errors; internal toggle only with update permission; internal notes visually distinct; 10MB/5-file pre-check. | `cd frontend && npm run lint && npm run build` |

Parallel-safe: B4 is alone on schema; U2a starts after B4.

### Phase 3 — SLA

| ID | Goal | Files in scope | Depends on | Acceptance criteria | Verify |
|---|---|---|---|---|---|
| D6-B5 | SLA policy model + migration + read/update endpoints + lazy defaults. | `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261219091000_helpdesk_sla/`, `backend/src/controllers/ticket.controller.ts`, `backend/src/routes/ticket.routes.ts`, tests | B4 | §4.4 + §5.1 SLA rows; defaults exactly per matrix; validation 1–525600; unique per company/priority; tests for defaults, update, invalid minutes, cross-tenant. | `cd backend && npx prisma validate && npx prisma migrate dev --name helpdesk_sla && npx jest tests/unit/helpdesk --runInBand && npm run build` |
| D6-B6 | SLA computation, first-response stamping, breach cron, notifications, email. | `backend/src/controllers/ticket.controller.ts`, `backend/src/services/scheduler.service.ts`, `backend/src/services/notification-preference.service.ts`, `backend/src/services/email.service.ts`, tests | B5 | §6.3 rules; cron `*/10 * * * *` with lock key `ticket_sla_breach_check`; idempotent breach timestamps; preference keys `ticket_sla_breach`/`ticket_assigned`; no duplicate notifications; tests for due computation, priority recalc, breach idempotency, reopen. | `cd backend && npx jest tests/unit/helpdesk --runInBand && npm run build` |
| D6-U2b | SLA card + badges + assignee/priority controls on staff pages. | `frontend/app/(main)/helpdesk/[id]/page.tsx`, `frontend/app/(main)/helpdesk/page.tsx`, `frontend/components/helpdesk/SlaBadge.tsx` | B5, B6 | Badges per state on list/detail; SLA card shows policy, due times, breach; controls gated by update permission and persist via `PUT /tickets/:id`. | `cd frontend && npm run lint && npm run build` |
| D6-U3 | SLA policies page. | `frontend/app/(main)/helpdesk/sla-policies/page.tsx` | B5 | §9.3; inline validation; denied state; save feedback. | `cd frontend && npm run lint && npm run build` |

Parallel-safe after B5: B6 ∥ U3 (U3 only needs B5). U2b after B6.

### Phase 4 — portal tickets

| ID | Goal | Files in scope | Depends on | Acceptance criteria | Verify |
|---|---|---|---|---|---|
| D6-B7 | Portal ticket schema + staff-side compatibility. | `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261219092000_helpdesk_portal_tickets/`, `backend/src/controllers/ticket.controller.ts` (serializers), tests | B5 | §4.1/§4.2 schema; staff list/detail works when `creator` is null and shows `client`/`clientMember`; typecheck clean; migration rollback note present. | `cd backend && npx prisma validate && npx prisma migrate dev --name helpdesk_portal_tickets && npx jest tests/unit/helpdesk --runInBand && npm run build` |
| D6-B8 | Portal ticket endpoints + notifications + portal email links. | `backend/src/routes/portal.routes.ts`, new `backend/src/controllers/portal.ticket.controller.ts`, `backend/src/services/email.service.ts`, tests | B7 | §5.3 implemented; scope enforced on every route; internal data never serialized; notification matrix rows for client create/reply; tests for cross-client 404, internal rejection, internal-message filtering. | `cd backend && npx jest tests/unit/helpdesk --runInBand && npm run build` |
| D6-U5 | Portal tickets pages + menu entries. | `frontend/app/portal/tickets/page.tsx`, `frontend/app/portal/tickets/[id]/page.tsx`, `frontend/app/portal/layout.tsx` | B8 | §9.5 tickets part; C5 states; mobile cards; no internal UI; attachments work with portal token. | `cd frontend && npm run lint && npm run build` |
| D6-U4 | Staff detail client panel + portal source badge. | `frontend/app/(main)/helpdesk/[id]/page.tsx`, `frontend/app/(main)/helpdesk/page.tsx` | B7 | Client card (name, email) for portal tickets; `portal` source badge; no crash when creator null. | `cd frontend && npm run lint && npm run build` |

Parallel-safe: B8 alone (portal routes); U5 after B8; U4 after B7 and can run ∥ B8.

### Phase 5 — knowledge base

| ID | Goal | Files in scope | Depends on | Acceptance criteria | Verify |
|---|---|---|---|---|---|
| D6-B9 | KB schema + migration + staff CRUD. | `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261219093000_helpdesk_knowledge_base/`, new `backend/src/controllers/kb.controller.ts`, `backend/src/routes/kb.routes.ts`, `backend/src/server.ts`, tests | B7 | §4.5 + §5.4 staff routes; slug rules; validation limits; permission per action; tests for duplicates (auto-suffix), cross-tenant, category delete (SetNull), validation. | `cd backend && npx prisma validate && npx prisma migrate dev --name helpdesk_knowledge_base && npx jest tests/unit/helpdesk --runInBand && npm run build` |
| D6-B10 | Public KB read endpoints + limiter. | `backend/src/routes/kb.routes.ts`, `backend/src/middleware/rateLimiter.ts`, tests | B9 | Public routes before auth; only published+public+active company; 404 without existence leak; `views` best-effort; limiter applied. | same as B9 |
| D6-U6 | Staff KB management pages. | `frontend/app/(main)/helpdesk/kb/page.tsx`, `frontend/components/helpdesk/KbCategoryDialog.tsx`, `frontend/components/helpdesk/KbArticleDialog.tsx`, `frontend/components/Sidebar.tsx` | B9 | §9.4; CRUD + publish toggle + delete confirm; pagination; C5 states; sidebar entry. | `cd frontend && npm run lint && npm run build` |
| D6-U7 | Portal help center + public help pages. | `frontend/app/portal/help/page.tsx`, `frontend/app/portal/help/[slug]/page.tsx`, `frontend/app/help/[companyId]/page.tsx`, `frontend/app/help/[companyId]/[slug]/page.tsx`, `frontend/app/portal/layout.tsx` | B10 | §9.5 KB part; plain-text rendering; loading/empty/error states; public pages work logged out; portal menu entry. | `cd frontend && npm run lint && npm run build` |

Parallel-safe: B10 after B9; U6 ∥ U7 after their backend tasks.

### Phase 6 — close-out

| ID | Goal | Files in scope | Depends on | Acceptance criteria | Verify |
|---|---|---|---|---|---|
| D6-D1 | Docs + tracker sync. | `PROGRESS.md`, `TASK_TRACKER.md`, `okf/modules/helpdesk.md`, `okf/test-cases.md` (TC-HLP-02 → resolved), `docs/context/KNOWN_ISSUES.md` (remove stale mass-assignment entry; add attachment virus-scan gap), `okf/routing-map.md` (new routes) | all | Every new route/page listed; known issues accurate; no duplicated facts. | `grep` spot checks; `bash scripts/preflight.sh` |

Full gate at the end: `bash scripts/preflight.sh` (repo root) plus `cd backend && npm run test:integration` if a test DB is available.

---

## 11. Overall acceptance checklist

- [ ] All five features (a–e) implemented per §2 with the exact contracts in §4–§7.
- [ ] No route/schema/field/message beyond this spec (QA Stage 1 checks this).
- [ ] Tenant isolation tests: ticket, attachment, KB article, portal ticket cross-company/cross-client → 404.
- [ ] Internal notes never reach portal or unauthorized staff (API-level tests, not UI-only).
- [ ] Attachment download never returns a raw storage URL; headers verified (attachment, nosniff, no-store).
- [ ] SLA due times correct across priority change, first response, breach idempotency, reopen.
- [ ] KB public endpoints hide drafts/non-public/inactive-company content.
- [ ] Every list surface (staff tickets, KB articles, portal tickets) has loading/empty/error/denied states and C7 mobile parity.
- [ ] `cd backend && npm run build && npm test` green; `cd frontend && npm run lint && npm run build` green; `bash scripts/preflight.sh` PASS.

## 12. Open questions

None blocking. Assumptions already frozen above (§3): shared client inbox, calendar-time SLA, plain-text KB, no plan gating, 10MB/5-file/20-per-ticket caps, no virus scanning in v1.
