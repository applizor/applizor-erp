# HRMS/Payroll Depth (D7) — Implementation Spec

Date: 2026-12-20
Owner: architect (spec only; no application code in this change)
Status: Contract frozen. Devs must not invent routes, fields, error codes, permission modules or journal references beyond this document. A spec gap means `BLOCKED` back to the orchestrator.
Related: `docs/audit/2026-12-18-improvement-task-list.md` (D7), `okf/modules/payroll.md`, `okf/modules/hrms.md`, `okf/modules/documents.md`, `okf/test-cases.md` (TC-PAY-*, TC-HRMS-*), `.agent/rules/ui-rules.md` (C5/C7), `docs/superpowers/specs/2026-12-19-helpdesk-upgrade.md` (format reference)

---

## 0. Verified current state (read from code, not assumed)

| What | Reality | Evidence |
|---|---|---|
| Loans / advances / arrears / bonus / Form-16 | **Nothing exists.** No `Loan`, `Advance`, `Arrears`, `Bonus` or `Form16` model, controller, route or page. The only "Loan" strings are a generic deduction label in tests; `LeaveType.confirmationBonus` is a leave-days field, not a payroll bonus. | `backend/prisma/schema.prisma` (grep: only `confirmationBonus` at :1357); repo-wide grep for `loan|advance|arrear|form16` |
| Payroll engine | `POST /payroll/process {month,year,departmentId?}` loops active employees with a structure, LOP-prorates earnings, computes statutory via the rule engine, adds TDS, upserts `Payroll` on `@@unique([employeeId,month,year])` inside one `$transaction`. | `backend/src/controllers/payroll.controller.ts:192-528` (upsert :443-485) |
| Statutory engine | DB `StatutoryRule` rows via `StatutoryRuleService.calculateAllDeductions`; `StatutoryConfig` booleans only enforce toggles. PF wage base = basic, others gross. | `backend/src/services/payroll.service.ts:140-254`; `okf/modules/payroll.md:52-57` |
| TDS | India: hardcoded FY 2025-26 slabs, standard deduction 75k (new) / 50k (old), old-regime investment cap 2L, 87A rebate, marginal relief, surcharge, 4% cess, YTD split across remaining months. Non-IN: seeded income-tax rules. | `backend/src/services/payroll.service.ts:415-656` |
| Payroll persistence | `Payroll` has `earningsBreakdown`, `deductionsBreakdown`, `employerBreakdown` JSON, `employerTotal`, `grossSalary`, `netSalary`, `status` (`draft|processed|paid`), `processedAt`. No loan/arrear/bonus columns. | `backend/prisma/schema.prisma:1503-1526` |
| GL posting | Two paths: per-row `POST /payroll/:id/approve` (journal `PAYROLL-{month}-{year}-{empCode}`) and bulk `POST /payroll/run/post-to-accounting` (journal `PAYROLL-{year}-{MM}`, payrolls → `paid`). Deduction lines are credited to the component's `ledgerAccountId`, else a statutory payable role, else Salaries Payable. Employer contributions Dr Employer Statutory Expense. | `backend/src/controllers/payroll.controller.ts:699-834`; `backend/src/services/payroll-accounting.service.ts:9-158` |
| Posting roles | `POSTING_ROLES` has cash, bank, debtor, creditor, salary_payable, tax output/input, sales, service_income, salary_expense, employer_statutory_expense, discount_allowed, pf/esi/pt/tds payable, expense_default, creditor_default. **No loan receivable or interest income role.** | `backend/src/services/posting-account.service.ts:9-66` |
| Journal idempotency | `JournalEntry @@unique([companyId, reference])` — references are the idempotency key. | `backend/prisma/schema.prisma:2212` |
| FnF today | Read-only statement from `PerformanceService.calculateFnF`: gratuity (≥5y, last **paid** gross × 15/26 × completed years), leave encashment (prior-year encashable balances, cap 30 days, wage = gross/30), `noticeRecovery` hardcoded 0. No persistence, approval, payment, journal or loan awareness. Endpoint `GET /api/performance/exit/:employeeId/fnf` under `Performance.read`. | `backend/src/services/performance.service.ts:53-125`; `backend/src/controllers/performance.controller.ts:156-170`; `backend/src/routes/performance.routes.ts:13` |
| Exit records | `ExitDetail` (employeeId unique, resignationDate, lastWorkingDay, reason, fnfStatus `pending|completed`, assetRecoveryStatus, clearanceDetails JSON). Two disconnected flows: self-service `/api/exit` with department clearances, and HR `/api/performance/exit` without clearances. | `backend/prisma/schema.prisma:2613-2627`; `backend/src/controllers/exit.controller.ts:53-74`; `okf/modules/hrms.md:63` |
| Tax declaration | `TaxDeclaration` (employee+FY unique, regime, status draft/submitted/approved/rejected, totalAmount) + `TaxInvestment` (section, componentName, declaredAmount, approvedAmount?, proofUrl, status). Employee submit rewrites all investments; HR approves per investment; declaration auto-approves when the last pending investment is reviewed. | `backend/prisma/schema.prisma:1605-1633`; `backend/src/controllers/tax-declaration.controller.ts:25-148` |
| Salary structure | 1-1 `EmployeeSalaryStructure` (`effectiveDate` exists, no history) + `EmployeeSalaryComponent` rows. Two CRUD paths with different semantics (POST in payroll.controller, PUT in salary-structure.controller). | `backend/prisma/schema.prisma:1635-1658`; `okf/modules/payroll.md:73` |
| PDF engine | `PDFService` HTML → Gotenberg Chromium, optional letterhead overlay; payslip generator at :1417; `generateGenericPDF(templateHtml, data)` supports `[BRACKET]` tokens. | `backend/src/services/pdf.service.ts:820-841, 927-990, 1417-1461` |
| Company/employee tax fields | `Company.tan` and `Company.pan` exist; `Employee.panNumber` exists. | `backend/prisma/schema.prisma:129-130,144,1249` |
| RBAC | `SYSTEM_MODULES` has `Payroll`, `SalaryComponent`, `SalaryStructure`, `Employee`, `Performance`; no `Loan` or `FnF`. Frontend union mirrors it. Five backend files carry the module list (role controller + 4 seed/scripts). | `backend/src/controllers/role.controller.ts:7-21`; `frontend/hooks/usePermission.ts:8-61` |
| Notifications | Event keys are a documented catalog with per-channel defaults (`payslip_ready` exists). | `backend/src/services/notification-preference.service.ts:20-79` |
| Audit | The Prisma extension writes `AuditLog` for every mutation when a company context is set (regardless of model), and auto-injects `companyId` on models that have that field. | `backend/src/prisma/client.ts:8-25, 165-199` |
| Payroll FE | 14 pages under `frontend/app/(main)/payroll/**`; shared primitives available: `Dialog`, `Pagination`, `EmptyState`, `ErrorState`, `MobileCardList`, `ExportButton`, `AccessDenied`, `PermissionGuard`; layout has 6 horizontal tabs. | `frontend/app/(main)/payroll/layout.tsx:10-17`; `frontend/components/ui/*` |
| Tests | Backend Jest (`npm test`), frontend `npm run lint` + `npm run build`. Existing payroll test suites: `tests/unit/services/payroll-*.test.ts`, `tests/unit/controllers/payroll-*.test.ts`. | `backend/package.json:17`; `frontend/package.json:10-12` |

---

## 1. Goal & non-goals

### Goal

Close the D7 payroll product gaps on top of the existing engine, without rewriting it:

1. **Loans & advances** with an amortization schedule, automatic payroll deduction, and GL (receivable + interest income).
2. **Arrears** from effective-dated salary revisions (the structure has no history today), consumed by payroll.
3. **Bonus** one-time earnings with a statutory-bonus calculator, consumed by payroll.
4. **FnF settlement calculator**: persist, approve, pay and post to GL, recovering active loans and pending arrears/bonus, replacing the read-only hardcoded statement for the new flow.
5. **Form-16** generation (India): Part A/Part B snapshots from payroll + approved declarations, PDF via the existing Gotenberg engine, issue + self-service download.

