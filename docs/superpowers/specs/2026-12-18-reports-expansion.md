# D10 Reports Expansion — Implementation Spec

Date: 2026-12-18
Owner: architect (spec only; no application code in this change)
Status: Contract frozen. Devs must not invent endpoints, query params, columns, or components beyond this document.
Related: `docs/audit/2026-12-18-improvement-task-list.md` (D10), `docs/superpowers/specs/2026-12-18-import-export-ui.md` (D9 shared export UI), `okf/modules/accounting.md`, `okf/modules/hrms.md`, `okf/modules/payroll.md`, `.agent/rules/development-rules.md`, `.agent/rules/ui-rules.md`

---

## 0. Verified current state (read from code, not assumed)

### 0.1 Accounting reports

| Report | Backend route | Handler | FE page | Export today | Gap |
|---|---|---|---|---|---|
| Trial Balance | `GET /api/accounting/accounts` (FE alias `getTrialBalance`) | `accounting.controller.getChartOfAccounts` | `accounting/reports/trial-balance` | Client CSV (`downloadCsv`) + PDF via `/reports/export?type=TRIAL_BALANCE` | No server CSV wired on page; no date range |
| Balance Sheet | `GET /api/accounting/reports/balance-sheet` | `getBalanceSheetReport` | `accounting/reports/balance-sheet` | Client CSV + PDF | Same as above |
| Profit & Loss | `GET /api/accounting/reports/profit-loss?startDate&endDate` | `getProfitAndLossReport` | `accounting/reports/profit-loss` | Client CSV + PDF | Same as above |
| GST Summary | `GET /api/accounting/reports/gst-summary?startDate&endDate` | `getGstSummaryReport` | `accounting/reports/gst-summary` | Client CSV + PDF | Same as above |
| GSTR-1 | `GET /api/accounting/reports/gstr-1?startDate&endDate&format=json\|csv` | `getGstr1Export` | `accounting/reports/gstr-1` | Server JSON view + server CSV (BOM) | Exists; GSTR-3B missing |
| AR/AP Aging | `GET /api/accounting/reports/aging?type=ar\|ap` (registered in `reconciliation.routes.ts:21`, mounted at `/api/accounting` in `server.ts:304`) | `reconciliation.controller.getAgingReport` | `accounting/reports/aging` | Client CSV + server CSV via `/reports/export?type=AGING` | Aging JSON route has no per-route permission check |
| General Ledger / account statement | `GET /api/accounting/reports/general-ledger/:accountId?startDate&endDate` | `getGeneralLedgerReport` | `accounting/reports/ledger/[accountId]` | Client CSV only (hand-built, `page.tsx:72-80`) | No server export, no running balance in CSV |
| Journal | `GET /api/accounting/journal` (hard-coded 50 entries, no filters) | `getJournalEntries` | `accounting/journal` | Server CSV via `/reports/export?type=JOURNAL` (500 rows, **startDate/endDate ignored**) + client CSV fallback | No date-filtered, paginated day book |
| Day book | — | — | — | — | **Does not exist** |
| Cash-flow statement | — | — | — | — | **Does not exist** |
| GSTR-3B | — | — | — | — | **Does not exist** |

Evidence: `backend/src/routes/accounting.routes.ts:40-48`, `backend/src/controllers/accounting.controller.ts:94,122,136,210,235,280,323`, `backend/src/services/accounting.service.ts:189,212,530,598,698,826,1495,1595`, `frontend/lib/api/accounting.ts:374-402,458-511`, `frontend/components/Sidebar.tsx:162-167`.

Existing export engine limits:
- `/reports/export` CSV types: `TRIAL_BALANCE | PROFIT_LOSS | BALANCE_SHEET | GST_SUMMARY | CHART_OF_ACCOUNTS | JOURNAL | AGING` (`accounting.service.ts:589-596`).
- PDF is only available for `TRIAL_BALANCE | PROFIT_LOSS | BALANCE_SHEET | GST_SUMMARY`; `CHART_OF_ACCOUNTS | JOURNAL | AGING` throw (`accounting.service.ts:1601-1603`).
- The accounting CSV builder (`accounting.service.ts:583-587`) quotes cells but does **not** apply `escapeCsvFormula`; `backend/src/utils/csv.ts` (D9-9) exists and is used by task/timesheet/portal/bulk-import only.
- No backend endpoint sets `X-Export-Truncated` today, though CORS already exposes it (`backend/src/server.ts:63`) and `ExportButton` already reads it (`frontend/components/import-export/ExportButton.tsx:49-53`).

### 0.2 Attendance / payroll register surfaces

