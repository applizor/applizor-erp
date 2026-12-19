# D9 Import/Export Everywhere — Implementation Spec

Date: 2026-12-18
Owner: architect (spec only; no application code in this change)
Status: Contract frozen. Devs must not invent endpoints, query params, result shapes, or components beyond this document.
Related: `docs/audit/2026-12-18-improvement-task-list.md` (D9), `okf/modules/hrms.md`, `okf/modules/projects-tasks.md`, `okf/modules/platform-services.md`, `okf/modules/accounting.md`, `.agent/rules/ui-rules.md` (C5/C7), `frontend/components/hrms/BulkImportModal.tsx`

---

## 0. Verified current state (read from code, not assumed)

### 0.1 Backend CSV/import/export endpoints

| Endpoint | Evidence | Permission | Notes |
|---|---|---|---|
| `GET /api/tasks/export` | `backend/src/routes/task.routes.ts:13`, `task.controller.ts:1790` | `ProjectTask.read` | Same scope/filters as list (`buildTaskListWhere(req, req.query)`), cap 5000 rows, `text/csv`, `tasks_export.csv`, no BOM |
| `POST /api/tasks/import` | `task.routes.ts:14`, `task.controller.ts:1838` | `ProjectTask.create` | Multipart `file`, max 1000 rows, requires `title` column, per-row try/catch, returns `successCount` + `failures:[{row,error}]`, no BOM strip |
| `GET /api/projects/export` | `project.routes.ts:24`, `project.controller.ts:1841` | `Project.read` (+ scope) | Cap 5000, `projects_export.csv`, no BOM |
| `GET /api/timesheets/export` | `timesheet.routes.ts:17`, `timesheet.controller.ts:336` | `Timesheet.read` (+ scope) | Same filters as list (`?status=` etc.), cap 5000, `timesheets_export.csv`, no BOM |
| `POST /api/shift-rosters/upload` | `shift-roster.routes.ts:27`, `shift-roster.controller.ts:282` | `ShiftRoster.update` checked in controller (`:286`) | Multipart `file`, disk multer to `uploads/`, **no size limit** (`shift-roster.routes.ts:10-18`), returns `{success,totalRows,imported,skipped,warnings}` (`:392-398`) |
| `GET /api/bulk-import/templates/{employees,attendance,shift-roster}` | `bulk-import.routes.ts:18-20`, `bulk-import.controller.ts:509,540,563` | `authenticate` only | CSV template streams, columns documented in controller |
| `POST /api/bulk-import/{employees,attendance,shift-roster}` | `bulk-import.routes.ts:23-25`, `bulk-import.controller.ts:20,209,369` | `authenticate` only (**no RBAC**) | 10MB memory multer, returns `{success,totalRows,successCount,failureCount,successes,failures}` (`:193-200`) |
| `GET /api/accounting/reports/export` | `accounting.routes.ts:48`, `accounting.controller.ts:323` | `Accounting.read` | `?type&startDate&endDate&format=csv\|excel\|pdf&agingType`; CSV/Excel has UTF-8 BOM (`:351`) |
| `GET /api/accounting/reports/gstr-1` | `accounting.routes.ts:45`, `accounting.controller.ts:235` | `Accounting.read` | `?startDate&endDate&format=json\|csv`; CSV has BOM (`:267`) |
| `POST /api/reconciliation/statements` | `reconciliation.routes.ts:24`, `reconciliation.controller.ts:228` | `Accounting.update` | JSON body `{lines[]}` or `{csv: string}`; max 5000 lines (`:9`) |
| `GET /api/payroll/compliance/export` | `payroll.routes.ts:65`, `payroll.controller.ts:1198` | router-level `authenticate` + `requireModule('payroll')` only (**no per-route RBAC**, pre-existing) | `?month&year&type=epfo\|esic`, EPFO ECR text / ESIC CSV |
| `GET /api/portal/invoices/export` | `portal.routes.ts:62`, `portal.controller.ts:476` | `authenticateClient` + `requireMainClient` | Hand-rolled CSV, no BOM, only quotes invoice number/project name (commas inside other fields break columns) |
| `POST /api/company/directory/import` | `company.routes.ts:20`, `directory.controller.ts:35` | `Company.update` | Microsoft 365 directory import (JSON, not CSV) |
| `POST /api/projects/:id/api/import-postman`, `GET .../export-postman` | `api-workspace.routes.ts:116-138`, `api-collection-io.controller.ts:520,713` | project access middleware | Postman JSON v2.1 import/export; export has `Content-Disposition` (`api-collection-io.controller.ts:740`) |

