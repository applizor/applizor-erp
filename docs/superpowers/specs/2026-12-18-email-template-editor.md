# Email Template Editor (D11) — Implementation Spec

Date: 2026-12-18
Owner: architect (spec only; no application code in this change)
Status: Contract frozen. Devs must not invent routes, fields, template types, or variables beyond this document.
Related: `docs/audit/2026-12-18-improvement-task-list.md` (D11), `okf/modules/platform-services.md`, `okf/modules/settings.md`, `.agent/rules/ui-rules.md` (C5/C7 standards)

---

## 0. Verified current state (read from code, not assumed)

The task list says "Model exists, no routes/UI". That is **stale**. Verified on 2026-12-18:

| What | Reality | Evidence |
|---|---|---|
| Model | `EmailTemplate` exists: `id`, `companyId`, `name`, `subject`, `body`, `type`, `isActive`, `createdAt`, `updatedAt`; indexes on `companyId` and `type`; **no unique `(companyId, type)`** | `backend/prisma/schema.prisma:2091-2105` |
| Tenant isolation | Automatic: every model with `companyId` is in `tenantModels`, the Prisma extension injects/scopes it and writes an `AuditLog` row for mutations | `backend/src/prisma/client.ts:9-13`, `:53-190` |
| Partial API | CRUD at `/api/recruitment/templates` (+ mock send `/api/recruitment/email/send`), `authenticate` only — no RBAC, no validation, no pagination, no preview, `type` not updatable, mock send sends nothing | `backend/src/controllers/email-template.controller.ts:1-118`, `backend/src/routes/recruitment.routes.ts:48-53` |
| Partial UI | Recruitment page with Dialog + plain textarea; no preview, no variable insert, no empty/error states, no permission gate | `frontend/app/(main)/recruitment/templates/page.tsx:1-203`, sidebar `frontend/components/Sidebar.tsx:130`, tab `frontend/app/(main)/recruitment/layout.tsx:17` |
| Consumption | `getDbTemplate()` + `replaceTemplatePlaceholders()`; only 6 senders use templates: invoice / invoice_followup / quotation / quotation_followup / contract / contract_followup | `backend/src/services/email.service.ts:14-32`, calls at `:1071`, `:1144`, `:1205`, `:1258`, `:1440` |
| Unwired types | `interview_invite` sender is fully hardcoded and never reads its template; `offer` / `rejection` templates have no sender at all | `email.service.ts:1673-1710`; `grep sendOffer/sendRejection` → none |
| Seeding | 9 default types created for every company, **duplicated** in two functions: `interview_invite, offer, rejection, invoice, invoice_followup, quotation, quotation_followup, contract, contract_followup` | `backend/src/controllers/platform.controller.ts:330-385` and `:411-466` |
| Escaping | `escapeHtml` exists and is used in hardcoded templates, but **not** for `{{variable}}` replacement values | `email.service.ts:25-38` |
| Duplicates | `getDbTemplate` uses `findFirst` with no `orderBy` → nondeterministic if a type has 2+ rows (the old UI allows it) | `email.service.ts:14-23` |

---

## 1. Goal & non-goals

### Goal

1. One admin editor at **Settings → Email Templates** covering every company email template type: list (filter/paginate), create, edit (subject + HTML body + active toggle), delete, variable palette, live preview.
2. One **template registry** (backend, code) as the single source of truth for: type keys, labels, categories, allowed `{{variables}}` with samples, default content, and preview theme. Backend rendering, seeding and the frontend palette all read this one contract (frontend via API).
3. All template-consuming senders go through **one renderer** with consistent escaping, unknown-placeholder reporting, deterministic template resolution, and explicit fallback to today's hardcoded emails. `interview_invite` becomes template-aware.
4. Consolidate the existing recruitment-scoped editor/API into the settings-scoped one (no two competing editors).

### Non-goals (explicitly out of this change)