### Priority order (frozen) and rationale

| Order | Feature | Why this position |
|---|---|---|
| 1 | Loans/advances | Largest gap; needs the payroll deduction hook and new posting roles that the other features reuse. FnF recovery depends on it. |
| 2 | Arrears (revisions) | Requires a structure-history snapshot because `EmployeeSalaryStructure` is 1-1 with no history; shares the "adjustment consumed by payroll" mechanism with bonus. |
| 3 | Bonus | Smallest feature; reuses the arrears consumption mechanism and the statutory calculator style. |
| 4 | FnF calculator | Consumes 1–3 (loan outstanding, pending arrears/bonus, leave encashment, gratuity) plus the accounting posting pattern. Doing it earlier would mean rebuilding it. |
| 5 | Form-16 | Pure reporting over a full FY of TDS/payroll data; depends on extracting the TDS computation into a reusable pure function. Lowest risk, ships last. |

### Non-goals (explicitly out of this change)

- No loan interest *accrual* accounting, no perquisite valuation for interest-free loans, no loan write-off/waiver endpoint, no loan restructuring.
- No final-month salary proration inside FnF (run the normal payroll for the exit month; FnF covers terminal benefits, recoveries and pending adjustments).
- No statutory gratuity cap (₹20L) enforcement — matches today's engine; tracked as follow-up.
- No automatic TDS computation on FnF (TDS is a manual HR override field in v1).
- No Form-12, Form-24Q, 26AS reconciliation, or Form-16 bulk email/zip. Form-16 is download-only (HR + employee self-service for issued statements).
- No changes to the hardcoded TDS slabs (a FY-slab change is a separate change), no change to `StatutoryConfig` fields, no change to `PerformanceService.calculateFnF` (the old preview endpoint stays for backward compatibility).
- No new plan/module gating: all new routes live under the existing `payroll` plan module.
- No payslip layout changes (new breakdown lines render automatically), no salary-component CRUD changes beyond the reserved-label guard.
- No import/export CSV for loans/arrears/bonus/FnF.

---

## 2. Frozen cross-cutting decisions

**D7-D1 RBAC.** Add two modules: `Loan` and `FnF`. `Payroll` covers arrears, bonus and Form-16. No new plan module. Module list update points (all five backend files plus the frontend union): `backend/src/controllers/role.controller.ts`, `backend/src/prisma/seed.ts`, `backend/src/scripts/seed.ts`, `backend/src/scripts/seed_agent_roles.ts`, `backend/src/scripts/fix_admin_permissions.ts`, `frontend/hooks/usePermission.ts`.

**D7-D2 Tenant scoping.** Every new top-level model carries `companyId`. Every handler resolves the entity with `companyId: req.user.companyId` and returns **404** (not 403) on a cross-tenant id. `LoanInstallment` has no `companyId`; it is only ever read/written through an `EmployeeLoan` fetched with the company filter, or through a `Payroll` whose employee is company-filtered.

**D7-D3 Money.** Amounts are `Decimal(12,2)` in the DB. Services compute in integer paise and round half-up at each documented step; API JSON returns numbers with 2 decimals.

**D7-D4 Idempotency.** Every new journal uses a deterministic reference (unique per company):
`LOAN-DISBURSE-{loanId}`, `LOAN-SETTLE-{payrollId}`, `FNF-{employeeCode}-{settlementId}`, **new idempotent refs**; if the reference already exists the operation is treated as already done (loan settlement, FnF payment returns 409 to the caller).

**D7-D5 Payroll hook order (frozen).** Inside `processPayroll`, per employee:
1. Structure earnings (LOP-prorated as today) → `structureGross`, `earningsBreakdown`.
2. Statutory deductions computed on `structureGross` / basic as today (arrears/bonus are **not** PF/ESI wages in v1).
3. Positive arrears and bonus → earnings lines `Arrears`, `Bonus`.
4. Loan installments due ≤ period → deduction line `Loan EMI` (full amount, never capped).
5. Negative arrears → deduction line `Arrears Recovery`, capped so net ≥ 0 (FIFO, partial tracked).
6. TDS with `extraTaxableIncome` = positive arrears + taxable bonus + applied negative arrears; TDS capped at pre-TDS net.
7. `netSalary = gross − deductions`.
Warnings (`NEGATIVE_NET`, `TDS_CAPPED`, `ARREARS_PARTIAL`) are returned in the process response; they never abort the run.

**D7-D6 Claim-before-compute.** Because payroll can be reprocessed and runs can overlap, `processPayroll` writes the Payroll row in two steps inside the transaction: (a) provisional upsert/find to obtain the row id, (b) claim adjustments with conditional updates (`WHERE id = ? AND status = 'pending'`), (c) compute totals, (d) final update of the same row. Rows already linked to this payroll are re-included and their `adjustedAmount` reset. This makes reprocessing idempotent and concurrent runs single-claim.

**D7-D7 Settlement on paid.** When a Payroll becomes `paid` (per-row approve or bulk post), a shared `PayrollSettlementService.settlePayroll(payrollId, userId)` marks linked arrears/bonus `settled` and posts the loan-settlement journal. It is best-effort with a retry endpoint; failures leave rows `included` and are visible in the loans page.

**D7-D8 Reserved label.** `Loan EMI`, `Arrears`, `Arrears Recovery`, `Bonus` are reserved payroll line labels. Creating/renaming a `SalaryComponent` to one of them returns 400 `This name is reserved for automated payroll adjustments`.

**D7-D9 Notifications.** Add event keys `loan_status`, `fnf_settlement`, `form16_ready` to the catalog and both channel defaults.

**D7-D10 Fiscal year.** India FY string is `YYYY-YY` (Apr–Mar) derived from `Company.fiscalYearStartMonth/Day` via `utils/fiscal-year.ts`; Form-16 is India-only (company country code must resolve to `IN`, else 501, same pattern as the compliance export).

---

## 3. Data model (Prisma additions)

One additive migration: **`20261220090000_payroll_depth_d7`**. It creates seven tables, FKs and indexes; it changes no existing column or row (only back-relation fields, which are virtual) **except** one data fix required by §4.1 settlement: any pre-existing `SalaryComponent` named exactly `Loan EMI` is renamed to `Loan EMI (Legacy)`. Rollback: drop the seven tables (and their FKs) in reverse order; the rename is intentionally not reverted (the legacy component keeps working under its new name).

### 3.1 Loans

```prisma
model EmployeeLoan {
  id                   String    @id @default(uuid())
  companyId            String
  employeeId           String
  loanNumber           String                      // LOAN-{YYYY}-{NNNN}
  type                 String    @default("loan")  // loan | advance
  principal            Decimal   @db.Decimal(12, 2)
  annualRate           Decimal   @default(0) @db.Decimal(5, 2)
  tenureMonths         Int
  emiAmount            Decimal   @db.Decimal(12, 2)
  outstandingPrincipal Decimal   @db.Decimal(12, 2)
  disbursedOn          DateTime  @db.Date
  firstEmiMonth        Int
  firstEmiYear         Int
  status               String    @default("pending") // pending | active | closed | cancelled
  reason               String?
  bankAccountId        String?
  approvedById         String?
  approvedAt           DateTime?
  closedAt             DateTime?
  createdById          String?
  createdAt            DateTime  @default(now())
  updatedAt            DateTime  @updatedAt
  company              Company   @relation(fields: [companyId], references: [id], onDelete: Cascade)
  employee             Employee  @relation(fields: [employeeId], references: [id], onDelete: Cascade)
  installments         LoanInstallment[]

  @@unique([companyId, loanNumber])
  @@index([companyId, status])
  @@index([employeeId, status])
}

model LoanInstallment {
  id            String       @id @default(uuid())
  loanId        String
  installmentNo Int
  dueMonth      Int
  dueYear       Int
  principalDue  Decimal      @db.Decimal(12, 2)
  interestDue   Decimal      @db.Decimal(12, 2)
  totalDue      Decimal      @db.Decimal(12, 2)
  status        String       @default("pending") // pending | included | paid | settled
  payrollId     String?
  paidAt        DateTime?
  loan          EmployeeLoan @relation(fields: [loanId], references: [id], onDelete: Cascade)
  payroll       Payroll?     @relation(fields: [payrollId], references: [id], onDelete: SetNull)

  @@unique([loanId, installmentNo])
  @@index([dueYear, dueMonth, status])
  @@index([payrollId])
}
```