### 0.2 Frontend wiring (what has UI vs what is orphaned)

| Surface | Verified fact | Evidence |
|---|---|---|
| Bulk import modal | `BulkImportModal` exists, used **only** on the employees page. Template URL is `${baseUrl}/api/bulk-import/template/${importType}?token=${token}` → singular `template` vs backend plural `templates`, and token-in-URL instead of Bearer → **template download 404s** | `frontend/components/hrms/BulkImportModal.tsx:69`, `frontend/app/(main)/hrms/employees/page.tsx:296`, `okf/modules/platform-services.md:21` |
| Tasks CSV | **Orphan**: no frontend call to `/tasks/export` or `/tasks/import` anywhere | grep `tasks/export\|tasks/import` in `frontend/` → no matches |
| Projects CSV | **Orphan**: no frontend call to `/projects/export` | grep `projects/export` → no matches |
| Timesheets CSV | **Orphan**: backend `/timesheets/export` unused; page builds CSV client-side instead | `frontend/app/(main)/hrms/timesheets/page.tsx:276-291` |
| Roster CSV upload | **Orphan**: roster page only uses `GET /shift-rosters`, `POST /shift-rosters/batch`, `POST /shift-rosters/sync-prev`; no upload UI | `frontend/app/(main)/hrms/roster/page.tsx:113,187,209`, `okf/modules/hrms.md:30` |
| Accounting exports | Wired: report pages call `accountingApi.downloadExport` and GSTR-1 page calls `downloadGstr1Csv`; several pages also build CSV client-side with `downloadCsv` helper | `frontend/lib/api/accounting.ts:322-510`, `frontend/app/(main)/accounting/reports/*/page.tsx` |
| Bank statement import | Wired with preview dialog | `frontend/app/(main)/accounting/reconciliation/page.tsx:491`, `StatementImportDialog.tsx:184-361` |
| Payroll compliance export | Wired on payroll run page | `frontend/app/(main)/payroll/run/page.tsx:110,247-271`, `frontend/lib/api/payroll.ts:135` |
| Portal invoices export | Wired | `frontend/app/portal/invoices/page.tsx:64,127` |
| Postman import/export | Wired in project API page | `frontend/app/(main)/projects/[id]/api/page.tsx:683-835` |
| Directory import | Wired in integrations settings | `frontend/app/(main)/settings/integrations/page.tsx:6,562` |

### 0.3 Shared frontend primitives available

`Dialog` (`frontend/components/ui/Dialog.tsx`), `useToast` (`hooks/useToast.ts`), `useConfirm` (`hooks/useConfirm.ts` → `context/ConfirmationContext`), `Pagination`, `ErrorState`, `EmptyState`, `LoadingSpinner`, `MobileCardList` (`components/ui/`). Permission check: `usePermission().can(module, action)` (`frontend/hooks/usePermission.ts:62`). Auth HTTP client: `frontend/lib/api.ts` (Bearer from `localStorage.token`). `getBaseUrl()` (`lib/utils/url.ts`) is the backend host.

---

## 1. Goal & non-goals

### Goal

1. Every existing CSV/import/export endpoint (§0.1) is reachable from its module's UI through **one shared pattern**: `ExportButton` for downloads, `ImportDialog` for uploads.
2. Fix the broken bulk-import template download (404) and remove token-in-URL downloads.
3. Surface the four orphaned endpoints (tasks export/import, projects export, timesheets export, roster upload) and move the timesheets page off its client-side CSV.
4. Every import shows a result summary (success/failure counts) and row-level errors, and states that successful rows are committed even when others fail.
5. Close the CSV-specific security gaps on the touched endpoints: formula injection on export, missing BOM, missing RBAC on bulk-import, roster upload size limit.