| Surface | Verified fact | Evidence |
|---|---|---|
| Attendance muster matrix | `GET /api/attendance-leave/all-attendance?month&year&departmentId` returns `{ meta: { month, year, daysInMonth, offDays }, matrix: [{ employee, attendance: { [day]: { status, checkIn, checkOut, isPaid, durationType, onLeaveButPresent, ... } } }], holidays }` | `attendance.controller.ts:533-715` |
| Daily attendance list | Same route with `date` returns `{ data, pagination: { total, page, limit, totalPages } }`; `limit` capped at 100 | `attendance.controller.ts:466-531` |
| Attendance UIs | `/hrms/attendance/register` (editable muster, **no export**), `/hrms/admin` (second muster UI, **client-side CSV export** built in the page), `/hrms/attendance` (daily, links to register) | `hrms/attendance/register/page.tsx` (read fully), `hrms/admin/page.tsx:436-497`, `hrms/attendance/page.tsx:421` |
| Attendance permissions | `PermissionService.getPermissionScope(user, 'Attendance', 'read')` with `{ all, owned, added }`; no scope → 403 | `attendance.controller.ts:418-464` |
| Payroll register | `GET /api/payroll/list?month&year&page&limit` returns `Payroll[]` or `{ data, pagination }`; scope via `Payroll.read` | `payroll.controller.ts:619-697` |
| Payroll UIs | `/payroll/payslips` (list + per-payslip PDF/email, **no CSV export**), `/payroll/run` (EPFO ECR + ESIC exports), `/payroll/my-payslips` | `payroll/payslips/page.tsx:33,61`, `payroll/run/page.tsx:100-124` |
| Payroll compliance RBAC | `/payroll/compliance/export` is route-level `authenticate` + `requireModule('payroll')` only (no per-route `checkPermission`) | `payroll.routes.ts:37-38,65` |
| Payroll statuses | Schema default `draft`; process writes `processed`; disburse writes `paid` | `schema.prisma:1504`, `payroll.controller.ts:461,477,609` |
| Branch filter | **Impossible**: `branchId` appears nowhere in `schema.prisma` | grep `branchId` → 0 matches |

Indexes (verified in schema):
- `Attendance`: `@@unique([employeeId, date])`, `@@index([employeeId, date])`, `@@index([employeeId])`, `@@index([date])` (`schema.prisma:1312-1315`).
- `Payroll`: `@@unique([employeeId, month, year])`, `@@index([year, month])`, `@@index([employeeId])` (`schema.prisma:1510-1512`).
- `JournalEntry`: `@@index([companyId])` and `@@index([date])` **separately** — no composite `[companyId, date]` (`schema.prisma:2200-2201`; `migrations/20261212120200_add_composite_indexes/migration.sql` does not touch `JournalEntry`).

### 0.3 Shared primitives available

- `ExportButton` (`frontend/components/import-export/ExportButton.tsx`): takes `request: () => Promise<AxiosResponse<Blob>>`, `filename`; owns pending state; reads `x-export-truncated`; permission gating is the caller's job.
- `downloadBlob` (`frontend/lib/download.ts:15`), `downloadCsv` (`frontend/lib/api/accounting.ts:334`), `Pagination` (`frontend/components/ui/Pagination.tsx:5-22`), `EmptyState`/`ErrorState` (`frontend/components/ui/`), `usePermission().can(module, action)`.
- Backend CSV hardening: `escapeCsvFormula`, `withCsvBom`, `stripCsvBom`, `hasNulByte` (`backend/src/utils/csv.ts`).
- Tenant context: `req.user.companyId` via `authenticate`; scope via `PermissionService.getPermissionScope` (`backend/src/services/permission.service.ts:59`).
- Company timezone/date helpers for `@db.Date`: `dateKeyToDateOnly` (`backend/src/services/locale.service.ts:239`), used by attendance.

---

## 1. Goal & non-goals

### Goal

Add server-side, tenant-scoped, permission-scoped, CSV-injection-safe report endpoints and their FE entry points, in this priority order:

1. **Day book** (accounting, date-ranged, account/search/status filtered, paginated JSON + CSV).
2. **Cash-flow statement** (direct method, cash/bank posting roles, operating/investing/financing sections, JSON + CSV).
3. **Attendance register export** (month/year/department; CSV; scope-aware).
4. **Payroll register export** (month/year/department/status; CSV; scope-aware).
5. **Account statement CSV** (general ledger + running balance, server-side).
6. **GSTR-3B summary** (outward − credit notes − ITC per head; JSON + CSV; explicitly not a filing-ready return).

Success criteria: every new report is reachable from the UI, respects tenant + RBAC scope, exports deterministic CSV with BOM + formula escaping, has unit/integration tests, and passes `tsc`, `jest`, `next lint`, `next build`.

### Non-goals (locked out of this change)

- No PDF generation for any new report (existing PDF engine stays as-is).
- No government-format JSON for GSTR-1/3B filing; GSTR-3B here is a summary aid only.
- No GSTR-2A/2B or purchase-register reconciliation (no external portal data model exists).
- No bank-statement work (import/match already exists under reconciliation).
- No branch filter (no `branchId` exists in the schema); no multi-currency conversion (single ledger currency).
- No redesign of existing report pages; no change to the existing `/reports/export` types.
- No scheduled/emailed reports, no saved report views.
- No payroll breakdown JSON columns in the register (template-dependent keys vary per company).
- No client-side CSV replacement outside the pages listed in §4; D9 owns the broad ExportButton rollout.
- No change to plan gating (`requireModule`) behavior.

---

## 2. Inventory → gap (summary)

| # | Capability | Today | This change |
|---|---|---|---|
| R1 | Day book | missing | New `GET /api/accounting/reports/day-book` + FE page |
| R2 | Cash-flow statement | missing | New `GET /api/accounting/reports/cash-flow` + FE page |
| R3 | Attendance register export | matrix JSON only; client-built CSV in one page | New server CSV endpoint; both muster UIs wired |
| R4 | Payroll register export | list JSON only | New server CSV endpoint + payslips page button |
| R5 | Account statement CSV | client CSV only | New server CSV endpoint; ledger page wired |
| R6 | GSTR-3B summary | missing | New `GET /api/accounting/reports/gstr-3b` + FE page |

---

## 3. New report contracts

### 3.0 Common conventions (apply to every endpoint below)