### 3.2 Revisions, arrears, bonus

```prisma
model SalaryRevision {
  id                   String    @id @default(uuid())
  companyId            String
  employeeId           String
  effectiveDate        DateTime  @db.Date
  previousCtc          Decimal?  @db.Decimal(12, 2)
  newCtc               Decimal   @db.Decimal(12, 2)
  previousMonthlyGross Decimal   @db.Decimal(12, 2)
  newMonthlyGross      Decimal   @db.Decimal(12, 2)
  templateId           String?
  status               String    @default("applied") // applied | cancelled
  notes                String?
  createdById          String?
  createdAt            DateTime  @default(now())
  updatedAt            DateTime  @updatedAt
  company              Company   @relation(fields: [companyId], references: [id], onDelete: Cascade)
  employee             Employee  @relation(fields: [employeeId], references: [id], onDelete: Cascade)
  arrears              Arrears[]

  @@index([companyId, employeeId, effectiveDate])
}

model Arrears {
  id             String          @id @default(uuid())
  companyId      String
  employeeId     String
  revisionId     String?
  month          Int
  year           Int
  amount         Decimal         @db.Decimal(12, 2) // signed: + earning, - recovery
  adjustedAmount Decimal         @default(0) @db.Decimal(12, 2)
  reason         String?
  status         String          @default("pending") // pending | included | settled | cancelled
  payrollId      String?
  createdById    String?
  createdAt      DateTime        @default(now())
  updatedAt      DateTime        @updatedAt
  company        Company         @relation(fields: [companyId], references: [id], onDelete: Cascade)
  employee       Employee        @relation(fields: [employeeId], references: [id], onDelete: Cascade)
  revision       SalaryRevision? @relation(fields: [revisionId], references: [id], onDelete: SetNull)
  payroll        Payroll?        @relation(fields: [payrollId], references: [id], onDelete: SetNull)

  @@unique([revisionId, month, year])
  @@index([companyId, status])
  @@index([employeeId, status])
}

model EmployeeBonus {
  id          String   @id @default(uuid())
  companyId   String
  employeeId  String
  type        String   @default("other") // statutory | performance | festival | referral | other
  amount      Decimal  @db.Decimal(12, 2)
  month       Int
  year        Int
  reason      String?
  taxable     Boolean  @default(true)
  status      String   @default("pending") // pending | included | settled | cancelled
  payrollId   String?
  createdById String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  company     Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)
  employee    Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)
  payroll     Payroll? @relation(fields: [payrollId], references: [id], onDelete: SetNull)

  @@index([companyId, status, year, month])
  @@index([employeeId, status])
}
```

### 3.3 FnF and Form-16

```prisma
model FnFSettlement {
  id              String      @id @default(uuid())
  companyId       String
  employeeId      String
  exitDetailId    String?
  lastWorkingDay  DateTime    @db.Date
  status          String      @default("draft") // draft | approved | paid | cancelled
  gratuity        Decimal     @default(0) @db.Decimal(12, 2)
  leaveEncashment Decimal     @default(0) @db.Decimal(12, 2)
  arrearsAmount   Decimal     @default(0) @db.Decimal(12, 2) // signed
  bonusAmount     Decimal     @default(0) @db.Decimal(12, 2)
  otherEarnings   Decimal     @default(0) @db.Decimal(12, 2)
  noticeRecovery  Decimal     @default(0) @db.Decimal(12, 2)
  loanRecovery    Decimal     @default(0) @db.Decimal(12, 2)
  tds             Decimal     @default(0) @db.Decimal(12, 2)
  otherDeductions Decimal     @default(0) @db.Decimal(12, 2)
  grossPayable    Decimal     @default(0) @db.Decimal(12, 2)
  totalDeductions Decimal     @default(0) @db.Decimal(12, 2)
  netPayable      Decimal     @default(0) @db.Decimal(12, 2)
  lines           Json?
  notes           String?
  journalEntryId  String?
  approvedById    String?
  approvedAt      DateTime?
  paidAt          DateTime?
  createdById     String?
  createdAt       DateTime    @default(now())
  updatedAt       DateTime    @updatedAt
  company         Company     @relation(fields: [companyId], references: [id], onDelete: Cascade)
  employee        Employee    @relation(fields: [employeeId], references: [id], onDelete: Cascade)
  exitDetail      ExitDetail? @relation(fields: [exitDetailId], references: [id], onDelete: SetNull)

  @@index([companyId, status])
  @@index([employeeId])
}

model Form16Statement {
  id             String   @id @default(uuid())
  companyId      String
  employeeId     String
  financialYear  String   // "2025-26"
  certificateNo  String?  // F16-2025-26-0001, assigned at issue
  regime         String   @default("new")
  status         String   @default("generated") // generated | issued
  grossSalary    Decimal  @db.Decimal(12, 2)
  totalTds       Decimal  @db.Decimal(12, 2)
  totalTax       Decimal  @db.Decimal(12, 2)
  partA          Json?
  partB          Json?
  generatedById  String?
  generatedAt    DateTime @default(now())
  issuedAt       DateTime?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  company        Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)
  employee       Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)

  @@unique([employeeId, financialYear])
  @@unique([companyId, certificateNo])
  @@index([companyId, financialYear])
}
```

### 3.4 Back-relations (no SQL)

- `Company`: `employeeLoans`, `salaryRevisions`, `arrears`, `employeeBonuses`, `fnfSettlements`, `form16Statements`.
- `Employee`: same six lists.
- `Payroll`: `loanInstallments LoanInstallment[]`, `arrears Arrears[]`, `bonuses EmployeeBonus[]`.
- `ExitDetail`: `fnfSettlements FnFSettlement[]`.

---

## 4. Feature contracts

All routes are mounted under `/api/payroll*`. Routers mounted at a sub-path (`/loans`, `/fnf`, `/form16`) apply `authenticate` + `requireModule('payroll')` at router level exactly like `payroll.routes.ts`. The adjustment router shares the `/api/payroll` base and is mounted **after** `payroll.routes` with per-route `authenticate` + `requireModule('payroll')` (no `router.use`) so unrelated payroll requests are not double-processed; `payroll.routes` has no single-segment `/:id` route, so `/arrears`, `/revisions`, `/bonuses` cannot be shadowed. Permission checks are per handler via `PermissionService`. List endpoints are paginated with `?page=1&limit=20` (max 100) and return `{ data, pagination: { page, limit, total, totalPages } }`. Error body is `{ error: string }` (plus optional detail fields). Cross-tenant ids return 404.

### 4.1 Loans & advances

Router `payroll-loan.routes.ts` mounted at `/api/payroll/loans` **before** `payroll.routes`.

| Method | Route | Permission | Purpose |
|---|---|---|---|
| POST | `/` | `Loan.create` | Create pending loan |
| GET | `/` | `Loan.read` | List (filters: `status`, `type`, `employeeId`, `q`, page/limit) |
| GET | `/mine` | authenticated (self via `userId`) | Own loans + schedules |
| GET | `/:id` | `Loan.read` | Detail + installments |
| POST | `/:id/approve` | `Loan.update` | Approve → schedule + disbursement journal |
| POST | `/:id/cancel` | `Loan.update` | Cancel a `pending` loan |
| POST | `/settle` | `Loan.update` | Retry settlement for `{ month, year }` |