### Non-goals (explicitly out of this change)

- **No new backend endpoints.** Every planned UI binds to an endpoint listed in §0.1. (Critical-missing list is §1.1.)
- No new import domains (clients, leads, invoices, chart of accounts, expenses, quotations).
- No XLSX engine. The existing `format=excel|xlsx` path serves CSV with an Excel mime type (`accounting.controller.ts:341-358`) and stays as-is.
- No scheduled/recurring exports, no email-a-file, no export history table.
- No change to import row rules (required columns, validation, caps) except BOM stripping and the security items above.
- No redesign of the bank-statement `StatementImportDialog` (it is the reference implementation; only the shared component must stay compatible with it).
- No payroll bank-sheet export (verified: no such endpoint exists; see §1.1), no Tally export (`okf/modules/payroll.md:66`).
- No PDF export changes. No changes to Postman import/export or directory import.
- No bulk-edit semantics (`PUT /tasks/bulk-update` is not import/export).

### 1.1 Critical-missing endpoints (explicitly deferred, not built here)

None for v1: employees, attendance, roster, tasks, bank statements and all report exports already have endpoints. Candidates for a later change (do not implement now): clients CSV import, leads CSV import, chart-of-accounts CSV import, payroll bank-sheet export. Invoice-line import is **not recommended** (numbering/GST posting invariants).

---

## 2. Inventory: endpoint → module → existing UI → planned UI