- **Auth**: `authenticate` at router level (existing routers already do this). Tenant is always `req.user.companyId` from the JWT; never from a query param or body.
- **Module gating**: accounting routes inherit `requireModule('accounting')`; payroll routes inherit `requireModule('payroll')`; attendance routes keep their current behavior (no `requireModule`, unchanged).
- **RBAC** (checked in the controller, matching the existing report handlers):
  - Accounting reports: `PermissionService.hasBasicPermission(req.user, 'Accounting', 'read')` → else `403 {"error":"Access denied"}`.
  - Attendance register: `PermissionService.getPermissionScope(req.user, 'Attendance', 'read')`; if `!all && !owned && !added` → `403 {"error":"Access denied"}`.
  - Payroll register: `getPermissionScope(req.user, 'Payroll', 'read')`; same 403 rule.
- **Date params**: must match `^\d{4}-\d{2}-\d{2}$` and be real calendar dates. Parsed with `dateKeyToDateOnly` (no timezone shift, because `JournalEntry.date` and `Attendance.date` are `@db.Date`). Filter is inclusive: `date: { gte: start, lte: end }`.
- **Range limit**: `end − start` must be ≤ 366 days (a full leap financial year fits). Max range applies to every date-ranged report.
- **Validation order and exact messages** (`400 {"error": "<message>"}`):
  1. `startDate and endDate are required`
  2. `startDate and endDate must be valid dates`
  3. `startDate must be before or equal to endDate`
  4. `Date range must not exceed 366 days`
  5. `format must be 'json' or 'csv'`
- **Errors**: `401` (authenticate), `403 Access denied`, `404 Account not found`, `500 {"error":"Failed to generate <report> report"}`. Errors are always JSON, even when `format=csv`.
- **Row cap**: `REPORT_EXPORT_ROW_CAP = 5000` data rows for line/row-level CSVs. When the cap is hit: truncate, set `X-Export-Truncated: true`; otherwise do not set the header. JSON endpoints are paginated instead of truncated (except cash flow, which is aggregated).
- **CSV rules**: every export uses `withCsvBom` and `escapeCsvFormula` on all string cells, then quotes every cell (`"..."`, inner `"` doubled). Numbers are emitted unformatted by locale: money always 2 decimals, no currency symbol, no thousands separator. Dates `YYYY-MM-DD`. Content type `text/csv; charset=utf-8`; `Content-Disposition: attachment; filename="<name>.csv"`.
- **Money**: `round2(n) = Math.round((n + Number.EPSILON) * 100) / 100`. Sums are rounded once after aggregation, never per-row-then-summed where it would drift.
- **Read-only guarantee**: GET report endpoints never create/update rows (including no lazy account creation).
- No idempotency keys: all endpoints are safe, read-only GETs.
- No pagination for CSV exports; pagination only where stated (day book JSON).

New shared backend helper (created by task T1): `backend/src/utils/report.ts` exporting `REPORT_MAX_RANGE_DAYS`, `REPORT_EXPORT_ROW_CAP`, `parseReportDateRange(query)`, `toCsv(headers, rows)`, `sendCsv(res, { filename, headers, rows })`. No controller may re-implement date validation or CSV quoting.

---

### 3.1 R1 — Day book

`GET /api/accounting/reports/day-book`

| Query param | Type | Required | Default | Rules |
|---|---|---|---|---|
| `startDate`, `endDate` | `YYYY-MM-DD` | yes | — | §3.0 |
| `accountId` | string | no | — | Filters to this account's lines |
| `search` | string | no | — | Trimmed, max 100 chars; case-insensitive `contains` on entry `reference` OR `description` |
| `status` | enum | no | `posted` | `posted \| draft \| all`; else `400 {"error":"status must be one of posted, draft, all"}` |
| `page` | int | no | 1 | ≥ 1 |
| `limit` | int | no | 50 | 1–200 (clamped) |
| `format` | enum | no | `json` | `json \| csv` |

Semantics:
- Entry filter: `companyId`, date range, status (unless `all`), search OR, and (if `accountId`) `lines: { some: { accountId } }`.
- When `accountId` is set, returned `lines` contain **only** matching lines; totals are over the filtered lines. Without `accountId`, all lines of matching entries are returned.
- Ordering: entry `date` asc, then `createdAt` asc, then line `account.code` asc.
- Totals are computed over the **entire filtered range**, not the current page (DB aggregate).

JSON response:

```json
{
  "period": { "startDate": "2026-12-01", "endDate": "2026-12-31" },
  "filters": { "accountId": null, "search": null, "status": "posted" },
  "totals": { "debit": 0, "credit": 0, "entryCount": 0, "lineCount": 0 },
  "entries": [
    {
      "id": "uuid", "date": "2026-12-01", "reference": "INV-2026-00001",
      "description": "...", "status": "posted",
      "totalDebit": 0, "totalCredit": 0,
      "lines": [
        { "id": "uuid", "accountId": "uuid", "code": "1200", "name": "Sundry Debtors",
          "description": null, "debit": 0, "credit": 0 }
      ]
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 0, "totalPages": 0 }
}
```

`total` = matching entry count; `totalPages = Math.ceil(total / limit)`.

CSV columns (exact, one row per filtered line):

```
Date,Entry ID,Reference,Description,Status,Account Code,Account Name,Line Description,Debit,Credit
```

- Sort matches JSON. No total row in CSV (totals live in JSON).
- Filename: `day-book_<startDate>_<endDate>.csv`.
- Empty range: JSON `entries: []`, zero totals; CSV header only (with BOM).

Edge cases: draft entries excluded by default; a search with no match returns empty page, `total: 0`; unknown `accountId` returns empty (not 404); page beyond last returns empty `entries` with correct `pagination`.

---

### 3.2 R2 — Cash-flow statement (direct method)

`GET /api/accounting/reports/cash-flow`

