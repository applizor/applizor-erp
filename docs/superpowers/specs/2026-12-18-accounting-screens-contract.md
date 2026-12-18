# Accounting Screens Contract (D4) — Frontend Handoff

Date: 2026-12-18
Owner: backend-dev (D4 accounting completion)
Status: backend implemented + unit tested; frontend follows this contract.
Related: `okf/modules/accounting.md`, `docs/audit/2026-12-18-improvement-task-list.md` (D4)

---

## 1. Conventions

- Base URL: `/api` (backend port 5000 in dev). Auth: `Authorization: Bearer <JWT>` on every endpoint.
- Module gate: all `/api/accounting/*` routes require the tenant plan to include the `accounting` module
  (`403 { "error": "\"accounting\" module is not included in your <plan> plan. Upgrade to unlock." }`).
  `/api/expenses/*` is gated only by auth + permissions.
- Error envelope (all new endpoints): `{ "error": "<human readable message>" }` with
  `400` validation / `403` permission / `404` not found / `409` conflict / `500` unexpected.
- Money: Prisma `Decimal` fields serialize to **JSON strings** (e.g. `"1234.50"`). Parse with
  `Number(value)` for display, but never do float math before sending values back.
  Send money inputs as numbers (or numeric strings) with max 2 decimals.
- Dates: `date`-only fields are `YYYY-MM-DD` strings; timestamps are ISO-8601.
- Permission names are the tenant RBAC modules (`Accounting`, `Expense`) with levels
  `read | create | update | delete`. Admins bypass via role.

### Permission matrix (new/updated endpoints)

| Endpoint group | Module.action |
|---|---|
| `GET /accounting/reconciliation*`, `GET /accounting/reports/aging` | Accounting.read |
| `POST /accounting/reconciliation/mark`, `/unmark`, statement import/match/unmatch/delete | Accounting.update |
| `GET /accounting/credit-notes*` | Accounting.read |
| `POST /accounting/credit-notes` | Accounting.create |
| `PUT /accounting/credit-notes/:id`, `POST /:id/apply` | Accounting.update |
| `DELETE /accounting/credit-notes/:id` | Accounting.delete |
| `GET /accounting/reports/gstr-1` | Accounting.read |
| Expense approval action | approver at current level (employee identity) **or** Expense.update for config-less expenses |

---

## 2. Screen: Expense Approvals

There is no frontend page today (`okf`: expenses are API-only). Suggested routes: `/expenses`
(list + detail) and `/expenses/approvals` (queue), sidebar entry behind `Expense` permission.

### 2.1 List expenses

`GET /api/expenses?status=pending&category=Travel`

- Scope: without global Expense.read scope the caller only sees own expenses + expenses where they
  are an approver. With `all` scope: whole company.
- Response `200`: `Expense[]` (newest first):

```json
[{
  "id": "uuid",
  "companyId": "uuid",
  "employeeId": "uuid",
  "title": "Taxi to client",
  "description": null,
  "category": "Travel",
  "amount": "500.00",
  "currency": "INR",
  "receiptUrl": null,
  "expenseDate": "2026-12-01T00:00:00.000Z",
  "status": "pending",
  "currentLevel": 1,
  "totalLevels": 2,
  "rejectionReason": null,
  "paidAt": null,
  "createdAt": "...",
  "updatedAt": "...",
  "employee": { "firstName": "A", "lastName": "B", "employeeId": "EMP-1", "department": { "name": "Eng" } },
  "approvals": [
    { "id": "uuid", "expenseId": "uuid", "approverId": "uuid", "level": 1, "status": "approved",
      "comments": "ok", "actionAt": "...", "createdAt": "...",
      "approver": { "firstName": "C", "lastName": "D", "employeeId": "EMP-2" } }
  ]
}]
```

- `status` enum: `pending | under_review | approved | rejected | paid` (`paid` reserved; no payout
  endpoint yet).
- UI states: loading skeleton rows; empty → "No expenses" with "Submit expense" CTA;
  error → retry banner; filters (status, category).

### 2.2 Detail

`GET /api/expenses/:id` → same shape as one list row.
`403` when caller is neither owner nor approver nor Expense.read `all`.
`404` when id is outside the company.

### 2.3 My approval queue