| # | Endpoint | Module | Existing UI? | Planned UI (task) |
|---|---|---|---|---|
| 1 | `GET /bulk-import/templates/employees` | HRMS | Broken link in BulkImportModal | HRMS Employees → Bulk Import → Template (D9-3) |
| 2 | `GET /bulk-import/templates/attendance` | HRMS | Broken link in BulkImportModal | HRMS Attendance → Import (D9-8); still in Employees modal (D9-3) |
| 3 | `GET /bulk-import/templates/shift-roster` | HRMS | Broken link in BulkImportModal | HRMS Roster → Import (D9-7); still in Employees modal (D9-3) |
| 4 | `POST /bulk-import/employees` | HRMS | Employees modal | HRMS Employees → Bulk Import (D9-3) |
| 5 | `POST /bulk-import/attendance` | HRMS | Employees modal | HRMS Attendance → Import (D9-8) |
| 6 | `POST /bulk-import/shift-roster` | HRMS | Employees modal | unchanged in v1 (roster page uses #8) |
| 7 | `POST /shift-rosters/upload` | HRMS | **None** | HRMS Roster → Import CSV (D9-7) |
| 8 | `GET /tasks/export` | Projects/Tasks | **None** | TaskBoard toolbar → Export (D9-4) |
| 9 | `POST /tasks/import` | Projects/Tasks | **None** | TaskBoard toolbar → Import (D9-4) |
| 10 | `GET /projects/export` | Projects | **None** | Projects list → Export (D9-5) |
| 11 | `GET /timesheets/export` | HRMS Timesheets | **None** (client-side CSV exists) | Timesheets page → Export replaces client-side CSV (D9-6) |
| 12 | `GET /accounting/reports/export` | Accounting | Wired | unchanged |
| 13 | `GET /accounting/reports/gstr-1` | Accounting | Wired | unchanged |
| 14 | `POST /reconciliation/statements` | Accounting | Wired | unchanged |
| 15 | `GET /payroll/compliance/export` | Payroll | Wired | unchanged |
| 16 | `GET /portal/invoices/export` | Portal | Wired | unchanged (server CSV hardening in D9-9) |

---

## 3. Shared component contract (frozen)

New files only: `frontend/lib/download.ts`, `frontend/components/import-export/ExportButton.tsx`, `frontend/components/import-export/ImportDialog.tsx`.

### 3.1 `frontend/lib/download.ts`

- `downloadBlob(blob: Blob, filename: string): void` — create object URL, anchor click, revoke. No `window.open`.
- `filenameFromDisposition(header: string | undefined, fallback: string): string` — parse `filename="..."` / `filename=...`.
- `saveBlobResponse(response: AxiosResponse<Blob>, fallbackFilename: string): void` — uses `filenameFromDisposition(response.headers['content-disposition'], fallback)` then `downloadBlob`.
- `stripBom(text: string): string` and `assertUtf8Csv(file: File): Promise<void>` (reject if first bytes contain NUL → "File must be UTF-8 CSV").

### 3.2 `ExportButton`

Props: `label?: string` (default `"Export CSV"`), `filename: string` (fallback), `request: () => Promise<AxiosResponse<Blob>>`, `disabled?: boolean`, `title?: string`, `onExported?: () => void`, `className?: string`.

Behavior:
- Own `pending` state; while pending: `disabled`, `aria-busy="true"`, spinner, label `"Exporting…"`.
- On success: `saveBlobResponse(response, filename)`, `toast.success('Export downloaded')`, `onExported?.()`.
- On failure: `toast.error('Export failed')` (no file, no navigation).
- The caller owns permission gating and renders nothing when not permitted; the button never checks permissions itself.
- Accessible: real `<button type="button">`; when icon-only on mobile (`< md`) it has `aria-label` equal to the label; icon is `aria-hidden`.
- C7: icon + visible label at `≥ md`; icon-only with `aria-label` at `< md` (same pattern as list-page action buttons).

### 3.3 `ImportDialog`

Props: `isOpen: boolean`, `onClose: () => void`, `title: string`, `description?: ReactNode`, `template?: { label: string; filename: string; request: () => Promise<AxiosResponse<Blob>> }`, `accept?: string` (default `".csv,text/csv"`), `maxSizeMb?: number` (default `10`), `upload: (file: File) => Promise<ImportOutcome | AxiosResponse<ImportOutcome>>`, `normalize?: (raw: any) => ImportOutcome`, `onSuccess?: (outcome: ImportOutcome) => void`, `resultNote?: ReactNode`.

`ImportOutcome` (the one frontend shape; `normalize` adapts each module):
```
{ totalRows?: number; successCount: number; failureCount: number;
  failures: Array<{ row: number | string; error: string }>;
  warnings?: Array<{ row?: number | string; error: string }> }
```
Adapters: tasks import returns `{successCount, failures}` (failureCount derived); roster upload returns `{totalRows, imported, skipped, warnings}` → `successCount: imported, failureCount: skipped, failures: warnings`.

States: **idle** (drop zone + browse), **uploading** (spinner, inputs disabled, Cancel disabled for the request), **done** (summary + error/warning list + "Upload another" + "Done"), **error** (inline message + Retry). The dialog never auto-closes after upload.

Rules:
- File validation client-side before upload: extension/mime against `accept`, size ≤ `maxSizeMb`, UTF-8 check (§3.1). Inline error, never a toast alone.
- Template download uses `template.request()` through the authenticated axios client (Bearer). **Forbidden:** `window.open(url?token=...)` or any token in a URL.
- Result summary: three counts (total when provided, imported, failed/skipped) and, when `failureCount > 0`, the explicit sentence "Imported rows are kept. Fix the failed rows and upload again."
- Retry = re-pick/re-upload a corrected file; "Upload another" resets to idle with the same file type.
- Accessibility: title via existing `Dialog`; drop zone contains a real labelled `<input type="file">` (visually hidden is OK) and the browse button triggers it; drag/drop is an enhancement, not the only path; summary container `role="status"`; error list is a `<ul>` with row number + message (no table needed).
- C7: summary counts stack 1-column on mobile, 3-up at `≥ md`; error list max-height scrolls; no horizontal overflow at 360px.

---

## 4. Rollout tasks (atomic, dependency-ordered)

Global gates: frontend `cd frontend && npx tsc --noEmit && npm run lint`; backend `cd backend && npx tsc --noEmit && npm test`. No task is done without its own verification line.

### D9-1 — Shared download helpers + `ExportButton`
- Goal: one authenticated blob-download path and one export button.
- Files: `frontend/lib/download.ts` (new), `frontend/components/import-export/ExportButton.tsx` (new).
- Depends: none. Parallel: D9-9 (backend, no shared files).
- Verify: `cd frontend && npx tsc --noEmit && npm run lint`.

### D9-2 — Shared `ImportDialog`
- Goal: one import dialog with template download, validation, result summary, row errors.
- Files: `frontend/components/import-export/ImportDialog.tsx` (new).
- Depends: D9-1 (template download helper).
- Verify: `cd frontend && npx tsc --noEmit && npm run lint`.

### D9-3 — Fix Bulk Import (template 404 + token-in-URL) and migrate to `ImportDialog`
- Goal: template downloads work for all 3 types; modal uses the shared dialog; button permission-gated.
- Files: `frontend/components/hrms/BulkImportModal.tsx`, `frontend/app/(main)/hrms/employees/page.tsx`.
- Depends: D9-2.
- Rules: template = `GET /bulk-import/templates/{employees|attendance|shift-roster}` via axios blob; no `?token=`; upload stays `POST /bulk-import/{type}`; show `successCount/failureCount/failures`; gate the "Bulk Import" button with `can('Employee','create')`.
- Verify: `cd frontend && npx tsc --noEmit && npm run lint`; manual: each type's Template downloads a CSV; grep `token=` in the file → none.

### D9-4 — Tasks CSV export/import in TaskBoard
- Goal: expose both task CSV endpoints on the shared board (global and project scope).
- Files: `frontend/lib/api/tasks.ts`, `frontend/components/tasks/TaskBoard.tsx`.
- Depends: D9-1, D9-2. Parallel-safe with D9-5, D9-6, D9-7, D9-8 (different files) after D9-2 lands.
- Rules: add `exportCsv(params)` → `GET /tasks/export` with the **same `TaskListParams` already sent to the list** (`TaskBoard.tsx:313-323`); add `importCsv(file)` → multipart `POST /tasks/import`. Export gated by existing `canEdit/canCreate`-style checks: export = read (`ProjectTask.read` or project `tasks` view), import = create (`ProjectTask.create` or project `tasks` create). Import success refreshes the board queries. Note in the import dialog: exported `id` is ignored and re-import creates duplicates.
- Verify: `cd frontend && npx tsc --noEmit && npm run lint`; manual round-trip on a project: filter → Export → Import same file → summary shows created rows.

### D9-5 — Projects list CSV export
- Goal: expose `GET /projects/export` on the projects list with current filters applied client-side note.
- Files: `frontend/app/(main)/projects/page.tsx`.
- Depends: D9-1. Parallel-safe with D9-4, D9-6, D9-7.
- Rules: button gated on existing `canReadProjects`; filename fallback `projects_export.csv`; endpoint ignores page filters (server exports full scoped set, cap 5000) → button tooltip states "Exports all projects you can see (max 5,000)".
- Verify: `cd frontend && npx tsc --noEmit && npm run lint`.

### D9-6 — Timesheets: replace client-side CSV with `GET /timesheets/export`
- Goal: server export respects permission scope and list filters; delete the duplicated client CSV builder.
- Files: `frontend/app/(main)/hrms/timesheets/page.tsx`.
- Depends: D9-1. Parallel-safe with D9-4, D9-5, D9-7.
- Rules: keep the same filters the page sends to the list (`?status=` etc.); fallback filename `timesheets_export.csv`; remove the hand-rolled CSV builder/export handler (`timesheets/page.tsx:276-291`) entirely.
- Verify: `cd frontend && npx tsc --noEmit && npm run lint`.

### D9-7 — Roster CSV upload on HRMS Roster
- Goal: expose `POST /shift-rosters/upload` with template + result report.
- Files: `frontend/app/(main)/hrms/roster/page.tsx`, `frontend/lib/api/attendance.ts` (add `rostersApi.uploadCsv(file)`; missing per `okf/modules/hrms.md:30`).
- Depends: D9-2. Parallel-safe with D9-4, D9-5, D9-6.
- Rules: button gated on `can('ShiftRoster','update')`; template reuses `GET /bulk-import/templates/shift-roster` (columns `employeeId,date,shiftName` are accepted by the upload parser: employee by code/email, shift by id/name/code, `off`/`-` = clear); normalize `{imported, skipped, warnings}` into `ImportOutcome`; reload roster on success.
- Verify: `cd frontend && npx tsc --noEmit && npm run lint`; manual: upload a 2-row CSV → report shows imported/skipped and roster cells change.

### D9-8 — Attendance import surface
- Goal: attendance page gets its own Import entry (same endpoint as the employees modal) so the module is self-contained.
- Files: `frontend/app/(main)/hrms/attendance/page.tsx`.
- Depends: D9-2. Parallel-safe with D9-4…D9-7.
- Rules: `ImportDialog` with template `GET /bulk-import/templates/attendance` and upload `POST /bulk-import/attendance`; gated on `can('Attendance','create')`; refresh the attendance list on success.
- Verify: `cd frontend && npx tsc --noEmit && npm run lint`.

### D9-9 — Backend CSV/import hardening (no new endpoints)
- Goal: close the CSV-specific security and correctness gaps on the endpoints D9 touches.
- Files: `backend/src/utils/csv.ts` (new helper), `backend/src/controllers/task.controller.ts`, `project.controller.ts`, `timesheet.controller.ts`, `portal.controller.ts`, `backend/src/routes/bulk-import.routes.ts`, `backend/src/routes/shift-roster.routes.ts`, `backend/tests/unit/utils/csv.test.ts` (new).
- Depends: none (contract frozen). Parallel-safe with all frontend tasks.
- Required changes:
  1. `escapeCsvFormula(value)`: prefix `'` when a text cell starts with `=`, `+`, `-`, `@`, TAB or CR. Apply to all exported text cells (tasks, projects, timesheets, portal invoices). Numbers/dates are not escaped.
  2. UTF-8 BOM (`\uFEFF`) on every CSV response that lacks it: tasks, projects, timesheets, portal invoices, bulk-import templates.
  3. Importers strip a leading BOM from the file before Papa.parse (`task.controller.ts:1842`, `bulk-import.controller.ts:31,220,380`) and reject non-UTF-8 (NUL byte) with 400.
  4. RBAC on `bulk-import.routes.ts`: `checkPermission('Employee','create')` for employees template+import, `checkPermission('Attendance','create')` for attendance, `checkPermission('ShiftRoster','update')` for roster.
  5. `shift-roster.routes.ts` multer: add `limits: { fileSize: 5 * 1024 * 1024 }` and delete the temp file on multer/route error.
  6. Export truncation signal: when the 5000 cap is hit, set `X-Export-Truncated: true` on tasks/projects/timesheets responses; `ExportButton` (D9-1) toasts an info note when the header is present.
- Verify: `cd backend && npx tsc --noEmit && npm test -- --testPathPattern="(csv|roster-validator|role-guards)"`.

### D9-10 — QA gate (cross-module)
- Goal: prove the whole surface end-to-end.
- Files: none (verification only).
- Depends: D9-3…D9-9.
- Verify: `cd frontend && npm run build`; `cd backend && npm run build && npm test`; manual matrix: 3 bulk templates download, roster upload, tasks round-trip, projects export, timesheets export, portal invoices export contains BOM and escaped formula cell.

Dependency graph: `D9-1 → D9-2 → {D9-3, D9-4, D9-7, D9-8}`; `D9-1 → {D9-5, D9-6}`; `D9-9` independent; `D9-10` after all.
Parallel-safe pairs after D9-2: `(D9-3, D9-4, D9-5, D9-6, D9-7, D9-8, D9-9)` — no two share a file. Never run two devs on `frontend/lib/api/tasks.ts` (D9-4) or `frontend/lib/api/attendance.ts` (D9-7) simultaneously with another task touching them; no other task does.

---

## 5. Edge cases & security

**CSV injection (export).** Text cells beginning with `=`, `+`, `-`, `@`, TAB or CR are formulas in Excel/Sheets. Papa.unparse does not neutralize them; the portal export is hand-rolled. Escape centrally (D9-9). Never escape numbers (negative amounts stay numeric).

**Encoding.** Every CSV export is UTF-8 **with BOM** (Excel compatibility; already the convention at `accounting.controller.ts:267,351`). Every importer strips a leading BOM before parsing, else the first header becomes `\uFEFFemployeeId` and required-column checks fail. Only UTF-8 is accepted; NUL bytes → 400 "File must be UTF-8 CSV".

**File size/type.** Imports accept `.csv`/`text/csv` only (bank statement: pasted/read CSV text or JSON lines). Limits: 10MB (existing memory multer), roster upload 5MB (new), tasks import 1000 rows (existing), bank statement 5000 lines (existing). Client pre-checks size/type; server remains authoritative.

**Tenant scoping.** Every import/export filters by `companyId`/`clientId` from the authenticated actor; the UI may never send another tenant's ids. Bulk-import currently has no RBAC beyond `authenticate` (D9-9 adds it). Payroll compliance routes have no per-route RBAC (pre-existing; recorded, not expanded here).

**Partial failure semantics.** Imports commit row-by-row inside try/catch (tasks/employees) or upsert in one transaction (roster batch). The UI must state: successful rows are kept, failed rows are only listed; there is no automatic rollback and no automatic retry. Re-uploading the same file can duplicate rows where the backend has no dedupe (tasks has none; employees dedupes employeeId/email; attendance/roster upsert).

**Large exports.** Tasks/projects/timesheets are capped at 5000 rows silently. With D9-9's `X-Export-Truncated`, the UI informs the user to narrow filters. No streaming/pagination in v1.

**Auth for downloads.** Template and export downloads go through the axios client (Bearer). Token-in-URL is forbidden (logs/referer leak) and is the current bug being removed.

**Concurrency.** One upload at a time per dialog (pending state); double-click export guarded by `pending`. Two users importing the same file concurrently may create duplicates for tasks (documented, not solved here).

**Portal export shape.** The portal CSV is hand-built and only partially quoted; D9-9 escapes cells and adds BOM, but keeps the existing column order (`Invoice Number, Date, Project, Status, Total, Currency`) so the portal UI keeps working.

---

## 6. Acceptance criteria per task (QA gate)

| Task | Acceptance criteria (all testable) | Verify |
|---|---|---|
| D9-1 | `ExportButton` renders a labelled button, disables + `aria-busy` while pending, saves the blob using the `Content-Disposition` filename (fallback prop), toasts on error, never opens a new window; `download.ts` unit-usable helpers with no token handling. | `cd frontend && npx tsc --noEmit && npm run lint` |
| D9-2 | `ImportDialog` covers idle/uploading/done/error; rejects wrong type, oversize, non-UTF-8 with inline errors; template download uses the axios client (no URL token); result shows total/imported/failed and row errors; "Upload another" resets; dialog never auto-closes; keyboard-only user can pick a file. | `cd frontend && npx tsc --noEmit && npm run lint` |
| D9-3 | Template downloads return 200 CSV for all 3 types from the modal; no `token=` in source; import result shows counts + failures; Bulk Import hidden without `Employee.create`. | tsc + lint + manual template matrix |
| D9-4 | Export request carries the same filters as the list; file is `tasks_export.csv`; import shows per-row failures and refreshes the board; export hidden without read, import hidden without create. | tsc + lint + manual round-trip |
| D9-5 | Export button only when `canReadProjects`; downloads `projects_export.csv`; tooltip states 5000-row cap. | tsc + lint |
| D9-6 | No hand-rolled CSV builder remains in the page; export hits `/timesheets/export` with the page's filters; filename fallback correct; empty result downloads header-only file. | tsc + lint |
| D9-7 | Import button only with `ShiftRoster.update`; template download works; upload report shows imported/skipped/warnings; roster refreshes. | tsc + lint + manual CSV |
| D9-8 | Attendance import works from the attendance page; permission gate `Attendance.create`; list refreshes. | tsc + lint |
| D9-9 | Unit tests: formula cells escaped (`=`, `+`, `-`, `@`), numeric cells untouched, BOM present, BOM stripped on import, NUL rejected; bulk-import routes reject unauthorized roles; roster multer rejects >5MB and leaves no temp file. | `cd backend && npx tsc --noEmit && npm test -- --testPathPattern="(csv\|roster-validator\|role-guards)"` |
| D9-10 | Frontend and backend builds pass; full backend suite passes; manual matrix of §4 passes with no console errors; no regression in existing accounting/payroll/portal exports. | `cd frontend && npm run build && cd ../backend && npm run build && npm test` |