| Query param | Type | Required | Default | Rules |
|---|---|---|---|---|
| `startDate`, `endDate` | `YYYY-MM-DD` | yes | — | §3.0 |
| `format` | enum | no | `json` | `json \| csv` |

**Cash-equivalent accounts** (deterministic, read-only):
1. `PostingAccountMapping` rows for roles `cash` and `bank` (`POSTING_ROLES.CASH`, `POSTING_ROLES.BANK`, `posting-account.service.ts:9-35`) with their `LedgerAccount`.
2. Fallback per missing role: `ledgerAccount.findFirst({ companyId, code: '1000' })` for cash, `'1001'` for bank.
3. If none found: return a zeroed report; **never** call `getPostingAccount`/`ensureAccount` here (it creates accounts).

**Computation** (per posted journal entry in range that touches ≥ 1 cash account):
- `cashDelta` = Σ over cash lines of `(debit − credit)`.
- `counterparts` = non-cash lines of the entry.
- `weight` = Σ `abs(debit − credit)` of counterparts.
- If `weight = 0` → whole `cashDelta` goes to `unclassified`.
- Else allocate `cashDelta` proportionally to each counterpart's `abs(debit − credit)`, rounded to 2dp; the counterpart with the largest weight (ties → lowest account code) receives the remainder so the allocation sums exactly to `cashDelta`.

**Classification per counterpart account** (first match wins, documented in the response so it is auditable):

| Order | Condition | Section |
|---|---|---|
| 1 | `type ∈ {income, expense}` OR name matches `/(receivab\|debtor\|payab\|creditor\|gst\|cgst\|sgst\|igst\|tds\|pf\b\|esi\b\|professional tax\|salary\|tax)/i` | `operating` |
| 2 | `type = equity` | `financing` |
| 3 | `type = liability` | `financing` |
| 4 | `type = asset` | `investing` |
| 5 | otherwise | `unclassified` |

A pure cash↔bank transfer has `cashDelta = 0` and therefore contributes nothing to any section (total cash unchanged); per-account opening/closing balances still reflect it. Assumption: both sides of a transfer are mapped as cash-equivalent.

Opening balance per cash account = Σ `(debit − credit)` over posted lines **before** `startDate` (asset-normal). Closing = opening + that account's net movement in range. `summary.closingBalance` must equal Σ of per-account closing balances.

Guard: if cash-touching entries in range exceed `CASH_FLOW_MAX_ENTRIES = 20000` → `400 {"error":"Date range too large for cash flow report; narrow the date range"}`.

JSON response:

```json
{
  "period": { "startDate": "2026-12-01", "endDate": "2026-12-31" },
  "cashAccounts": [
    { "id": "uuid", "code": "1000", "name": "Cash", "openingBalance": 0, "closingBalance": 0 }
  ],
  "summary": { "openingBalance": 0, "totalInflow": 0, "totalOutflow": 0, "netChange": 0, "closingBalance": 0 },
  "sections": {
    "operating":   { "inflow": 0, "outflow": 0, "net": 0,
                     "lines": [ { "accountId": "uuid", "code": "1200", "name": "Sundry Debtors",
                                  "type": "asset", "inflow": 0, "outflow": 0, "net": 0 } ] },
    "investing":   { "inflow": 0, "outflow": 0, "net": 0, "lines": [] },
    "financing":   { "inflow": 0, "outflow": 0, "net": 0, "lines": [] },
    "unclassified":{ "inflow": 0, "outflow": 0, "net": 0, "lines": [] }
  },
  "meta": { "entryCount": 0, "generatedAt": "2026-12-19T00:00:00.000Z" }
}
```

`inflow`/`outflow` are non-negative magnitudes; `net = inflow − outflow`. Invariants (asserted in tests): Σ section `net` = `summary.netChange`; `openingBalance + netChange = closingBalance`; `totalInflow − totalOutflow = netChange`.

CSV columns (exact): `Section,Account Code,Account Name,Inflow,Outflow,Net`

- One row per aggregated line, section label `Operating Activities` / `Investing Activities` / `Financing Activities` / `Unclassified`.
- Section total rows: same label + ` Total` in Section, blank code/name, section inflow/outflow/net.
- Then summary rows, amount always in the `Net` column: `Summary,Opening Cash Balance,,,,"<n>"`, `Summary,Net Change,,,,"<n>"`, `Summary,Closing Cash Balance,,,,"<n>"`.
- Filename: `cash-flow_<startDate>_<endDate>.csv`. No truncation (aggregated rows are bounded by account count).

---

### 3.3 R3 — Attendance register export

`GET /api/attendance-leave/reports/attendance-register` (register before other routes; no conflict exists today)

| Query param | Type | Required | Rules |
|---|---|---|---|
| `month` | int 1–12 | yes | `400 {"error":"month and year are required"}` / `400 {"error":"Invalid month or year"}` |
| `year` | int 2000–2100 | yes | same |
| `departmentId` | string | no | `all` or empty = no filter |

Always returns CSV (no `format` param). Permission + scope as in §3.0. Owned-only scope returns only the caller's employee row.

Implementation requirement: extract the muster matrix builder from `attendance.controller.getAllAttendance` month/year branch into `backend/src/services/attendance-register.service.ts`; `getAllAttendance` must delegate to it with **zero behavior change** (regression test on the existing JSON). The CSV endpoint consumes the same matrix.

CSV columns (exact):

```
Employee ID,Employee Name,Department,1,2,...,N,Present,Half Days,Paid Leave,Unpaid Leave,Holidays,Week Offs,Absent,Paid Days
```