`GET /api/expenses/pending-approvals` → `200` array of expenses where the caller is the **active
level** approver, each flattened with two extra fields:

```json
[{ "...expense fields": true, "activeApprovalId": "uuid", "approvalLevel": 1 }]
```

`400` when the caller has no employee profile.

### 2.4 Approve / reject

`POST /api/expenses/:id/action`

```json
{ "action": "approve", "comments": "Looks fine" }
{ "action": "reject", "comments": "Missing bill", "rejectionReason": "Missing bill" }
```

- `200`: `{ "message": "Expense successfully approved", "expense": { ...with approvals ordered by level } }`
- On final approval the backend posts `Dr expense_default / Cr creditor_default` journal
  (reference `EXP-{expenseId}`, idempotent) inside the same transaction, and writes an audit log
  (`APPROVE`/`REJECT`). Reject never posts.
- Errors: `400` invalid action / already processed / no active approval step;
  `403` not the current approver (and no Expense.update for config-less);
  `404` expense not in company.
- UI states: action buttons only for the caller's active level (or Expense.update when
  `approvals.length === 0`); confirm dialog; disable while submitting; toast on success;
  show `rejectionReason` banner on rejected expenses; timeline of `approvals` with status badges.

### 2.5 Approval configs (admin)

- `GET /api/expenses/configs` → `ExpenseApprovalConfig[]` (`id, companyId, level, approverId,
  minAmount, maxAmount, createdAt, updatedAt`), Expense.read required.
- `POST /api/expenses/configs` body `{ "configs": [{ "level": 1, "approverId": "employeeId",
  "minAmount": 0, "maxAmount": 10000 }] }` → `{ message, configs }`, Expense.update required.
  Replaces the whole set. `approverId` must be an employee of the company.
- UI states: ordered level editor (add/remove/reorder), amount range inputs, approver employee
  picker, save disabled when invalid, empty state "No levels → expenses stay pending for admins".

---

## 3. Screen: Reconciliation

Route suggestion: `/accounting/reconciliation`. Two panes: journal lines of one ledger account,
and an imported bank statement.

### 3.1 Account reconciliation snapshot

`GET /api/accounting/reconciliation?accountId=<ledgerAccountId>&asOn=YYYY-MM-DD` (asOn optional)

```json
{
  "account": { "id": "uuid", "code": "1001", "name": "Bank Account" },
  "asOn": "2026-12-18T00:00:00.000Z",
  "balance": 12500.5,
  "totalEntries": 42,
  "unreconciledCount": 7,
  "entries": [{ "id": "lineId", "journalEntryId": "uuid", "accountId": "uuid", "debit": "1000",
               "credit": "0", "description": null, "reconciledAt": null,
               "journalEntry": { "date": "...", "description": "Receipt", "reference": "PAY-..." } }],
  "unreconciledEntries": [{ "...same": true }]
}
```

`entries` = last 50 lines, `unreconciledEntries` = last 20 unreconciled lines.
`404` when the account is not in the caller company.

### 3.2 Mark / unmark journal lines

- `POST /api/accounting/reconciliation/mark` `{ "lineIds": ["uuid"] }` →
  `{ "message": "2 entries reconciled", "reconciled": 2, "ignored": 0 }`.
  Foreign-company ids are silently ignored (reported via `ignored`).
- `POST /api/accounting/reconciliation/unmark` `{ "lineIds": ["uuid"] }` →
  `{ "message": "1 entries unreconciled", "unreconciled": 1, "blocked": 1, "ignored": 1 }`.
  `blocked` = lines matched to a bank statement (unmatch first).

### 3.3 Import a bank statement

`POST /api/accounting/reconciliation/statements` (Accounting.update)

```json
{
  "accountId": "ledgerAccountId",
  "fileName": "hdfc-june.csv",
  "openingBalance": 100000,
  "closingBalance": 110500,
  "csv": "date,description,debit,credit\n2026-06-01,Deposit,,500\n2026-06-02,Cheque,250,",
  "lines": [
    { "date": "2026-06-01", "description": "Deposit", "reference": "UPI-1", "credit": 500 },
    { "date": "2026-06-02", "description": "Cheque", "debit": 250 },
    { "date": "2026-06-03", "description": "Fee", "amount": -10 }
  ]
}
```