- No drag-and-drop/WYSIWYG builder and no visual email designer. Body is HTML source with a variable palette.
- No new template types beyond the 9 that already exist in code. No contact-form, payment-receipt, payroll, leave or ticket templates.
- No full-document templates: the body is an HTML **fragment**; the shared base layout (`getBaseTemplate`) owns `<html>/<head>/<body>` chrome. Full HTML documents are rejected by convention (not by validation) and documented in the editor.
- No per-user, per-department or per-language templates. No template versioning/history (the automatic AuditLog is the change trail).
- No attachments in templates. No rich-text Lexical editor for the body (round-tripping admin HTML through Lexical would rewrite it).
- No "send test email" endpoint in v1 (preview only; `/api/settings/email/test` already verifies deliverability).
- No schema migration and no DB-level unique constraint (see §2).
- No raw-HTML variables: every variable value is escaped.
- No changes to the visual design of `getBaseTemplate` / themes.
- The recruitment mock-send (`sendMockEmail`) is removed, not enhanced.

---

## 2. Data model decision

**Decision: the existing `EmailTemplate` model is sufficient. Zero Prisma changes, zero migrations in this change.**

| Need | Answer with existing schema |
|---|---|
| Template identity per tenant | `companyId` + `type` (application-enforced, see below) |
| Editable content | `name`, `subject`, `body`, `isActive` |
| Ordering / audit | `createdAt`, `updatedAt`; mutation audit via the Prisma extension (`client.ts:166-190`) |
| Variables per type | Code registry, not a DB column: variables are a property of the type contract, not tenant data |
| Preview | Rendered server-side from draft content; nothing stored |

**Why no `@@unique([companyId, type])`:** existing databases may already contain duplicates (the old recruitment UI creates rows without an upsert), so adding the constraint would require a destructive dedupe migration on unverified production data. Instead:

- `POST` rejects a second row for an existing `(companyId, type)` with `409`.
- `type` is immutable on `PUT`.
- Template resolution becomes deterministic: `findFirst({ where: { companyId, type, isActive: true }, orderBy: { updatedAt: 'desc' } })`.
- The list response marks duplicate types (`duplicateType: true` per row) so admins can delete extras. A future data-cleanup change may add the DB constraint after dedupe.

**Why no index migration:** the table holds ~9 rows per tenant; the existing `companyId` and `type` indexes are enough.

**Rejected alternatives:** `variables Json?` column (drift against the registry), `updatedById` column (audit already stores `userId`), separate `EmailTemplateVersion` table (out of scope).

---

## 3. Template registry & variable contract

### 3.1 Placeholder syntax

- A placeholder is `{{key}}`, exactly: `/\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g`. No spaces, no dots, no nesting.
- Keys are case-sensitive and declared per type in the registry.

### 3.2 Registry shape

```ts
export interface TemplateVariable {
  key: string;      // e.g. "clientName"
  label: string;    // e.g. "Client name"
  sample: string;   // used by preview when the admin supplies no value
}

export interface TemplateTypeMeta {
  key: string;                       // stored in EmailTemplate.type
  label: string;                     // editor label
  category: 'Finance' | 'Sales' | 'Legal' | 'Recruitment';
  status: 'active' | 'reserved';     // reserved = no sender consumes it yet
  variables: TemplateVariable[];
  preview: { title: string; themeKey: string; heroLabel: string };
  defaultTemplate: { name: string; subject: string; body: string };
}
```

`preview.themeKey` is a key of the existing `THEMES` map in `email.service.ts:971-989`; no new themes.

### 3.3 Types and allowed variables (closed set)

| Type | Label | Category | Status | Consumer today | Variables |
|---|---|---|---|---|---|
| `invoice` | Invoice Dispatch | Finance | active | `sendInvoiceEmail` | `companyName`, `clientName`, `invoiceNumber`, `typeLabel`, `amount`, `dueDate`, `publicUrl`, `invoiceUrl`, `description` |
| `invoice_followup` | Invoice Follow-up | Finance | active | `sendInvoiceEmail` (`isReminder`) | same as `invoice` |
| `quotation` | Quotation Dispatch | Sales | active | `sendQuotationToClient` | `companyName`, `clientName`, `quotationNumber`, `amount`, `validUntil`, `publicUrl`, `quotationUrl` |
| `quotation_followup` | Quotation Follow-up | Sales | active | `sendQuotationReminder` | `companyName`, `clientName`, `quotationNumber`, `amount`, `validUntil`, `quotationDate`, `publicUrl`, `quotationUrl` |
| `contract` | Contract Dispatch | Legal | active | `sendContractNotification` | `companyName`, `clientName`, `contractTitle`, `publicUrl`, `contractUrl` |
| `contract_followup` | Contract Follow-up | Legal | active | `sendContractReminder` | same as `contract` |
| `interview_invite` | Interview Invite | Recruitment | active | `sendInterviewInvite` (**newly wired**) | `companyName`, `candidateName`, `interviewRound`, `interviewType`, `scheduledAt`, `interviewer`, `meetingLink` |
| `offer` | Job Offer | Recruitment | reserved | none | `companyName`, `candidateName`, `jobTitle` |
| `rejection` | Application Rejection | Recruitment | reserved | none | `companyName`, `candidateName`, `jobTitle` |