- `N` = days in month; day column header is the day number.
- Cell code from matrix cell `status`: `present → P`, `late → L`, `half-day → HD`, `leave → OL`, `holiday → H`, `absent → A`, other non-empty → `X`, no cell → `WO` if the weekday is in `meta.offDays`, else `-`.
- Rows: employees active in the month (same set as the muster), after scope + department filters, ordered by first name asc.
- Summary counts cover days `1..min(N, today)` in the company timezone (future days are not counted):
  - `Present` = count(P) + count(L), `Half Days` = count(HD), `Holidays` = count(H), `Week Offs` = count(WO), `Absent` = count(A).
  - `Paid Leave` / `Unpaid Leave` = leave days (full = 1, `durationType` half/first_half/second_half = 0.5) split by `isPaid`.
  - `Paid Days` = Present + 0.5×Half Days + Paid Leave + Holidays + Week Offs, 2dp.
- Filename: `attendance-register_<YYYY-MM>.csv`. Row cap 5000 employees.

---

### 3.4 R4 — Payroll register export

`GET /api/payroll/reports/register` (register before `/:id/*` routes)

| Query param | Type | Required | Rules |
|---|---|---|---|
| `month` | int 1–12 | yes | `month and year are required` / `Invalid month or year` |
| `year` | int 2000–2100 | yes | same |
| `departmentId` | string | no | `all`/empty = no filter |
| `status` | enum | no | `draft \| processed \| paid \| all`, default `all`; else `400 {"error":"status must be one of draft, processed, paid, all"}` |

Always returns CSV. Permission `Payroll.read` + scope: when not `all`, filter exactly like `getPayrollList` (`owned → employeeId = current user's employee`, `added → employee.createdById = user`); no scope → 403. Tenant filter is always `employee.companyId = req.user.companyId`.

CSV columns (exact):

```
Employee ID,Employee Name,Department,Month,Year,Basic,Allowances,Gross,Deductions,Net,Employer Contributions,Status,Processed At
```

- Values from `Payroll.basicSalary`, `allowances`, `grossSalary`, `deductions`, `netSalary`, `employerTotal`, `status`, `processedAt` (`YYYY-MM-DD`, empty when null).
- Last row is a totals row with exactly 13 fields: `TOTAL,,,,,<Σbasic>,<Σallowances>,<Σgross>,<Σdeductions>,<Σnet>,<Σemployer>,,`.
- Filename: `payroll-register_<YYYY-MM>.csv`. Row cap 5000 employees (totals row counts as a data row).

---

### 3.5 R5 — Account statement CSV

`GET /api/accounting/reports/statement/:accountId`

| Query param | Type | Required | Rules |
|---|---|---|---|
| `startDate`, `endDate` | `YYYY-MM-DD` | yes | §3.0 |

Permission `Accounting.read`. Account must belong to the company → else `404 {"error":"Account not found"}`. Data source: existing `getGeneralLedger(companyId, accountId, start, end)` (posted entries only, opening balance already computed).

Always returns CSV. Columns (exact):

```
Date,Reference,Description,Debit,Credit,Running Balance
```

- First data row: `Opening Balance,,,,,<openingBalance>` (text in the Date column; documented).
- Then one row per ledger line, ordered `journalEntry.date` asc then line id asc: `date`, entry reference, `line.description ?? entry.description ?? ''`, debit, credit, running balance.
- Running balance is in the account's normal direction: `opening + (Dr − Cr)` for `asset|expense`, `opening + (Cr − Dr)` otherwise.
- Final row: `Closing Balance,,,,,<running>`; omitted when the export was truncated at 5000 lines.
- Filename: `statement_<accountCode>_<startDate>_<endDate>.csv`.

---

### 3.6 R6 — GSTR-3B summary

`GET /api/accounting/reports/gstr-3b`

| Query param | Type | Required | Default | Rules |
|---|---|---|---|---|
| `startDate`, `endDate` | `YYYY-MM-DD` | yes | — | §3.0 |
| `format` | enum | no | `json` | `json \| csv` |

Permission `Accounting.read`. Data sources (both existing, posted/invoice-based):
- Outward + credit notes: `getGstr1Data(companyId, start, end)` summary fields (`taxableValue`, `cgst`, `sgst`, `igst`; `creditNoteTaxableValue`, `creditNoteCgst`, `creditNoteSgst`, `creditNoteIgst`).
- ITC: `getGstSummary(companyId, start, end).summary.{CGST,SGST,IGST}.input` (posted GST input accounts only).

Computation: `netOutward = outward − creditNotes`; `netPayable = netOutward − itc` per head. No cross-head utilization is applied; negative values are allowed and mean credit.

JSON response:

```json
{
  "period": { "startDate": "2026-12-01", "endDate": "2026-12-31" },
  "gstin": "27ABCDE1234F1Z5",
  "companyName": "Acme",
  "outward": { "invoiceCount": 0, "taxableValue": 0, "cgst": 0, "sgst": 0, "igst": 0 },
  "creditNotes": { "count": 0, "taxableValue": 0, "cgst": 0, "sgst": 0, "igst": 0 },
  "netOutward": { "cgst": 0, "sgst": 0, "igst": 0 },
  "itc": { "cgst": 0, "sgst": 0, "igst": 0 },
  "netPayable": { "cgst": 0, "sgst": 0, "igst": 0 },
  "note": "Summary aid only - not a filing-ready GSTR-3B return."
}
```

CSV columns (exact): `Section,Particulars,Taxable Value,CGST,SGST,IGST`