- Send either `csv` **or** `lines` (non-empty). CSV headers are case-insensitive; supported aliases:
  `date|transaction date|txn date`, `description|narration|details`, `reference|ref|cheque no`,
  `debit|withdrawal|paid out`, `credit|deposit|paid in`, `amount`.
- Column meaning follows bank CSV convention: **debit = money out (withdrawal), credit = money in
  (deposit)**. Signed `amount`: positive = deposit, negative = withdrawal.
- A line cannot have both debit and credit, and cannot be zero.
- Response `201`:

```json
{ "id": "uuid", "companyId": "uuid", "accountId": "uuid", "fileName": "hdfc-june.csv",
  "statementFrom": "2026-06-01T00:00:00.000Z", "statementTo": "2026-06-03T00:00:00.000Z",
  "openingBalance": "100000", "closingBalance": "110500", "createdAt": "...",
  "account": { "id": "uuid", "code": "1001", "name": "Bank Account" },
  "lines": [{ "id": "uuid", "statementId": "uuid", "date": "...", "description": "Deposit",
              "reference": "UPI-1", "debit": "0", "credit": "500", "matchedLineId": null,
              "matchedAt": null }] }
```

- Errors: `400` no rows / invalid row / both debit+credit / bad date / > 5000 lines;
  `404` account outside company.
- UI states: drag & drop CSV or paste, account picker (bank-type ledger accounts), preview table
  with per-row validation errors, import progress, success toast linking to the statement.

### 3.4 Statements

- `GET /api/accounting/reconciliation/statements?accountId=` (Accounting.read) → last 100:

```json
[{ "id": "uuid", "accountId": "uuid", "fileName": "...", "statementFrom": "...", "statementTo": "...",
   "openingBalance": "...", "closingBalance": "...", "createdAt": "...", "lineCount": 3, "matchedCount": 2,
   "account": { "id": "uuid", "code": "1001", "name": "Bank Account" } }]
```

- `GET /api/accounting/reconciliation/statements/:id` → statement + `lines[]`, each with
  `matchedLine` (journal line + `journalEntry { id, date, description, reference }`) or `null`.
- `DELETE /api/accounting/reconciliation/statements/:id` → `{ "message": "Bank statement deleted successfully" }`;
  `400` while any line is matched.

### 3.5 Match / unmatch

- `POST /api/accounting/reconciliation/statements/lines/:lineId/match` `{ "journalLineId": "uuid" }`

```json
{ "id": "statementLineId", "matchedLineId": "journalLineId", "matchedAt": "...", "difference": 0,
  "journalLine": { "id": "journalLineId", "debit": 500, "credit": 0,
                   "journalEntry": { "id": "uuid", "date": "...", "description": "...", "reference": "..." } } }
```

  Both sides must be in the caller company and belong to the same ledger account.
  `difference` = (statement credit − debit) − (journal debit − credit); `0` = perfect match, UI
  should warn (amber) when `|difference| > 0.01` and recommend an adjustment entry.
  Errors: `400` different ledger account; `404` line not found (company-scoped); `409` statement
  line or journal line already matched.
- `POST /api/accounting/reconciliation/statements/lines/:lineId/unmatch` → updated line;
  clears `reconciledAt` on the journal line. `400` when not matched.

- UI states: matched rows green with link icon, unmatched neutral, statement line detail shows
  candidate journal lines (same account, unreconciled first, sorted by date proximity), difference
  badge, unmatch action; empty states per pane; error toasts from `{ error }`.

### 3.6 Aging report (supporting view)

`GET /api/accounting/reports/aging?type=ar|ap` →

```json
[{ "account": "Sundry Debtors", "code": "1200", "balance": 55000,
   "buckets": [{ "bucket": "0-30 days", "count": 2, "total": 30000 }, { "bucket": "31-60 days", "count": 0, "total": 0 }] }]
```

---

## 4. Screen: Credit Notes

Route suggestion: `/accounting/credit-notes` (list) + `/accounting/credit-notes/[id]`.
API base: `/api/accounting/credit-notes`. Permissions: Accounting read/create/update/delete.

### 4.1 List