Static routes (`/mine`, `/settle`) must be registered before `/:id`.

**Create validation** (`400` with the exact message):
- `employeeId` must be an employee of the company (`404 Employee not found`) and `status !== 'inactive'` (`400 Employee is inactive`).
- `type` ∈ `loan|advance`; `principal` > 0 with ≤ 2 decimals; `tenureMonths` integer 1–60; `annualRate` 0–36 and **0 for `advance`** (`400 Advances cannot carry interest`).
- `disbursedOn` required date, not more than 1 month in the future.
- `firstEmiMonth` 1–12, `firstEmiYear` 2000–2100, and `(firstEmiYear, firstEmiMonth) > (disbursedOn year, month)` (`400 First EMI month must be after the disbursement month`).
- `reason` ≤ 500 chars. `bankAccountId`, if sent, must be a `LedgerAccount` of the company (`404 Bank account not found`).

**Loan number**: `LOAN-{YYYY}-{NNNN}` (disbursement year, 4-digit per company+year counter) generated in the create transaction; `@@unique([companyId, loanNumber])` is the final guard, retried once on `P2002`.

**Approve** (`pending` only, else `409 Loan is not pending`): one transaction generates the schedule, sets `status=active`, `approvedById/At`, and posts the disbursement journal `Dr LOAN_RECEIVABLE principal / Cr BANK principal` (bank from `bankAccountId` or the BANK posting role), reference `LOAN-DISBURSE-{loanId}`, description `Loan disbursement {loanNumber} - {employeeName}`. If the journal fails, the whole approval rolls back. Emits `loan_status` notification to the employee's user.

**Cancel**: only `pending` → `cancelled` (optional body `{ reason }` ≤ 500 chars stored in `reason`; no journal). Active loans can never be cancelled (disbursement is already posted); they close by repayment or FnF. `409 Only pending loans can be cancelled`.

**EMI calculation (frozen)**:
- Monthly rate `r = annualRate / 12 / 100`; `P = principal`, `n = tenureMonths`.
- `r = 0` → `EMI = round2(P / n)`.
- Else `EMI = round2(P × r × (1+r)^n / ((1+r)^n − 1))`.
- Schedule for `i = 1..n`: `interest = round2(outstanding × r)`; `principal = min(round2(EMI − interest), outstanding)`; `total = principal + interest`; `outstanding -= principal`. The last installment is `principal = remaining outstanding` and `total = principal + interest` so the balance always clears exactly (no overpayment by rounding).
- `dueMonth/dueYear` advance one month per installment from `firstEmiMonth/firstEmiYear`.

**Payroll deduction**: at process, installments with `(dueYear, dueMonth) <= (payroll year, month)` and `status = pending` (or already `included` to this payroll) are claimed (§2 D7-D6) and their `totalDue` summed into `deductionsBreakdown['Loan EMI']`. The line is added even if no `SalaryComponent` exists. The label is reserved (§2 D7-D8).

**Settlement** (`PayrollSettlementService`, hook in §4.6): for `included` installments of a `paid` payroll, if `LOAN-SETTLE-{payrollId}` does not exist, one transaction posts `Dr SALARY_PAYABLE ΣtotalDue / Cr LOAN_RECEIVABLE ΣprincipalDue / Cr INTEREST_INCOME ΣinterestDue` (interest line omitted when 0), marks installments `paid`, decrements each loan's `outstandingPrincipal` by its principal sum (clamped at 0), and closes loans that reach 0. If a loan is not `active` (closed by FnF), its installments are skipped. This clearing assumes the payroll posting credited the `Loan EMI` deduction to Salaries Payable; to keep that true, migration `20261220090000_payroll_depth_d7` renames any pre-existing `SalaryComponent` named exactly `Loan EMI` to `Loan EMI (Legacy)` (data fix, no behavior change for that component).

**Frontend** `/payroll/loans`: see §6.

### 4.2 Arrears (salary revisions)

Routes in `payroll-adjustment.routes.ts` (mounted at `/api/payroll` in task D7-T12; static paths only, no `/:id` conflicts):

| Method | Route | Permission | Purpose |
|---|---|---|---|
| POST | `/revisions` | `Payroll.update` | Apply an effective-dated structure change + generate arrears |
| GET | `/revisions` | `Payroll.read` | List revisions (filters employeeId, status, page/limit) |
| GET | `/revisions/:id` | `Payroll.read` | Detail + generated arrears |
| GET | `/arrears` | `Payroll.read` | List arrears (employeeId, status, year, page/limit) |
| POST | `/arrears` | `Payroll.update` | Manual arrear |
| POST | `/arrears/:id/cancel` | `Payroll.update` | Cancel when `pending` |

**Revision body**: `{ employeeId, effectiveDate, ctc, netSalary, templateId?, components?: [{ componentId, monthlyAmount }], notes? }`. Exactly one of `templateId` or `components` is required (`400 Provide templateId or components`). When `templateId` is sent, the component amounts are computed by `PayrollService.calculateStructureFromTemplate(companyId, templateId, ctc)`.

**Revision transaction (frozen)**:
1. Employee of company (`404`), `effectiveDate` required.
2. Snapshot old structure: `previousCtc = structure.ctc`, `previousMonthlyGross = Σ monthlyAmount of earning components` (0 if no structure).
3. Compute the new component amounts and `newMonthlyGross` (Σ earnings).
4. Apply the structure via the shared helper extracted in task D7-T06 (same behavior as the existing structure upsert: replace components, sync `Employee.salary = ctc`, keep `effectiveDate`).
5. Create `SalaryRevision { status: 'applied' }`.
6. Generate arrears for every existing `Payroll` row of the employee with period ≥ effectiveDate month and period ≤ the latest processed month (query rows with status `processed|paid`). For each row: `ratio = previousMonthlyGross > 0 ? clamp(grossSalary / previousMonthlyGross, 0, 1) : 0`; `amount = round2(newMonthlyGross × ratio − grossSalary)`; skip when `|amount| < 0.01`; insert `Arrears { revisionId, month, year, amount, reason: 'Salary revision effective {YYYY-MM-DD}' }` (`@@unique([revisionId, month, year])`).
7. Response `{ revision, arrearsCreated, totalArrears }`.

Documented limitation: the ratio derivation uses the pre-revision structure gross; if two revisions are recorded before the next payroll run, ratios cap at 1 (never inflate).

**Manual arrear**: `{ employeeId, month, year, amount (signed, ≠0), reason }`; same model, `revisionId = null`.

**Payroll consumption** (§2 D7-D5): positive amount → `Arrears` earning; negative → `Arrears Recovery` deduction capped so net ≥ 0. `adjustedAmount` accumulates partial recoveries; when `|amount| − adjustedAmount` reaches 0 the row becomes `included` with `payrollId`; otherwise it stays `pending` with the accumulated `adjustedAmount` and the process response reports `ARREARS_PARTIAL`.

**Cancel**: `pending` only (`409 Arrears already included in payroll`); sets `cancelled`.

**Settlement on paid**: `included` rows linked to the payroll become `settled`.

### 4.3 Bonus

Routes in the same `payroll-adjustment.routes.ts` (mounted in task D7-T12):

| Method | Route | Permission | Purpose |
|---|---|---|---|
| GET | `/bonuses` | `Payroll.read` | List (employeeId, status, year, type, page/limit) |
| POST | `/bonuses` | `Payroll.update` | Create bonus |
| POST | `/bonuses/statutory-preview` | `Payroll.read` | Statutory bonus suggestion |
| POST | `/bonuses/:id/cancel` | `Payroll.update` | Cancel when pending |

**Create**: `{ employeeId, type, amount > 0, month, year, reason?, taxable? = true }`. Employee of company; one payroll period; amount ≤ 2 decimals. No unique constraint (multiple bonuses per month are legitimate).