`offer`/`rejection` variables come from their seeded default content only (`platform.controller.ts:338-348`); they are marked `reserved` until a sender exists (D12). The editor shows "Not wired yet" for them.

Samples (preview defaults; `companyName` is overridden at preview time with the caller company's real name):

`clientName` "Ravi Sharma" · `invoiceNumber` "INV-2026-0042" · `typeLabel` "Invoice" · `amount` "INR 45,000" · `dueDate` "31 Dec 2026" · `publicUrl`/`invoiceUrl`/`quotationUrl`/`contractUrl` "https://app.example.com/public/abc123" · `description` "Website maintenance retainer" · `quotationNumber` "QT-2026-0017" · `validUntil` "15 Jan 2027" · `quotationDate` "18 Dec 2026" · `contractTitle` "Annual Support Agreement" · `candidateName` "Priya Verma" · `interviewRound` "2" · `interviewType` "Technical" · `scheduledAt` "Monday, 22 Dec 2026, 03:00 pm" · `interviewer` "Arun Sharma" · `meetingLink` "https://meet.example.com/abc-defg-hij" · `jobTitle` "Software Engineer"

### 3.4 Rendering rules (binding)

1. **Single pass.** One regex pass over the text; a replaced value is never re-scanned. `companyName = "{{clientName}}"` renders literally, not recursively.
2. **Body values are HTML-escaped** with the existing `escapeHtml` (`& < > " '`). The template body itself is trusted admin HTML and is not sanitized.
3. **Subject values are plain text**: substituted raw, then `\r`/`\n` collapsed to a space and trimmed (header-injection guard).
4. `undefined`/`null` for a declared variable renders as `''`.
5. **Unknown placeholder** (key not declared for the type): left literally in the output and reported in `unknownPlaceholders` (sorted, unique). Never silently dropped, never an error at send time.
6. No conditionals, loops, or helpers in templates.
7. Blank rendered body (`''` after trim) is treated as "no template" → sender fallback.

---

## 4. API contract

Base path: `/api/settings/email-templates` (mounted in `settings.routes.ts`; `router.use(authenticate)` already applies at `settings.routes.ts:48`).
Auth: `Authorization: Bearer <JWT>` on every call. Tenant: `companyId` always from `req.user.companyId` — never from body/query. If the caller has no `companyId` → `400 { "error": "User/Company not found" }`. Controllers use the existing `try/catch → console.error → 500` convention (no `asyncHandler` adoption here; that is E1).

### 4.1 Permission matrix

| Endpoint | Permission |
|---|---|
| `GET /` | `Company.read` |
| `GET /types` | `Company.read` |
| `GET /:id` | `Company.read` |
| `POST /` | `Company.update` |
| `PUT /:id` | `Company.update` |
| `DELETE /:id` | `Company.update` (same convention as `/taxes`, `/units` deletes) |
| `POST /preview` | `Company.read` |

Admin roles bypass as today (`middleware/auth.ts:168-176`). No new `SYSTEM_MODULES` entry: this is company configuration.

### 4.2 `GET /api/settings/email-templates`

Query: `page` (int ≥ 1, default 1), `limit` (1–100, default 25), `search` (name/subject/type contains, case-insensitive), `type` (exact), `isActive` (`"true" | "false"`).

Order: `type asc, updatedAt desc`. Response `200`:

```json
{
  "templates": [{
    "id": "uuid",
    "companyId": "uuid",
    "name": "Standard Invoice Dispatch",
    "subject": "Invoice #{{invoiceNumber}} — {{companyName}}",
    "body": "<p>Dear {{clientName}},</p>",
    "type": "invoice",
    "isActive": true,
    "createdAt": "2026-12-18T09:00:00.000Z",
    "updatedAt": "2026-12-18T09:00:00.000Z",
    "duplicateType": false
  }],
  "pagination": { "page": 1, "limit": 25, "total": 9, "totalPages": 1 }
}
```

Envelope follows the existing settings logs convention (`settings.controller.ts:415-419`). `duplicateType` is computed: another row with the same `(companyId, type)` exists.

### 4.3 `GET /api/settings/email-templates/types`

`200`:

```json
{
  "types": [{
    "key": "invoice",
    "label": "Invoice Dispatch",
    "category": "Finance",
    "status": "active",
    "variables": [{ "key": "clientName", "label": "Client name", "sample": "Ravi Sharma" }],
    "preview": { "title": "Invoice Received", "themeKey": "invoice", "heroLabel": "Finance" },
    "defaultTemplate": { "name": "Standard Invoice Dispatch", "subject": "Invoice #{{invoiceNumber}} — {{companyName}}", "body": "<p>Dear {{clientName}},</p>" }
  }]
}
```

Route order: `/types` **must** be registered before `/:id`.

### 4.4 `GET /api/settings/email-templates/:id`

`200`: one template row (same shape as the list item without `duplicateType`).
`404 { "error": "Template not found" }` when the id does not exist **or belongs to another company** (no existence leak).

### 4.5 `POST /api/settings/email-templates`

Request:

```json
{ "type": "invoice", "name": "Invoice Dispatch", "subject": "Invoice #{{invoiceNumber}}", "body": "<p>Hi {{clientName}}</p>", "isActive": true }
```

`201`: created row. `400` validation (§4.9). `409` when `(companyId, type)` already exists:

```json
{ "error": "A template for type 'invoice' already exists" }
```

### 4.6 `PUT /api/settings/email-templates/:id`

Request (partial; at least one editable field): `{ "name"?, "subject"?, "body"?, "isActive"? }`.
`type` is immutable: if present and different → `400 { "error": "type cannot be changed" }`; if present and equal, ignore.
`200`: updated row. `404` as §4.4. `400` validation.

### 4.7 `DELETE /api/settings/email-templates/:id`

`200 { "message": "Template deleted" }`. `404` as §4.4. Deleting is real: the sender falls back to its hardcoded email until a template is re-created (defaults are re-seeded by bootstrap on the next server start).

### 4.8 `POST /api/settings/email-templates/preview`

Renders a **draft** (not stored). Request:

```json
{
  "type": "invoice",
  "subject": "Invoice #{{invoiceNumber}}",
  "body": "<p>Dear {{clientName}},</p>",
  "variables": { "clientName": "A&B Traders" }
}
```

- `type` required and must be a registry key.
- `subject` optional string ≤ 255; `body` optional string ≤ 100 000.
- `variables` optional object, max 50 entries, each value string ≤ 2 000 chars; keys must be declared for the type (strict) → otherwise `400 { "error": "Unknown variable(s) for type 'invoice': foo" }`.
- Defaults: registry samples merged with `{ companyName: <actual company name> }`, overridden by `variables`.
- The `html` is composed with the same `getBaseTemplate` used by real sends, using the type's `preview` metadata → what the admin sees matches the shell of what is sent.

`200`:

```json
{
  "subject": "Invoice #INV-2026-0042",
  "html": "<!DOCTYPE html><html ...>...</html>",
  "unknownPlaceholders": ["jobTitle"]
}
```

`400 { "error": "Unknown template type: other" }` for legacy/unknown types.

### 4.9 Validation rules and messages

| Field | Rule | Error (400) |
|---|---|---|
| `name` | required on create; trimmed; 1–120 chars | `name is required` / `name must be at most 120 characters` |
| `subject` | required on create; 1–255; no `\r`/`\n` | `subject is required` / `subject must be at most 255 characters` / `subject must be a single line` |
| `body` | required on create; 1–100 000 chars | `body is required` / `body must be at most 100000 characters` |
| `type` | required on create; must be a registry key | `type must be one of: invoice, invoice_followup, quotation, quotation_followup, contract, contract_followup, interview_invite, offer, rejection` |
| `isActive` | boolean, default `true` on create | `isActive must be a boolean` |

Error envelope everywhere: `{ "error": "<message>" }`. Status codes: `400` validation · `401` unauthenticated (middleware) · `403` permission (middleware) · `404` not found/cross-tenant · `409` duplicate type · `500` unexpected (`{ "error": "Failed to ..." }`).

Idempotency: `PUT` is idempotent; `POST` relies on the `409` type uniqueness (no `Idempotency-Key` header in v1).

---

## 5. Sender integration contract

| Type | Sender | Variables source |
|---|---|---|
| `invoice`, `invoice_followup` | `sendInvoiceEmail` (`email.service.ts:1058`) | `invoiceData`, `companyName`, `actionUrl` |
| `quotation` | `sendQuotationToClient` (`:1134`) | `quotationData`, `companyName`, `publicUrl` |
| `quotation_followup` | `sendQuotationReminder` (`:1430`) | `quotationData`, `companyName`, `publicUrl` |
| `contract` | `sendContractNotification` (`:1196`) | `contract`, `companyName`, `publicUrl` |
| `contract_followup` | `sendContractReminder` (`:1249`) | `contract`, `companyName`, `publicUrl` |
| `interview_invite` | `sendInterviewInvite` (`:1673`) — **new** | `details`, `companyName`, formatted `scheduledAt` |
| `offer`, `rejection` | none (reserved) | — |

Rules:

1. Senders call one helper: `buildTemplateEmail(companyId, type, variables)` → `{ subject, bodyHtml } | null`. It resolves the active template (deterministic order), renders with §3.4, and returns `null` when there is no active row or the rendered body is blank.
2. `null` → the sender keeps its current hardcoded subject/content byte-for-byte (fallback). `receiveNotifications === false` skips stay unchanged.
3. A template lookup error logs a warning and behaves as `null` (email must never fail because of templates).
4. Senders then wrap `bodyHtml` in `getBaseTemplate(...)` exactly as today. Rendering happens before `sendEmail` queues, so `EmailLog.body` stores the final HTML (unchanged pipeline).
5. `interview.controller.ts:45` and `:91` must pass `companyId: req.user!.companyId` in the `sendInterviewInvite` details (they currently omit it, so `getCompanyName(undefined)` and any template lookup would use static fallbacks).
6. `replaceTemplatePlaceholders` is deleted; no sender does ad-hoc replacement anymore.

---

## 6. Frontend contract (binds @ui-dev)

### 6.1 Routes & files

| Route | File |
|---|---|
| `/settings/email-templates` | `frontend/app/(main)/settings/email-templates/page.tsx` |
| `/settings/email-templates/new` | `frontend/app/(main)/settings/email-templates/new/page.tsx` |
| `/settings/email-templates/[id]` | `frontend/app/(main)/settings/email-templates/[id]/page.tsx` |

New shared pieces: `frontend/lib/api/email-templates.ts`, `frontend/components/email-templates/EmailTemplateForm.tsx`, `EmailPreviewPane.tsx`, `VariablePalette.tsx`.
Old page `frontend/app/(main)/recruitment/templates/page.tsx` becomes a server redirect to `/settings/email-templates`; its sidebar entry (`Sidebar.tsx:130`) and recruitment tab (`recruitment/layout.tsx:17`) are removed.

### 6.2 List page

- `PageHeader` (title "Email Templates", subtitle, `Mail` icon, action "New Template" gated by `Company.update`).
- Filter bar: search input (debounced 300 ms), type `CustomSelect` (from `/types` + "All types"), status select (All / Active / Inactive).
- Desktop (`≥ md`): `ent-card overflow-hidden` → `ent-table-container hidden md:block` → `table.ent-table`. Columns: Name (+ type label; a `Duplicate type` warning badge when `duplicateType`), Subject (`truncate`, `title`), Type, Status badge (`Active` / `Inactive`; `Not wired` for reserved; `Legacy` for unknown type), Updated, Actions (Edit, Delete).
- Mobile (`< md`): `MobileCardList`; header = name + status badge; fields = type, subject (`truncate`), updated; actions identical to the table (same gates, same aria-labels).
- Shared `Pagination` footer.
- States (C5/C7): loading = desktop skeleton rows + `MobileCardSkeleton` in one branch (`role="status"`); empty = shared `EmptyState` ("No email templates", description that defaults are auto-created on server start, action "New Template"); error = shared `ErrorState` with Retry; denied = `AccessDenied` before any table renders (`!can('Company','read')`).
- Delete: `useConfirm` (danger) → `DELETE` → toast → reload.
- 320 px: no horizontal document scroll (`scrollWidth === clientWidth`), every user string `truncate`/`line-clamp`.

### 6.3 Editor page

- Two-pane: `grid gap-6 lg:grid-cols-2`; single column below `lg`. Preview pane is sticky on `lg`.
- Left form:
  - Name `Input` (maxLength 120).
  - Type `CustomSelect` from `/types`, ordered by category (label `"<Category> · <Label>"`; `description` = status text for reserved types); **create only**; on edit it is disabled with help "Type cannot be changed". Selecting a type on create prefills name/subject/body from `defaultTemplate`.
  - Subject `Input` (maxLength 255, single line).
  - Body: monospace `Textarea` (`font-mono text-sm`, min-height 320 px) + `VariablePalette` above it. Palette = grouped chips `{{key}}` (label in `title`); clicking inserts the token at the textarea cursor (`selectionStart/End`, focus restored). Palette hidden when the type is unknown/legacy.
  - Active `Switch`.
  - Actions: Save (primary; disabled while saving or without `Company.update`), Cancel (back to list), "Load default content" (fills the form from `defaultTemplate` after `useConfirm`; unsaved, the admin still saves).
  - Read-only mode when `!can('Company','update')`: inputs disabled, no Save, notice banner.
- Right preview:
  - Subject line rendered above an `<iframe srcDoc={html} sandbox="" title="Email preview" />` (height 600 desktop / 480 mobile). `sandbox=""` is mandatory (admin HTML must not run scripts in the app origin).
  - Debounced 500 ms after any change → `POST /preview`; cancel in-flight result on unmount/type change.
  - Shows `unknownPlaceholders` as a warning list: "Unknown variables: `{{jobTitle}}` — they will appear literally in the email."
  - Preview states: idle ("Start typing to see a preview"), loading skeleton, error inline message with Retry, success.
  - Reserved types show an info banner: "No email sender uses this template yet; edits will not change outgoing mail."
  - Legacy types (not in the registry) show "Preview is not available for legacy type 'other'" and disable preview.
- Save: `POST` (create) / `PUT` (edit) → success toast → `router.push('/settings/email-templates')`. `409`/`400` → toast with the server message, form stays.
- Permission: page gate `can('Company','read')` → else `AccessDenied`.

### 6.4 Navigation

- `Sidebar.tsx` Settings group: add `{ name: 'Email Templates', href: '/settings/email-templates', icon: FileText, category: 'Settings', module: 'Company' }` next to "Email Settings".
- `/settings/email` page: add a "Manage Templates" link/button in its header area to the new page.
- Remove the Recruitment "Email Templates" entry and the recruitment `Templates` tab.

### 6.5 UI rules

Follow `.agent/rules/ui-rules.md`: `PageHeader`, `ent-*` classes, hand-rolled `components/ui` only (no Radix/shadcn), toasts via `useToast`, `useConfirm` for destructive actions, Liquid Glass themes (no hardcoded colors; non-glass branch keeps default theme identical), C7 mobile card standard, C5 shared Empty/Error states.

---

## 7. Security & edge cases

| Case | Required behavior |
|---|---|
| Tenant isolation | `companyId` from token only; every read/write `where: { id, companyId }`; cross-tenant id → `404` (never `403`, never data) |
| Permission | `Company.read`/`update` per §4.1; hidden UI is not a security boundary, routes enforce it |
| Stored XSS (template body) | List never renders body as HTML (escaped/truncated text only); preview only inside `sandbox=""` iframe |
| Variable injection | Values are HTML-escaped in body and newline-stripped in subject; single-pass prevents placeholder chaining |
| Recursive/self-referential values | Single pass, no recursion |
| Unknown placeholder | Left literal + reported in preview; send is not blocked |
| Empty body / inactive / deleted template | Sender falls back to the hardcoded email |
| Duplicate `(companyId, type)` | API `409`; resolver takes newest active; list flags `duplicateType` |
| Concurrent create of the same type | Both may pass the pre-check → two rows; accepted (no DB constraint). Resolver stays deterministic |
| Legacy type `other` | Listed and editable (name/subject/body/active), type immutable, preview disabled; create rejects it |
| Long content | Enforced limits (§4.9); body is capped at 100 000 chars |
| Platform user without company | `400 User/Company not found` |
| Deleted/invalid id | `404` |
| `isActive=false` | Row stays editable/listed, sender ignores it |
| Email send failure | Unchanged: queued EmailLog with retries |

---

## 8. Atomic sub-tasks

Ordered by dependency. Each task is one dev pass and verifiable on its own.

| ID | Goal (one sentence) | Depends on | Parallel-safe with |
|---|---|---|---|
| D11-B1 | Create the template registry (types, variables, samples, preview metadata, defaults). | — | D11-F1 (contract only) |
| D11-B2 | Add the shared resolver/renderer with escaping, single-pass and fallback semantics. | B1 | D11-B5 |
| D11-B3 | Build the settings-scoped email-template API (CRUD + types + preview) with `Company` RBAC. | B1, B2 | D11-F2 (after F1) |
| D11-B4 | Wire all 7 senders to the shared renderer and make interview invites template-aware. | B2 | D11-F1 / D11-F2 |
| D11-B5 | Make the registry the single source of default templates for onboarding/bootstrap. | B1 | D11-B2 |
| D11-B6 | Remove the legacy recruitment template API and mock send. | B3 | D11-F3 |
| D11-F1 | Add the typed frontend API client for the new endpoints. | contract (§4) | D11-B1…B4 |
| D11-F2 | Build the `/settings/email-templates` list page with C5/C7 states. | F1 | D11-B3 |
| D11-F3 | Build the create/edit editor with variable palette and sandboxed preview. | F1 | D11-B6 |
| D11-F4 | Consolidate navigation (settings entry, recruitment page redirect/tab removal). | F2 | D11-B6 |
| D11-D1 | Update OKF maps and PROGRESS.md for the new editor and API. | all | — |

**Never run two devs on the same file:** B2 and B4 both touch `email.service.ts` (sequential); B3 and B6 both touch the settings/recruitment route wiring (sequential).

### D11-B1 — Template registry

- Files: `backend/src/services/email-template.registry.ts` (new), `backend/tests/unit/services/email-template-registry.test.ts` (new).
- Acceptance: exactly the 9 types of §3.3, unique keys; variable keys unique per type with non-empty samples; defaults cover every type exactly once; for every default, every `{{token}}` in subject+body is declared for that type (this fixes the current `{{jobTitle}}` mismatch in `interview_invite`); `getTemplateTypeMeta('nope') === null`.
- Verify: `cd backend && npx jest tests/unit/services/email-template-registry.test.ts`.

### D11-B2 — Shared resolver & renderer

- Files: `backend/src/services/email.service.ts`, `backend/tests/unit/services/email-template-render.test.ts` (new).
- Acceptance: (a) `<b>X</b>` → `&lt;b&gt;X&lt;/b&gt;` in body and raw in subject with newlines collapsed; (b) a value containing `{{other}}` is not re-expanded; (c) unknown tokens stay literal and are returned once, sorted; (d) resolver uses `isActive: true` + `updatedAt desc`; (e) `buildTemplateEmail` returns `null` for missing/inactive/blank templates; (f) existing `email-template-escape.test.ts` stays green.
- Verify: `cd backend && npx jest tests/unit/services/email-template-render.test.ts tests/unit/services/email-template-escape.test.ts && npm run build`.

### D11-B3 — Settings email-template API

- Files: `backend/src/controllers/email-template.controller.ts` (rewrite), `backend/src/routes/settings.routes.ts`, `backend/tests/unit/controllers/email-template-settings.test.ts` (new).
- Acceptance: every row of §4.1 enforced (403 without permission); §4.9 validation messages; `409` duplicate; cross-tenant `404`; list pagination/filter envelope exact; `/types` before `/:id`; preview shape (`subject`, `html`, `unknownPlaceholders`) and its 400s; `type` immutable.
- Verify: `cd backend && npx jest tests/unit/controllers/email-template-settings.test.ts && npm run build`.

### D11-B4 — Sender wiring

- Files: `backend/src/services/email.service.ts`, `backend/src/controllers/interview.controller.ts`, `backend/tests/unit/services/email-template-senders.test.ts` (new).
- Acceptance: for each of the 7 active types, a mocked active template using every declared variable produces a queued EmailLog subject/body with no leftover `{{`; no template → the current hardcoded output; `receiveNotifications === false` still skips; interview invite emails are sent with the caller's `companyId`.
- Verify: `cd backend && npx jest tests/unit/services/email-template-senders.test.ts && npx jest`.

### D11-B5 — Defaults single source

- Files: `backend/src/controllers/platform.controller.ts`, `backend/tests/unit/services/email-template-registry.test.ts` (extend).
- Acceptance: both inline default arrays are gone (`grep` for "Standard Interview Invite" in the controller → no hits); onboarding and bootstrap iterate `EMAIL_TEMPLATE_DEFAULTS`; bootstrap still creates only missing rows (idempotent).
- Verify: `cd backend && grep -c "Standard Interview Invite" src/controllers/platform.controller.ts; npx jest tests/unit/services/email-template-registry.test.ts && npm run build` (grep must print 0).

### D11-B6 — Remove legacy recruitment API

- Files: `backend/src/routes/recruitment.routes.ts`.
- Acceptance: no `/templates` or `/email/send` routes in recruitment; no import of the old controller; `sendMockEmail` no longer exists anywhere; build regenerates `swagger.json` without those paths.
- Verify: `cd backend && grep -rn "emailTemplateController\|sendMockEmail" src/ ; npm run build && grep -c "recruitment/templates" src/swagger.json` (grep must print 0 / no hits).

### D11-F1 — Frontend API client

- Files: `frontend/lib/api/email-templates.ts` (new).
- Acceptance: exported types mirror §4 exactly (`EmailTemplate`, `EmailTemplateTypeMeta`, `EmailTemplateListResponse`, `PreviewRequest`, `PreviewResponse`); `emailTemplateApi.{list,types,get,create,update,remove,preview}` use `api` from `@/lib/api`; no `any` in exported signatures.
- Verify: `cd frontend && (npx tsc --noEmit 2>&1 | grep "email-templates" || echo "no new tsc errors") && npm run lint` (no tsc errors in the new file; only pre-existing baseline errors elsewhere).

### D11-F2 — List page

- Files: `frontend/app/(main)/settings/email-templates/page.tsx` (new).
- Acceptance: §6.2 complete (table + mobile cards, filters, pagination, loading/empty/error/denied, delete confirm, permission gates, 320 px no horizontal scroll).
- Verify: `cd frontend && npm run lint && npm run build`.

### D11-F3 — Editor with preview

- Files: `frontend/app/(main)/settings/email-templates/new/page.tsx`, `frontend/app/(main)/settings/email-templates/[id]/page.tsx`, `frontend/components/email-templates/EmailTemplateForm.tsx`, `EmailPreviewPane.tsx`, `VariablePalette.tsx` (all new).
- Acceptance: §6.3 complete (type prefill, variable insert at cursor, debounced preview in `sandbox=""` iframe, unknown-variable warnings, reserved/legacy banners, read-only without `Company.update`, save/409 handling).
- Verify: `cd frontend && npm run lint && npm run build`.

### D11-F4 — Navigation consolidation

- Files: `frontend/components/Sidebar.tsx`, `frontend/app/(main)/recruitment/layout.tsx`, `frontend/app/(main)/recruitment/templates/page.tsx`, `frontend/app/(main)/settings/email/page.tsx`.
- Acceptance: settings sidebar entry added; recruitment entry/tab removed; old page redirects to `/settings/email-templates`; Email Settings page links to the editor.
- Verify: `cd frontend && (grep -rn "recruitment/templates" app components || echo "no stale references") && npm run lint && npm run build` (grep must print nothing).

### D11-D1 — Docs & progress

- Files: `okf/modules/platform-services.md`, `okf/modules/settings.md`, `okf/routing-map.md`, `okf/frontend-map.md`, `PROGRESS.md`.
- Acceptance: OKF states the new API, page routes, template registry and sender wiring; PROGRESS.md records the completed D11 with evidence; all relative doc links resolve.
- Verify: `python3 scripts/check-doc-links.py .`.

---

## 9. Definition of done

- All tasks above PASS their own verification.
- Full gates: `cd backend && npx jest && npm run build`; `cd frontend && npm run lint && npm run build`.
- QA two-stage: Stage 1 spec compliance against this file (no extra routes/columns/types/variables); Stage 2 real build/tests + tenant-isolation and escaping audit.
- No file outside the listed task scopes changed, except `swagger.json` regenerated by the backend build.