```
3.1(a),Outward taxable supplies (invoices),<n>,<n>,<n>,<n>
3.1(a),Less: Credit notes,<-n>,<-n>,<-n>,<-n>
3.1(a),Net outward supplies,<n>,<n>,<n>,<n>
4(A)(5),ITC availed,,<n>,<n>,<n>
5,Net tax payable (no cross-utilization),,<n>,<n>,<n>
Meta,Summary aid only - not a filing-ready return,,,,
```

Filename: `GSTR3B_<MMYYYY>.csv` (`MMYYYY` from `endDate`, matching the existing `GSTR1_<period>` convention).

---

## 4. Frontend contract

All pages follow existing conventions (`ent-card`, `ent-table`, page header pattern from the trial-balance page). No `DESIGN.md` exists in this repo; use the existing report pages as the visual reference. Every data surface must render `EmptyState` when empty and `ErrorState` with retry on fetch failure, and use `LoadingSpinner`/skeleton while loading.

### 4.1 New/changed files

| File | Change |
|---|---|
| `frontend/lib/api/accounting.ts` | Add `downloadDayBook(params): Promise<AxiosResponse<Blob>>`, `downloadCashFlow(params)`, `downloadStatement(accountId, params)`, `getGstr3b(params)` (JSON), `downloadGstr3bCsv(params)` |
| `frontend/lib/api/attendance.ts` | Add `downloadRegisterCsv(month, year, departmentId?): Promise<AxiosResponse<Blob>>` (must return the full response, not `data`) |
| `frontend/lib/api/payroll.ts` | Add `downloadRegisterCsv(month, year, departmentId?, status?)` |
| `frontend/app/(main)/accounting/reports/day-book/page.tsx` | **New**: date range (default current month), account select (`accountingApi.getAccounts`), search, status select, entries grouped by day with debit/credit totals, `Pagination`, `ExportButton` (CSV) |
| `frontend/app/(main)/accounting/reports/cash-flow/page.tsx` | **New**: date range, 4 summary cards (opening/inflow/outflow/closing), 4 section tables, `ExportButton` |
| `frontend/app/(main)/accounting/reports/gstr-3b/page.tsx` | **New**: date range, summary cards, section table, `ExportButton` CSV |
| `frontend/app/(main)/accounting/reports/ledger/[accountId]/page.tsx` | Replace hand-built CSV (`:72-80`) with `ExportButton` → `downloadStatement` |
| `frontend/app/(main)/hrms/admin/page.tsx` | Replace inline client CSV (`:436-497`) with `ExportButton` → `downloadRegisterCsv` using the page's month/year/department filters |
| `frontend/app/(main)/hrms/attendance/register/page.tsx` | Add `ExportButton` with the same filters |
| `frontend/app/(main)/payroll/payslips/page.tsx` | Add `ExportButton` "Export Register" for selected month/year |
| `frontend/components/Sidebar.tsx`, `frontend/components/ui/CommandPalette.tsx` | Add entries for Day Book, Cash Flow, GSTR-3B under Accounting (module `Accounting`, planModule `accounting`) |

### 4.2 Binding rules for @ui-dev

- Permission gating: render export/actions only when `can('Accounting','read')` / `can('Attendance','read')` / `can('Payroll','read')`; the page itself shows `AccessDenied` when read is missing (same as the attendance register page does today).
- `ExportButton` must receive an Axios blob request; do not build CSV client-side on the changed pages.
- Date inputs use `type="date"`; send `YYYY-MM-DD`; block submit when start > end or range > 366 days (inline message, same text as the API).
- Default date range for new accounting pages: first day of the current month → today.
- Tables: money right-aligned, `font-mono tabular-nums`; negative net payable rendered as credit (e.g. `(1,234.00)`), never hidden.
- Empty/error/loading states are mandatory on every page; no toast-only error handling.
- No new dependencies.

---

## 5. Security & performance

- **Tenant isolation**: every query includes `companyId` directly (`JournalEntry`, `LedgerAccount`, `PostingAccountMapping`) or via relation (`employee.companyId` for Attendance/Payroll). `accountId`/`departmentId` are never trusted as tenant selectors. Integration tests must create two companies and assert B's rows never appear in A's response.
- **RBAC per report**:

| Endpoint | Module | Action | Scope |
|---|---|---|---|
| `/accounting/reports/day-book` | Accounting | read | basic |
| `/accounting/reports/cash-flow` | Accounting | read | basic |
| `/accounting/reports/statement/:accountId` | Accounting | read | basic + account in company |
| `/accounting/reports/gstr-3b` | Accounting | read | basic |
| `/attendance-leave/reports/attendance-register` | Attendance | read | all/owned/added (owned → own row) |
| `/payroll/reports/register` | Payroll | read | all/owned/added (same filter as `/payroll/list`) |

- **CSV injection**: all string cells pass through `escapeCsvFormula` before quoting; numeric cells stay numeric. This closes the current gap where `accounting.service.ts:583` only quotes. Tests must include a description/name starting with `=`, `+`, `-`, `@`.
- **BOM**: every CSV response starts with a single UTF-8 BOM (`withCsvBom`), matching Excel expectations and the existing GSTR-1/export behavior.
- **Date range + row caps** bound query cost: max 366 days, 5000-row CSV cap, 20000 cash-entry guard, day book `limit ≤ 200`.
- **Index**: add `@@index([companyId, date])` on `JournalEntry` (day book, cash flow, statement, GSTR-3B all filter tenant + date). Existing `JournalEntryLine(accountId)` index covers the account filter. Attendance/Payroll need no new index (`[employeeId,date]`, `[year,month]` already exist).
- **No writes in GETs**: cash-flow account resolution must not call `ensureAccount` (which creates accounts).
- **Sensitive data**: payroll register exposes salary data only under `Payroll.read` scope; no bank account numbers or PAN are included. Logs must not print salary rows.
- **Money correctness**: decimal → Number conversion; 2dp rounding; no floating sums in CSV totals without final rounding.