**Statutory preview**: `{ employeeId, financialYear, rate? = 8.33, wageCeiling? = 21000 }`. `rate` must be 8.33–20 (`400 Bonus rate must be between 8.33 and 20`). Reads the employee's `processed|paid` payroll rows in the FY; a month is eligible when `grossSalary <= wageCeiling`; returns `{ eligible, rate, eligibleMonths, eligibleBasic, suggestedAmount }` where `suggestedAmount = round2(eligibleBasic × rate / 100)`. It is a suggestion only: nothing is persisted and HR must save it as a bonus entry (`type='statutory'`).

**Payroll consumption**: positive bonus → earnings line `Bonus`; `taxable` bonuses feed `extraTaxableIncome`. Same claim/settle lifecycle as arrears (`pending → included → settled`, `cancel` only when pending).

### 4.4 FnF settlement

Router `payroll-fnf.routes.ts` mounted at `/api/payroll/fnf` before `payroll.routes`.

| Method | Route | Permission | Purpose |
|---|---|---|---|
| POST | `/preview` | `FnF.read` | Compute without persisting |
| POST | `/` | `FnF.create` | Persist a draft snapshot |
| GET | `/` | `FnF.read` | List (status, year, employeeId, page/limit) |
| GET | `/:id` | `FnF.read` | Detail |
| PATCH | `/:id` | `FnF.update` | Overrides on `draft` |
| POST | `/:id/approve` | `FnF.update` | `draft → approved` |
| POST | `/:id/pay` | `FnF.update` + `Accounting.update` | Journal + `paid` + exit closure |
| POST | `/:id/cancel` | `FnF.update` | `draft|approved → cancelled` |
| GET | `/:id/pdf` | `FnF.read` | Statement PDF |

`/preview` is registered before `/:id`.

**Preconditions** (create/approve/pay; preview returns them as warnings):
- Employee of company; `ExitDetail` exists (`400 No exit record for this employee`) or `lastWorkingDay` provided for preview only.
- No `Payroll` row for the employee with `status='processed'` and period ≤ last working day month (`409 Post or disburse pending payrolls first: {month}/{year}, …`).
- No unsettled loan installments linked to a `paid` payroll (`409 Run loan settlement first (POST /payroll/loans/settle)`).
- At most one non-cancelled settlement per employee (`409 An active FnF settlement already exists`).

**Computation (frozen, each line rounded to 2dp)**:
- `lastGross` = latest `paid` payroll gross, else `Employee.salary`, else 0.
- `tenureYears = PerformanceService.completedYears(dateOfJoining, lastWorkingDay)` (reused).
- `gratuity = tenureYears >= 5 ? floor(lastGross × 15/26 × tenureYears) : 0`.
- `leaveEncashment` = same rule as today: encashable leave balances of years **before** the exit year, `dailyWage = lastGross/30`, cap 30 days, floor.
- `arrearsAmount` = Σ (`amount − adjustedAmount`) of `pending` arrears with period ≤ LWD month (signed).
- `bonusAmount` = Σ `pending` bonus amounts with period ≤ LWD month.
- `otherEarnings`, `tds`, `otherDeductions` = manual (default 0).
- `noticeRecovery` suggested = `max(0, 30 − daysBetween(resignationDate, lastWorkingDay)) × lastGross/30`, floor, editable.
- `loanRecovery` = Σ `outstandingPrincipal` of `active` loans, **not editable**.
- `grossPayable = gratuity + leaveEncashment + max(0, arrearsAmount) + bonusAmount + otherEarnings`.
- `totalDeductions = noticeRecovery + loanRecovery + tds + otherDeductions + max(0, −arrearsAmount)`.
- `netPayable = grossPayable − totalDeductions`; `approve`/`pay` require ≥ 0 (`400 Net payable is negative; adjust deductions`).
- `lines` JSON stores the itemized snapshot including arrears/bonus ids recovered.

**Pay** (status `approved`, else `409`):
- Clearance rule: if `ExitDetail.clearanceDetails` is non-null, all four departments must be `cleared` (`409 Exit clearances are pending`).
- One transaction: journal `FNF-{employeeCode}-{settlementId}`, date = payment date, description `Full & Final Settlement - {employeeName}`:
  - `Dr SALARY_EXPENSE` = `grossPayable − noticeRecovery − otherDeductions`
  - `Cr TDS_PAYABLE` = tds (omit if 0)
  - `Cr LOAN_RECEIVABLE` = loanRecovery (omit if 0)
  - `Cr BANK` = netPayable (omit if 0; `bankAccountId` optional, company-validated)
  - Lines are omitted when 0; the journal must balance by construction (the equation above).
- Then: settlement `paid` + `paidAt` + `journalEntryId`; active loans → `closed` with remaining installments `settled`; pending arrears/bonus of the employee → `settled`; `ExitDetail.fnfStatus = 'completed'`; employee `status='inactive'`, `exitDate = lastWorkingDay`.
- Existing reference → `409 FnF already paid`.
- Emits `fnf_settlement` notification.

**PDF**: `FnFStatement` HTML (company header, employee block, earnings/deductions table, net payable amount, notes, signature line) rendered through `PDFService.generateGenericPDF`; no letterhead overlay in v1.

The legacy `GET /api/performance/exit/:employeeId/fnf` stays untouched (backward compatibility) and is marked deprecated in comments.

### 4.5 Form-16 (India)

Router `payroll-tax-forms.routes.ts` mounted at `/api/payroll/form16` before `payroll.routes`.

| Method | Route | Permission | Purpose |
|---|---|---|---|
| GET | `/` | `Payroll.read` | List statements for `?financialYear=` (default current FY), paginated |
| GET | `/preflight` | `Payroll.read` | Missing-data report for an FY |
| POST | `/generate` | `Payroll.update` | Generate/refresh snapshots `{ financialYear, employeeIds? }` |
| GET | `/mine` | authenticated self | Own statements |
| GET | `/mine/:financialYear/pdf` | authenticated self | Download **issued** statement |
| GET | `/:employeeId/:financialYear` | `Payroll.read` | Snapshot JSON |
| GET | `/:employeeId/:financialYear/pdf` | `Payroll.read` | PDF (generated or issued) |
| POST | `/:employeeId/:financialYear/issue` | `Payroll.update` | Assign certificate number + lock |

`/mine` and `/preflight` must be registered before `/:employeeId/:financialYear`.

**Country gate**: resolve the company country code (`StatutoryRuleService.getCountryForCompany` + `Country.code`, `IN` when null, mirroring the payroll controller). Not `IN` → `501 Form-16 is only available for Indian payroll`.

**Generate**:
- Validate `financialYear` against `/^\d{4}-\d{2}$/` and consecutive years (`400 Invalid financial year`).
- Employee set: provided `employeeIds` (each must be company employee, `404`) or all employees with at least one `processed|paid` Payroll row in the FY.
- Skip with a reason (returned in `skipped`): `issued` (snapshot locked), `no_payroll`.
- Upsert `Form16Statement` (unique employee+FY) with `status='generated'`, snapshot JSON, `grossSalary = Σ grossSalary`, `totalTds = Σ TDS lines`, `totalTax` from the computation.
- Response `{ generated, skipped: [{ employeeId, employeeCode, reason }] }`.