`GET /api/accounting/credit-notes?status=draft&invoiceId=&clientId=&from=YYYY-MM-DD&to=YYYY-MM-DD&limit=100`

- `limit`: 1–500, default 100. `status` filter: `draft | applied` only.
- Response `200`: `CreditNote[]` newest first:

```json
[{
  "id": "uuid", "companyId": "uuid", "clientId": "uuid", "invoiceId": "uuid",
  "creditNoteNumber": "CN-2026-00001", "creditNoteDate": "2026-06-15T00:00:00.000Z",
  "reason": "Returned goods", "status": "draft",
  "amount": "400", "taxAmount": "100", "totalAmount": "500", "appliedAmount": "0",
  "currency": "INR", "taxBreakup": [{ "name": "CGST", "amount": 50 }, { "name": "SGST", "amount": 50 }],
  "notes": null, "journalEntryId": null, "appliedAt": null, "createdById": "userId",
  "createdAt": "...", "updatedAt": "...",
  "invoice": { "id": "uuid", "invoiceNumber": "INV-2026-00001", "total": "1000", "paidAmount": "400", "status": "partial" },
  "client": { "id": "uuid", "name": "Acme", "gstin": "27AAAAA0000A1Z5" },
  "journalEntry": null
}]
```

- UI states: table (number, date, client, invoice, total, status badge, applied date), filters,
  empty "No credit notes", row → detail, "New credit note" (Accounting.create).

### 4.2 Create

`POST /api/accounting/credit-notes`

```json
{
  "invoiceId": "optional uuid",
  "clientId": "optional uuid (invoice se default)",
  "creditNoteDate": "2026-06-15",
  "reason": "Returned goods",
  "amount": 400,
  "taxAmount": 100,
  "taxBreakup": [{ "name": "CGST", "amount": 50 }, { "name": "SGST", "amount": 50 }],
  "currency": "INR",
  "notes": "optional"
}
```

Rules/errors (`400 { error }` unless noted):
- `amount` > 0; `taxAmount` ≥ 0; `taxBreakup[].amount` ≥ 0 and its sum must equal `taxAmount` (±0.01).
- `reason` required, max 500; `notes` max 2000; `currency` 3 letters.
- If `invoiceId`: invoice must be in company (`404`), not `draft/cancelled/void`, and
  `amount + taxAmount` must be ≤ invoice outstanding (`total − paidAmount`).
- `clientId` must belong to the company.
- Number `CN-{year}-{5-digit}` is generated server-side (InvoiceSequence prefix `CN`).
- Response `201`: full credit note (same shape as list row, status `draft`).
- `409` on a number/apply race (`P2002`); retry.

UI states: form with invoice picker (sent/partial/paid only), auto-filled client, taxable amount,
tax split rows (CGST/SGST/IGST or free name), computed total (read-only), reason, notes.
Show outstanding balance of the chosen invoice and block submit when total exceeds it.

### 4.3 Detail / update / delete

- `GET /api/accounting/credit-notes/:id` → full shape, `404` outside company.
- `PUT /api/accounting/credit-notes/:id` (draft only): partial body of create fields
  (`reason`, `notes`, `creditNoteDate`, `amount`, `taxAmount`, `taxBreakup`, `invoiceId`).
  `400` when applied. Recomputes `totalAmount`; re-checks invoice outstanding.
- `DELETE /api/accounting/credit-notes/:id` (draft only) → `{ "message": "Credit note deleted successfully" }`;
  `400` when applied.

### 4.4 Apply

`POST /api/accounting/credit-notes/:id/apply` (no body)

- One-way transition `draft → applied` inside one transaction:
  - GL journal (reference `CN-{number}`, auto-posted): **Dr Sales** `amount` + **Dr Output GST**
    accounts per `taxBreakup` (unclassified remainder → country default output tax) +
    **Cr Debtors** `totalAmount`.
  - If linked to an invoice: `invoice.paidAmount += totalAmount`, status becomes `paid` when
    settled else `partial`.
- Response `200`: updated credit note (`status: "applied"`, `appliedAmount` = invoice par applied
  amount (0 jab koi invoice linked nahi), `appliedAt`, `journalEntryId`,
  `journalEntry { id, reference, status, date }`).
- Errors: `400` already applied / invoice cancelled / outstanding shrunk below the note total;
  `403` permission; `404` not in company.