---

## 6. Atomic sub-tasks, dependencies, verification

Task fields: `ID | Goal | Files in scope | Depends on`.

| ID | Goal | Files in scope | Depends on |
|---|---|---|---|
| T0 | Add composite `[companyId, date]` index on `JournalEntry` | `backend/prisma/schema.prisma`, `backend/prisma/migrations/<new>_d10_journal_entry_company_date_idx/migration.sql` | — |
| T1 | Shared report helpers + accounting CSV formula-escaping | `backend/src/utils/report.ts` (new), `backend/src/services/accounting.service.ts` (rowsToCsv/escapeCsv only), `backend/tests/unit/utils/report.test.ts` (new) | — |
| T2 | Day book backend (service + controller + route) | `backend/src/services/reports/day-book.service.ts` (new), `backend/src/controllers/reports/day-book.controller.ts` (new), `backend/src/routes/accounting.routes.ts`, `backend/tests/unit/services/report-day-book.test.ts` (new), `backend/tests/integration/reports/day-book.test.ts` (new) | T1 |
| T3 | Cash-flow backend | `backend/src/services/reports/cash-flow.service.ts` (new), `backend/src/controllers/reports/cash-flow.controller.ts` (new), `backend/src/routes/accounting.routes.ts`, `backend/tests/unit/services/report-cash-flow.test.ts` (new), `backend/tests/integration/reports/cash-flow.test.ts` (new) | T2 |
| T4 | Statement CSV backend | `backend/src/services/reports/statement.service.ts` (new), `backend/src/controllers/reports/statement.controller.ts` (new), `backend/src/routes/accounting.routes.ts`, `backend/tests/unit/services/report-statement.test.ts` (new), `backend/tests/integration/reports/statement.test.ts` (new) | T3 |
| T5 | GSTR-3B backend | `backend/src/services/reports/gstr3b.service.ts` (new), `backend/src/controllers/reports/gstr3b.controller.ts` (new), `backend/src/routes/accounting.routes.ts`, `backend/tests/unit/services/report-gstr3b.test.ts` (new), `backend/tests/integration/reports/gstr3b.test.ts` (new) | T4 |
| T6 | Attendance register export + muster extraction | `backend/src/services/attendance-register.service.ts` (new), `backend/src/controllers/attendance.controller.ts`, `backend/src/routes/attendance-leave.routes.ts`, `backend/tests/unit/services/attendance-register.test.ts` (new), `backend/tests/integration/reports/attendance-register.test.ts` (new) | T1 |
| T7 | Payroll register export | `backend/src/services/payroll-register.service.ts` (new), `backend/src/controllers/reports/payroll-register.controller.ts` (new), `backend/src/routes/payroll.routes.ts`, `backend/tests/unit/services/payroll-register.test.ts` (new), `backend/tests/integration/reports/payroll-register.test.ts` (new) | T1 |
| T8 | FE accounting API methods + Day book page + nav entry | `frontend/lib/api/accounting.ts`, `frontend/app/(main)/accounting/reports/day-book/page.tsx` (new), `frontend/components/Sidebar.tsx`, `frontend/components/ui/CommandPalette.tsx` | T2 |
| T9 | FE Cash-flow page + nav entry | `frontend/app/(main)/accounting/reports/cash-flow/page.tsx` (new), `frontend/components/Sidebar.tsx`, `frontend/components/ui/CommandPalette.tsx` | T8, T3 |
| T10 | FE GSTR-3B page + ledger statement ExportButton + nav entry | `frontend/app/(main)/accounting/reports/gstr-3b/page.tsx` (new), `frontend/app/(main)/accounting/reports/ledger/[accountId]/page.tsx`, `frontend/components/Sidebar.tsx`, `frontend/components/ui/CommandPalette.tsx` | T9, T4, T5 |
| T11 | FE attendance register export wiring | `frontend/lib/api/attendance.ts`, `frontend/app/(main)/hrms/admin/page.tsx`, `frontend/app/(main)/hrms/attendance/register/page.tsx` | T6 |
| T12 | FE payroll register export wiring | `frontend/lib/api/payroll.ts`, `frontend/app/(main)/payroll/payslips/page.tsx` | T7 |
| T13 | Docs sync (okf + progress) | `okf/modules/accounting.md`, `okf/modules/hrms.md`, `okf/modules/payroll.md`, `PROGRESS.md` | T0–T12 |

Ordering & parallelism:
- Start: **T0 ∥ T1**.
- After T1: **T2 ∥ T6 ∥ T7** (different route files: accounting / attendance / payroll).
- Accounting backend chain is sequential **T2 → T3 → T4 → T5** because all four edit `accounting.routes.ts`.
- FE: **T8 ∥ T11 ∥ T12** may run in parallel once their backend deps are done; **T9 after T8**, **T10 after T9** (shared `Sidebar.tsx`/`CommandPalette.tsx`).
- T13 last.

Verification commands (run from repo root):

```bash
# Backend typecheck
cd backend && npx tsc --noEmit
# Backend unit tests (per task; example T2)
cd backend && npx jest tests/unit/services/report-day-book.test.ts --runInBand
# Backend integration tests (per task; requires local test DB)
cd backend && npm run test:db:setup && npx jest --config jest.integration.config.js --runInBand tests/integration/reports/day-book.test.ts
# Prisma (T0)
cd backend && npx prisma validate && npx prisma generate && npx prisma migrate status
# Frontend
cd frontend && npm run lint && npm run build
# Frontend e2e (optional smoke, if the task adds a spec)
cd frontend && npx playwright test e2e/reports.spec.ts
```