**Data mapping (frozen)**:
- Part A: `employerName/legalName`, `employerAddress` (Company address fields joined), `employerTan` (`Company.tan`), `employerPan` (`Company.pan`), `employeeName`, `employeePan` (`Employee.panNumber`), `employeeAddress` (`permanentAddress || currentAddress`), `employeeCode`, `designation` (`position.title`), `financialYear`, `assessmentYear` (`start+1` + `-` + `(start+2)%100`), `quarters[Q1..Q4]` = TDS totals per quarter (months 4-6, 7-9, 10-12, 1-3) using the shared tax-label helper, `totalTds`.
- Part B: `regime` (approved declaration of the FY, else `new`), `salary17_1 = grossSalary`, `perquisites17_2 = 0`, `profitsInLieu17_3 = 0`, `standardDeduction` (75 000 new / 50 000 old), `investmentsDeclared` (Σ approved `TaxInvestment.approvedAmount`), `investmentsConsidered = regime === 'old' ? min(investmentsDeclared, 200000) : 0`, `taxableIncome`, `taxBeforeRebate`, `rebate87A`, `surchargeRate`, `surcharge`, `cess`, `totalTax`, `tdsDeducted`, `balancePayable = max(0, totalTax − tdsDeducted)`.
- Part B is **the same math the TDS engine used** (via the extracted pure function from task D7-T08), not an independent statutory recomputation. HRA/10(13A) etc. are reported as declared, with the same 2L aggregate cap the engine applies. This is stated on the PDF footer.

**Preflight** response shape mirrors `CompliancePreflightResult`: `{ country: 'IN', formType: 'form16', companyMissing: ['tan','pan',…], employees: [{ id, name, missing: ['pan','approvedDeclaration','noPayroll'] }] }`.

**Issue**: `generated` only (`409 Statement already issued`), assigns `certificateNo = F16-{financialYear}-{NNNN}` (per company+FY, 4-digit, transactional counter + `P2002` retry max 3), sets `issued`/`issuedAt`, emits `form16_ready`. Issued snapshots are immutable (regenerate skips).

**PDF**: two-page HTML (Part A, Part B) built by the Form-16 service and rendered through `PDFService.generateGenericPDF`; no letterhead; company pdf margins respected via the HTML template's `@page`.

**Self-service**: `mine` lists statements (all statuses, with `downloadable = status === 'issued'`); the PDF route returns `404 Form-16 for {FY} has not been issued yet` unless issued.

### 4.6 Payroll engine & posting integration (the shared hook)

Edits in `payroll.controller.ts` (`processPayroll`, `approvePayroll`), `payroll-accounting.service.ts` (bulk post), plus new `payroll-settlement.service.ts`:

1. **Hoist** (outside the transaction, following the existing F15 pattern): installments due per employee, pending/included arrears and bonuses per employee, grouped in `Map`s.
2. **Per employee inside the transaction**, in the frozen order §2 D7-D5:
   - provisional upsert/find to obtain the payroll row id (a draft row with zero totals is created only if the period has none);
   - claim adjustments (`updateMany WHERE id AND status='pending'` → `payrollId`, status `included`; already-linked rows are reset `adjustedAmount = 0` and re-included);
   - compute earnings/statutory/arrears/bonus/loans/negative-arrears cap/TDS (with `extraTaxableIncome`)/net;
   - final `tx.payroll.update` of the same row with the computed fields + `status:'processed'`.
3. Negative-arrears cap: `available = max(0, gross − nonTdsDeductions)`; apply FIFO; leftover stays `pending` with `adjustedAmount`.
4. TDS cap: `tds = min(calculated, max(0, gross − deductionsBeforeTds))`; warning `TDS_CAPPED` when reduced.
5. Response adds `adjustments: { loanInstallments, arrearsIncluded, arrearsPartial, bonusesIncluded }` and `warnings: [{ employeeId, code, message }]`.
6. **Settlement**: after the journal is created and the Payroll row is `paid` in `approvePayroll`, and for each payroll in `postPayrollToAccounting` after `updateMany`, call `PayrollSettlementService.settlePayroll(id, userId)` in a try/catch that logs failures (retry endpoint exists). It marks linked arrears/bonus `settled` and runs the loan settlement (§4.1).
7. `POST /payroll/loans/settle { month, year }` finds `paid` payrolls of the month with unsettled adjustments and re-runs settlement; returns `{ settled, skipped, errors }`.

---

## 5. Calculation rules summary (single place to check)

| Rule | Frozen value |
|---|---|
| EMI | Reducing balance, monthly rate `annualRate/12/100`, standard annuity formula, last installment clears the balance exactly, 2dp half-up |
| Advance | Interest must be 0 |
| Interest income | Recognized at settlement (`Cr INTEREST_INCOME`), not accrued monthly |
| Arrears per month | `round2(newMonthlyGross × clamp(grossPaid/oldMonthlyGross,0,1) − grossPaid)` |
| Negative arrears | Deduction capped at available net; partial tracked via `adjustedAmount` |
| Bonus statutory suggestion | `round2(Σ eligible basic × rate/100)`, rate 8.33–20, eligibility `gross ≤ wageCeiling` (default 21 000) |
| Gratuity | Existing: ≥5 completed years, `floor(lastGross × 15/26 × years)` |
| Leave encashment | Existing: prior-year encashable balances, 30-day cap, `lastGross/30` |
| Notice recovery | `floor(max(0, 30 − noticeServedDays) × lastGross/30)`, editable |
| FnF loan recovery | Σ active loans `outstandingPrincipal`, not editable |
| FnF posting | `Dr Salary Expense (G − notice − other) / Cr TDS / Cr Loan Receivable / Cr Bank net` |
| Form-16 Part B | Reproduces the TDS engine via the extracted pure function; not a legal recomputation |

---

## 6. Frontend contract (C5/C7)

C5 = shared `EmptyState`/`ErrorState` + retry pattern. C7 = responsive table → mobile card standard. Use `ent-*` classes, `PageHeader`, `Dialog`, `useToast`, `useConfirm`, `PermissionGuard`, `AccessDenied`, Liquid Glass themes (no hardcoded colors; the non-glass branch must stay identical to the default theme). No horizontal page overflow at 320 px.

### 6.1 `/payroll/loans` (new)
- Denied: `<AccessDenied />` when `!can('Loan','read')` before any data render.
- Filters: status, type, employee search. Create button gated by `can('Loan','create')`.
- Table: Loan #, Employee, Type, Principal, Outstanding, EMI, Status badge, Actions (View; Approve/Cancel when `can('Loan','update')`).
- States: skeleton rows, `EmptyState` ("No loans yet", action "New Loan" when allowed), `ErrorState` with Retry, mobile `MobileCardList` with the same actions.
- Create dialog fields per §4.1 validation; server `error` shown in the dialog.
- Detail dialog: summary, schedule table (No, Due, Principal, Interest, Total, Status, Payroll ref), Approve/Cancel, journal reference after approval.

### 6.2 `/payroll/adjustments` (new)
- Two tabs: **Arrears**, **Bonuses**; permission `Payroll.read/update`.
- Arrears tab: revision section ("New Revision" dialog: employee, effective date, template, CTC, notes) + arrears table (Employee, Period, Amount, Adjusted, Status, Payroll ref) with Cancel action; "Manual Arrear" dialog.
- Bonus tab: table (Employee, Type, Amount, Period, Taxable, Status) + "New Bonus" dialog with "Calculate statutory" button that fills the amount from the preview endpoint.
- C5 states per tab; C7 mobile cards; no dead controls.

### 6.3 `/payroll/fnf` and `/payroll/fnf/[id]` (new)
- List: filters (status, year, search), "New Settlement" dialog (employee → preview lines → save draft), table (Employee, LWD, Net payable, Status), C5/C7.
- Detail: summary cards, lines table, overrides form (draft only), Approve, Pay dialog (payment date, optional bank account), Cancel, Download PDF. Errors surfaced from the API (409 reasons).

### 6.4 `/payroll/form16` (new)
- FY selector (default current), "Preflight" dialog (same pattern as the payroll run page preflight), "Generate" button with progress toast, table (Employee, PAN, Gross, TDS, Status, Certificate No, actions Download PDF / Issue).
- Denied when `!can('Payroll','read')`; Generate/Issue gated by `can('Payroll','update')`.

### 6.5 `/payroll/my-payslips` (extend)
- Tabs: Payslips (existing), **Loans** (`GET /payroll/loans/mine` cards with outstanding/EMI and expandable schedule), **Tax Documents** (`GET /payroll/form16/mine` rows; download only when issued).