- UI states: confirm dialog ("Apply CN-2026-00001 of ₹500 to INV-2026-00001?"), disabled for
  applied notes, success toast + link to the journal entry, applied notes read-only with the
  journal reference shown.

---

## 5. Screen: GSTR-1 Export

Route suggestion: `/accounting/reports/gstr-1`.

`GET /api/accounting/reports/gstr-1?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&format=json|csv`
(Accounting.read; dates required; `startDate <= endDate`; `format` default `json`.)

- `format=json` → `200 application/json`:

```json
{
  "gstin": "27AAAAA0000A1Z5",
  "companyName": "Applizor Softech LLP",
  "period": "062026",
  "periodStart": "2026-06-01",
  "periodEnd": "2026-06-30",
  "generatedAt": "2026-12-18T...Z",
  "summary": {
    "invoiceCount": 12, "b2bCount": 8, "b2csCount": 2, "creditNoteCount": 1,
    "invoiceValue": 118000, "taxableValue": 100000,
    "cgst": 9000, "sgst": 9000, "igst": 0, "totalTax": 18000,
    "creditNoteValue": 1180, "creditNoteTaxableValue": 1000,
    "creditNoteCgst": 90, "creditNoteSgst": 90, "creditNoteIgst": 0
  },
  "b2b": [{
    "invoiceNumber": "INV-2026-00001", "invoiceDate": "2026-06-10", "clientName": "Acme",
    "clientGstin": "27BBBBB0000B1Z5", "placeOfSupply": "Maharashtra",
    "invoiceValue": 1180, "taxableValue": 1000, "cgst": 90, "sgst": 90, "igst": 0, "totalTax": 180,
    "taxes": [{ "name": "CGST", "rate": 9, "amount": 90 }, { "name": "SGST", "rate": 9, "amount": 90 }]
  }],
  "b2cs": [{ "type": "OE", "taxRate": 18, "taxableValue": 500, "cgst": 45, "sgst": 45, "igst": 0, "totalTax": 90 }],
  "cdnr": [{ "creditNoteNumber": "CN-2026-00002", "creditNoteDate": "2026-06-16", "clientName": "Acme",
             "clientGstin": "27BBBBB0000B1Z5", "reason": "Rate difference", "taxableValue": 200,
             "cgst": 18, "sgst": 18, "igst": 0, "totalTax": 36, "totalAmount": 236 }],
  "cdnur": []
}
```

- Data source: invoices with status `sent|paid|partial` in the period (B2B = client GSTIN present,
  B2CS = aggregated by effective tax rate), plus `applied` credit notes (CDNR = client GSTIN,
  CDNUR otherwise).
- `placeOfSupply` is the client's free-text state (not a GST state code) — display as-is.
- `format=csv` → `200 text/csv` attachment `GSTR1_{period}.csv` (UTF-8 BOM), columns:
  `Section, Document Number, Date, Client, GSTIN, Place of Supply, Taxable Value, CGST, SGST, IGST, Total Tax, Document Value`.
- Errors: `400` missing/invalid dates, `startDate > endDate`, unknown format; `403` no Accounting.read.
- UI states: date-range picker (default current month), summary cards (taxable, CGST/SGST/IGST,
  credit notes), tabs B2B / B2CS / CDNR / CDNUR with tables, "Download CSV" button,
  empty state when no outward supplies, warning when company GSTIN is missing.

---

## 6. Backend file map (for reference)

- Schema/migration: `backend/prisma/schema.prisma` (`CreditNote`, `BankStatement`, `BankStatementLine`),
  migration `20261218160000_d4_accounting_completion`.
- Controllers: `credit-note.controller.ts`, `reconciliation.controller.ts` (statement import/match/unmatch),
  `accounting.controller.ts` (`getGstr1Export`), `expense.controller.ts` (approval audit log).
- Services: `accounting.service.ts` (`postCreditNoteToLedger`, `getGstr1Data`, `generateGstr1Csv`).
- Routes: `credit-note.routes.ts` (mounted at `/api/accounting/credit-notes`),
  `reconciliation.routes.ts`, `accounting.routes.ts`.
- Tests: `backend/tests/unit/accounting/*.test.ts`.