---

## 7. Acceptance criteria per task

**T0**
- `JournalEntry` has `@@index([companyId, date])`; migration contains `CREATE INDEX "JournalEntry_companyId_date_idx" ON "JournalEntry"("companyId", "date");` and a rollback note (`DROP INDEX IF EXISTS "JournalEntry_companyId_date_idx";`).
- `npx prisma validate` passes; migration applies cleanly on the test DB; index visible in `\d "JournalEntry"`.
- No other schema change in the diff.

**T1**
- `report.ts` exports the constants and helpers in §3.0; no controller duplicates them.
- Unit tests: valid range → `{start,end}`; missing/invalid/reversed/367-day range rejected with the exact messages; exactly 366 days accepted; `toCsv` escapes `=`, `+`, `-`, `@` strings, leaves numbers numeric, doubles inner quotes, adds BOM exactly once; truncation header set only when rows exceed the cap.
- `accounting.service.ts` CSV cells beginning with a formula marker are prefixed with `'`; existing accounting unit tests still pass.
- `npx tsc --noEmit` clean.

**T2**
- Route, permission (403 without `Accounting.read`), validation messages, defaults, pagination, and tenant isolation all match §3.0/§3.1.
- Totals equal the sum across all pages; ordering date asc; `accountId` filter narrows lines and totals; search is case-insensitive; drafts excluded by default and included with `status=all`.
- CSV: exact header, BOM, quoted cells, formula-escaped description, correct filename; >5000 lines sets `X-Export-Truncated: true`.
- Empty range returns empty arrays/zero totals and a header-only CSV.

**T3**
- Fixture ledger (invoice receipt, rent payment, equipment purchase, capital contribution, cash↔bank transfer) classifies into operating/investing/financing exactly as §3.2; transfer contributes 0 to sections.
- Invariants from §3.2 hold; allocation remainder keeps the sum exact (`100 → 33.33/33.33/33.34` fixture).
- No `LedgerAccount` row is created by a GET (count unchanged); no mapped/cash-1000/1001 accounts → zeroed report.
- 367-day range → 400; >20000 cash entries → 400 with the exact message (service test with mocked count).
- CSV exact header, section/summary rows; cross-tenant isolation.

**T4**
- Cross-company account → `404 {"error":"Account not found"}`.
- CSV has opening row, date-ordered lines, correct running balance for an asset account and a liability account, closing row; closing row omitted when truncated; description formula-escaped; exact filename.
- Date validation errors exact; 403 without permission.

**T5**
- JSON values equal the underlying `getGstr1Data`/`getGstSummary` fixture values; `netOutward = outward − creditNotes`; `netPayable = netOutward − itc` per head (negative allowed).
- CSV rows exactly as §3.6; filename `GSTR3B_<MMYYYY>.csv`; note present in JSON and Meta row.
- Tenant isolation; 403 without permission; invalid date range 400.

**T6**
- Regression: `/all-attendance?month&year` JSON is unchanged after the extraction (golden fixture).
- CSV header/columns/codes/Paid Days match §3.3 on a fixture with present/late/half-day/paid leave/unpaid leave/holiday/week-off/absent/on-leave-but-present.
- Owned-only user gets exactly one row; no scope → 403; company B employees never appear; department filter works.
- Filename/BOM/cap; employee name starting with `=` is escaped.

**T7**
- CSV columns/values/totals row match §3.4 for a month/year fixture; status filter validated; department filter works.
- Owned-only user gets only their payroll row; no scope → 403; company B payroll absent.
- Filename/BOM/cap; 403 without `Payroll.read`.

**T8**
- API methods typed and returning the full Axios response for blob exports.
- Day book page: default current-month range, filters, grouped table, `Pagination`, `ExportButton`, `EmptyState`, `ErrorState`, permission gating; sidebar/command-palette entry visible per `Accounting` permission.
- `cd frontend && npm run lint && npm run build` pass.

**T9**
- Cash-flow page shows summary cards and four sections from the JSON endpoint, export button, all states, nav entry; range guard blocks >366 days with the exact API message.
- `npm run lint && npm run build` pass.

**T10**
- GSTR-3B page renders summary/outward/credit-note/ITC/net-payable, exports CSV, has states and nav entry.
- Ledger page uses `ExportButton` (no hand-built CSV remains) and passes the selected dates.
- `npm run lint && npm run build` pass.

**T11**
- Inline CSV code in `/hrms/admin` is removed; both muster pages export via the server endpoint with month/year/department.
- Export hidden without `Attendance.read`; failures toast the API error; no new client-side CSV builder.
- `npm run lint && npm run build` pass.

**T12**
- Payslips page exports the payroll register CSV for the selected month/year; hidden without `Payroll.read`; error handling present.
- `npm run lint && npm run build` pass.

**T13**
- `okf/modules/accounting.md`, `hrms.md`, `payroll.md` list the new routes/pages; `PROGRESS.md` records the change, schema migration, contracts, and next steps.
- No code files touched.

---

## 8. Migration & rollback notes

- Migration (T0) is additive: one index. Rollback SQL: `DROP INDEX IF EXISTS "JournalEntry_companyId_date_idx";` and revert the schema line.
- On large production tables, a plain `CREATE INDEX` locks writes for the build duration. Deploy step documentation must state the maintenance-window expectation; no data rewrite, so rollback is instant.
- No data migration, no column changes, no backfill in this change.