### 6.6 `frontend/app/(main)/payroll/layout.tsx` (extend)
- Add tabs: Adjustments (`/payroll/adjustments`), Loans (`/payroll/loans`), FnF (`/payroll/fnf`), Tax Forms (`/payroll/form16`).
- `/hrms/exit` gets an "Open FnF settlement" link to `/payroll/fnf?employeeId={id}` (existing preview stays).

---

## 7. Security, tenant scoping & audit

- Every handler resolves the employee/loan/settlement with `companyId: req.user.companyId`; cross-tenant ids → 404. No raw id reads without the company filter (including `LoanInstallment` via its loan).
- Self endpoints derive the employee from `req.userId`; no employee means `[]` (mine) or 404 (PDF).
- Role checks use `PermissionService.hasBasicPermission` (mutations) and `getPermissionScope` (lists) for `Loan`, `FnF`, `Payroll` exactly as described per endpoint.
- Journal posting validates `bankAccountId` belongs to the company (fixes the pattern where disburse reads `ledgerAccount.findUnique` without a company filter; new code must not copy that).
- All new top-level models carry `companyId`, so the Prisma extension auto-injects tenant filters and writes `AuditLog` entries for mutations. `LoanInstallment` mutations happen inside loan operations (audited through the parent request context).
- Money inputs are validated (finite, positive where required, ≤ 2 decimals); JSON overrides (`lines`, `partA/B`) are server-generated only.
- No secrets or PII beyond existing PAN/TAN fields; Form-16 PDF is auth-gated (self only when issued).

---

## 8. Task graph (atomic sub-tasks)

Order by dependency. Tasks in the same phase with no dependency between them may run in parallel (different files only). Every task ends with the verification command shown. Until D7-T12 wires the real server mounts, route tests mount the new router on a test Express app; T12 verifies the actual `/api/payroll*` mount order.

### Phase 1 — Foundations (parallel)

| ID | Goal | Files in scope | Depends | Acceptance | Verify |
|---|---|---|---|---|---|
| **D7-T01** | Register `Loan` and `FnF` RBAC modules | `backend/src/controllers/role.controller.ts`, `backend/src/prisma/seed.ts`, `backend/src/scripts/seed.ts`, `backend/src/scripts/seed_agent_roles.ts`, `backend/src/scripts/fix_admin_permissions.ts`, `frontend/hooks/usePermission.ts` | — | `'Loan'` and `'FnF'` present in all six lists; Role API returns them; frontend union compiles; admin seeds grant full access | `cd backend && npx tsc --noEmit && cd ../frontend && npm run lint` |
| **D7-T02** | Add loan posting roles | `backend/src/services/posting-account.service.ts`, `backend/tests/unit/services/posting-account.service.test.ts` | — | `LOAN_RECEIVABLE` (legacy `1250 Employee Loans Receivable`, asset) and `INTEREST_INCOME` (legacy `4200 Interest Income`, income) resolve through `getPostingAccount`; existing assertions unchanged | `cd backend && npx jest tests/unit/services/posting-account.service.test.ts` |
| **D7-T03** | Add notification event keys | `backend/src/services/notification-preference.service.ts`, `backend/tests/unit/notifications/notification-preferences.test.ts` | — | Keys `loan_status`, `fnf_settlement`, `form16_ready` in the catalog and both channel defaults; unknown keys still ignored | `cd backend && npx jest tests/unit/notifications/notification-preferences.test.ts` |
| **D7-T04** | Prisma schema + migration | `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261220090000_payroll_depth_d7/migration.sql`, `backend/tests/unit/schema/d7-payroll-depth-schema.test.ts` (new) | — | All seven models + back-relations per §3; migration creates tables/indexes/FKs and renames an existing `SalaryComponent` named exactly `Loan EMI` to `Loan EMI (Legacy)`; `prisma validate` passes; schema test asserts the models/fields/indexes via the DMMF or schema text | `cd backend && npx prisma validate && npx prisma generate && npx jest tests/unit/schema/d7-payroll-depth-schema.test.ts` |

### Phase 2 — Core services (parallel after T04)

| ID | Goal | Files in scope | Depends | Acceptance | Verify |
|---|---|---|---|---|---|
| **D7-T05** | Loan service + API | `backend/src/services/loan.service.ts` (new), `backend/src/controllers/payroll-loan.controller.ts` (new), `backend/src/routes/payroll-loan.routes.ts` (new), `backend/tests/unit/services/loan.service.test.ts` (new), `backend/tests/unit/controllers/payroll-loan-routes.test.ts` (new) | T01, T02, T04 | §4.1 except `/settle` (added by T09): schedule math (0% and reducing balance, last installment clears), validation messages, approve tx + disbursement journal reference, cancel rules, company scoping, `/mine` | `cd backend && npx jest tests/unit/services/loan.service.test.ts tests/unit/controllers/payroll-loan-routes.test.ts` |
| **D7-T06** | Extract structure-upsert helper | `backend/src/services/salary-structure.service.ts` (new), `backend/src/controllers/payroll.controller.ts`, `backend/src/controllers/salary-structure.controller.ts`, `backend/tests/unit/services/salary-structure.service.test.ts` (new) | T04 | Both existing structure endpoints keep their current behavior (replace components, sync `Employee.salary`); new helper unit-tested; `payroll-process-b2a` suite still passes | `cd backend && npx jest tests/unit/services/salary-structure.service.test.ts tests/unit/controllers/payroll-process-b2a.test.ts` |
| **D7-T08** | Extract TDS breakdown | `backend/src/services/payroll.service.ts`, `backend/tests/unit/services/payroll-tds.test.ts` | T04 | Pure exported function returns `{ taxableIncome, taxBeforeRebate, rebate, surchargeRate, surcharge, cess, totalTax }`; `calculateIndiaTDS` delegates to it with identical results (existing tests unchanged + new cases); export a `sumTaxFromBreakdown(breakdown)` helper reusing the YTD label pattern | `cd backend && npx jest tests/unit/services/payroll-tds.test.ts` |

### Phase 3

| ID | Goal | Files in scope | Depends | Acceptance | Verify |
|---|---|---|---|---|---|
| **D7-T07** | Revisions, arrears & bonus service + API | `backend/src/services/payroll-adjustment.service.ts` (new), `backend/src/controllers/payroll-adjustment.controller.ts` (new), `backend/src/routes/payroll-adjustment.routes.ts` (new), `backend/src/controllers/salary-component.controller.ts`, `backend/tests/unit/services/payroll-adjustments.test.ts` (new) | T06 | §4.2 + §4.3 endpoints (adjustment router is mounted in T12), revision transaction idempotent (`@@unique`), ratio clamp, manual arrear, bonus preview math, cancel rules, company scoping, reserved-label guard (`Loan EMI`, `Arrears`, `Arrears Recovery`, `Bonus` → 400) | `cd backend && npx jest tests/unit/services/payroll-adjustments.test.ts` |
| **D7-T09** | Payroll engine + settlement integration | `backend/src/controllers/payroll.controller.ts`, `backend/src/services/payroll.service.ts` (TDS `extraTaxableIncome` option), `backend/src/services/payroll-accounting.service.ts`, `backend/src/services/payroll-settlement.service.ts` (new), `backend/src/routes/payroll-loan.routes.ts` (add `/settle`), `backend/tests/unit/controllers/payroll-process-adjustments.test.ts` (new), `backend/tests/unit/services/payroll-settlement.test.ts` (new) | T05, T07, T08 | §2 D7-D5/D6/D7 and §4.6: claim-before-compute, hook order, caps, warnings, `extraTaxableIncome`, settlement journal `LOAN-SETTLE-{payrollId}`, arrears/bonus `settled`, retry endpoint, existing payroll suites still green | `cd backend && npx jest tests/unit/controllers/payroll-process-adjustments.test.ts tests/unit/services/payroll-settlement.test.ts tests/unit/services/payroll-accounting-roles.test.ts tests/unit/controllers/payroll-approve-journal.test.ts` |
| **D7-T10** | FnF service + API + PDF | `backend/src/services/fnf.service.ts` (new), `backend/src/controllers/payroll-fnf.controller.ts` (new), `backend/src/routes/payroll-fnf.routes.ts` (new), `backend/tests/unit/services/fnf.service.test.ts` (new), `backend/tests/unit/controllers/payroll-fnf-routes.test.ts` (new) | T02, T03, T05, T07 | §4.4: computation lines, preconditions, status machine, pay journal balances, loan/arrears/bonus closure, exit closure, 409 messages, PDF via `generateGenericPDF`, company scoping | `cd backend && npx jest tests/unit/services/fnf.service.test.ts tests/unit/controllers/payroll-fnf-routes.test.ts` |
| **D7-T11** | Form-16 service + API + PDF | `backend/src/services/form16.service.ts` (new), `backend/src/controllers/payroll-tax-forms.controller.ts` (new), `backend/src/routes/payroll-tax-forms.routes.ts` (new), `backend/tests/unit/services/form16.service.test.ts` (new), `backend/tests/unit/controllers/payroll-tax-forms-routes.test.ts` (new) | T02, T03, T08 | §4.5: country gate, snapshot mapping, skip reasons, preflight shape, certificate numbering + retry, issued immutability, self-service issued-only, company scoping | `cd backend && npx jest tests/unit/services/form16.service.test.ts tests/unit/controllers/payroll-tax-forms-routes.test.ts` |
| **D7-T12** | Route wiring + order smoke | `backend/src/server.ts`, `backend/tests/unit/controllers/payroll-depth-mounts.test.ts` (new) | T05, T07, T10, T11 | `/api/payroll/loans`, `/api/payroll/fnf`, `/api/payroll/form16` mounted before `payroll.routes`; adjustment router mounted after `payroll.routes` with per-route middleware; static paths (`/mine`, `/settle`, `/preview`, `/preflight`) are not shadowed by `/:id`; test asserts the registered stack order | `cd backend && npx jest tests/unit/controllers/payroll-depth-mounts.test.ts` |

### Phase 4 — Frontend (parallel; different files)

| ID | Goal | Files in scope | Depends | Acceptance | Verify |
|---|---|---|---|---|---|
| **D7-T13** | Loans page | `frontend/app/(main)/payroll/loans/page.tsx` (new), `frontend/lib/api/payroll-loans.ts` (new) | T05 | §6.1 complete; C5 four states; C7 cards at 320 px; permission gating; create/approve/cancel flows | `cd frontend && npm run lint && npm run build` |
| **D7-T14** | Adjustments page | `frontend/app/(main)/payroll/adjustments/page.tsx` (new), `frontend/lib/api/payroll-adjustments.ts` (new) | T07 | §6.2 complete; both tabs; revision + manual arrear + bonus with statutory preview; C5/C7 | `cd frontend && npm run lint && npm run build` |
| **D7-T15** | FnF pages | `frontend/app/(main)/payroll/fnf/page.tsx`, `frontend/app/(main)/payroll/fnf/[id]/page.tsx` (new), `frontend/lib/api/payroll-fnf.ts` (new) | T10 | §6.3 complete; preview → draft → approve → pay → PDF; overrides; C5/C7 | `cd frontend && npm run lint && npm run build` |
| **D7-T16** | Form-16 page | `frontend/app/(main)/payroll/form16/page.tsx` (new), `frontend/lib/api/payroll-tax-forms.ts` (new) | T11 | §6.4 complete; preflight dialog; generate; download; issue; C5/C7 | `cd frontend && npm run lint && npm run build` |
| **D7-T17** | My payslips tabs | `frontend/app/(main)/payroll/my-payslips/page.tsx` | T05, T11 | §6.5: Loans cards + schedule; Tax Documents with issued-only download; existing payslip list unchanged | `cd frontend && npm run lint && npm run build` |
| **D7-T18** | Layout tabs + exit link | `frontend/app/(main)/payroll/layout.tsx`, `frontend/app/(main)/hrms/exit/page.tsx` | T13, T14, T15, T16 | §6.6: four new tabs with correct hrefs/icons; active state works; exit hub link opens the FnF page for the selected employee | `cd frontend && npm run lint && npm run build` |

### Phase 5 — Documentation sync

| ID | Goal | Files in scope | Depends | Acceptance | Verify |
|---|---|---|---|---|---|
| **D7-T19** | OKF/tracker sync | `okf/modules/payroll.md`, `okf/modules/hrms.md`, `okf/test-cases.md`, `TASK_TRACKER.md`, `PROGRESS.md` | T01–T18 | D7 features documented (models, routes, gotchas), new TC-PAY/TC-HRMS rows added, D7 marked done with dates, PROGRESS records schema/API decisions | `git diff --stat okf TASK_TRACKER.md PROGRESS.md` shows only the intended files |

---

## 9. Edge-case matrix (must be handled by the named task)

| # | Case | Expected behavior | Owner |
|---|---|---|---|
| 1 | Loan overpayment by rounding | Last installment clears exactly; settlement clamps `outstandingPrincipal` at 0 and closes the loan | T05/T09 |
| 2 | EMI makes net pay negative | Deduction still applies; process warning `NEGATIVE_NET`; row saved (existing engine behavior) | T09 |
| 3 | Negative arrears larger than available net | Recovery capped, `adjustedAmount` accumulates, remainder stays `pending`, warning `ARREARS_PARTIAL` | T09 |
| 4 | Payroll reprocessed after adjustments were included | Same Payroll row re-includes its linked rows with `adjustedAmount` reset; no double deduction | T09 |
| 5 | Two payroll months processed concurrently | Conditional claim (`WHERE status='pending'`) ensures an installment/arrear/bonus is claimed by exactly one payroll | T09 |
| 6 | FnF while a loan is active | `loanRecovery` = outstanding principal; blocked if a processed payroll exists ≤ LWD; on pay the loan closes and remaining installments become `settled` | T10 |
| 7 | FnF while a loan settlement is missing | 409 with the retry hint; preview shows a warning | T10 |
| 8 | FnF net payable negative | Blocked at approve/pay with `400`; HR adjusts deductions | T10 |
| 9 | Mid-year joining for Form-16 | Gross = only the FY months with payroll; standard deduction applied in full (same as the TDS engine); no payroll → skipped `no_payroll` | T11 |
| 10 | Form-16 regenerated after payroll changes | Regeneration allowed while `generated`; blocked when `issued` (snapshot locked) | T11 |
| 11 | Employee with no approved declaration | Regime defaults to `new`; Form-16 preflight flags `approvedDeclaration` as missing (warning, generation allowed) | T11 |
| 12 | Missing PAN/TAN | Preflight lists them; generation still allowed with `null` values; PDF shows `PAN not available` | T11 |
| 13 | Loan canceled after schedule generation | Impossible by contract (only pending loans cancel); `409` test asserted | T05 |
| 14 | Interest = 0 | No `INTEREST_INCOME` journal line; schedule all principal | T05/T09 |
| 15 | Manual SalaryComponent named `Loan EMI` | Rejected 400 (reserved label) | T07 |

---

## 10. Definition of done for D7

- [ ] Every task in §8 verified with the exact command and a recorded PASS.
- [ ] `cd backend && npx tsc --noEmit` clean; `cd frontend && npm run lint && npm run build` clean.
- [ ] Migration applies on a fresh DB; rollback note reviewed.
- [ ] No route shadowing: `/mine`, `/settle`, `/preview`, `/preflight` registered before parameterized routes (T12 smoke test).
- [ ] All new endpoints company-scoped; cross-tenant id returns 404 (unit tests).
- [ ] Journal references unique per company; re-running approve/settle/pay never duplicates a journal.
- [ ] C5/C7 states on every new page; no horizontal overflow at 320 px.
- [ ] `okf`, `TASK_TRACKER.md`, `PROGRESS.md` updated (T19).
