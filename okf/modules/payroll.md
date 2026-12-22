---
type: Module
title: Payroll
description: Salary structure/template engine, statutory rule engine (DB rows), hardcoded TDS, LOP prorate, dual GL posting paths, payslips, EPFO/ESIC exports — PT state-slabs wired, TDS slabs hardcoded.
tags: [payroll, statutory, tds, pf, esi, payslip, compliance]
timestamp: 2026-12-11T00:00:00Z
---

# Payroll

## Purpose

Monthly salary computation: employee structure ke components → gross, attendance LOP adjust,
statutory deductions (PF/ESI/PT rules engine se), TDS (code me hardcoded slabs), net pay →
payslip PDF/email, GL posting, bank disbursement journal, EPFO ECR + ESIC exports.
Depth (D7): employee loans/EMI + settlement, salary revisions/arrears/bonus, FnF settlement, Form-16.

## Frontend

`payroll/*` 19 pages + layout tabs: run ("Payroll Engine" — process + post-to-accounting), payslips
("Remuneration Ledger" — approve/download/email), my-payslips, components ("Component Registry" + ledger
account mapping), structure (admin list) + structure/[employeeId] wizard + structure/bulk,
templates (+create/[id]), config ("Statutory Configuration" + PTSlabsConfig component ⚠️ unused by calc),
rules ("Company Statutory Rules" — `/platform/rules` se), tax-declaration ("Tax Planning Portal"),
tax-review ("Tax Compliance Review").

⚠️ FE gaps: structure list page `GET /payroll/structures` call karta hai jo exist nahi karta (catch → empty); tax-review `GET /payroll/declarations/pending` ko call karta hai jo route shadowing ki wajah se 404 hai (neeche Gotchas).

API lib: `lib/api/payroll.ts` (process, postToAccounting, components/structures/templates types).

## Backend

Mounts: `/api/payroll` (payroll.routes, `authenticate + requireModule('payroll')`), `/api/payroll/components`
(**salary-component.routes pehle mount**), `/api/payroll/structure` (**salary-structure.routes pehle mount**;
GET/PUT yahi se, POST payroll.routes par fallthrough), `/api/tax-declarations` (duplicate declarations API,
`/pending` isme nahi hai).

| File | Kaam |
|------|------|
| payroll.controller (1218 lines) | processPayroll engine, approve (per-employee journal), list/mine, statutory config get/save, structure upsert, templates CRUD+preview, bulk assign, payslip download/email/bulk, compliance export, run post/disburse, register CSV export (`/reports/register`) |
| salary-component.controller | Components CRUD — **soft delete**, `req.body` wholesale update, company filter update par nahi |
| salary-structure.controller | Employee structure get/update (role authorize Admin/HR Manager) |
| tax-declaration.controller | Submit rewrite-all-investments, reviewInvestment set approved amounts + recompute total |
| payroll.service | `calculateStructureFromTemplate` (flat/%/formula via FormulaEvaluator), `calculateStatutoryDeductions` (toggle enforcement), `calculateTDS` (hardcoded), `computeAttendanceStats` (pure LOP logic), `calculateAttendanceMetrics`, `bulkAssignTemplate` |
| statutory-rule.service | DB rules evaluate: percentage/slab(fixed amount array)/fixed; ESI wage ceiling cut; company override wins per code |
| payroll-accounting.service | Bulk posting: sirf `processed`, ref `PAYROLL-{year}-{MM}`, Dr component-ledger ya 5000, Cr payables (PF 2400/ESI 2410/PT 2420/TDS 2300 fallback), Cr 2100 net; payrolls → `paid` |
| compliance.service | EPFO ECR text (`#~#` separated), ESIC CSV lines |

## Prisma Models

`Payroll` (unique(employeeId,month,year) hai + process atomic upsert karta hai; employee ke through company scoped) · `SalaryComponent` (type earning/deduction, calculationType flat/percentage/formula, ledgerAccountId mapping, **statutoryCode** optional canonical code pf/esi/pt/tds/custom — code-first matching, null par legacy name matching) · `SalaryTemplate`+`SalaryTemplateComponent` · `StatutoryConfig` (1-1 company: PF 12/12 ceiling 15000, ESI 0.75/3.25 ceiling 21000, PT on, TDS on — defaults; 4 payable account id fields plain strings, ESI payable field hai hi nahi) · `TaxDeclaration` (regime old/new, unique employee+FY) + `TaxInvestment` (section 80C/80D/HRA…, approvedAmount) · `EmployeeSalaryStructure` (1-1, ctc+netSalary) + `EmployeeSalaryComponent`

## Statutory Asal Me Kahan Se Aata Hai

- **PF/ESI/PT amounts runtime par `StatutoryRule` DB rows se** aate hain (`StatutoryRuleService.calculateAllDeductions`): wage base PF codes ke liye basic, baakiyon ke liye gross; ESI gross > ceiling ⇒ 0; baaki rules wage ceiling par cap. Company-specific rule global par jeet-ta hai. Country seed: IN (pf/esi/pt), US (social 6.2/6.2, medicare, federal slabs), GB (nic, paye), AE, SG (cpf).
- `StatutoryConfig` page ke rates **toggle + EPFO ECR file** ke liye istemal hote hain; deductions unse nahi bante (sirf `pfEnabled/esiEnabled/professionalTaxEnabled` booleans enforce hote hain).
- **TDS hardcoded hai** `payroll.service.ts` me: FY2025-26 slabs (new: >24L 30%+3L … >4L 5%; old: >15L 30%+1.875L … >3L 5%), standard deduction ₹50,000, old-regime investments cap ₹2,00,000, 87A rebate (new ≤7L −25k, old ≤5L −12.5k), 4% cess, monthly = (annualTax − same calendar year YTD TDS) / (12−month+1). Regime = latest declaration jiska `status='approved'` (kisi bhi FY ka).
- **Employer PF/ESI contributions compute hoke drop ho jate hain** — koi employer expense journal kahin nahi banta.

## Key Flows

1. **Structure setup**: template se bulk-assign ya per-employee upsert (components replace tx me, `Employee.salary = ctc` sync). Formula components `FormulaEvaluator` se (context CTC/GROSS/component names; `eval()` sanitized string par ⚠️).
2. **Tax declaration**: employee regime+investments submit (rewrite-all) → HR `reviewInvestment` approved amounts set karta hai → declaration.totalAmount recompute.
3. **Process run** (`POST /payroll/process {month, year}`): har active employee jiska structure hai — earnings LOP-prorated (`amount − amount/totalDays×LOP`), statutory components fixed amounts par skip karke rule-engine amounts, non-statutory deductions fixed, TDS add, `Payroll{status:'processed', breakdowns JSON}` upsert. Attendance stats: absent/half-day/no-record logic (`computeAttendanceStats`).
4. **GL posting — do raste**: (a) per-row approve: individual journal ref `PAYROLL-{month}-{year}-{empCode}`, Dr 5000 gross, Cr net+payables (fallback codes PF 2205/PT 2210/TDS 2220, aur mapping ids na ho to amounts entry se bahar → unbalanced → throw ⚠️); (b) run-page bulk post: aggregate journal, payrolls `paid`. Dono status ko `paid` kar dete hain (posted ≠ disbursed). `POST /payroll/run/disburse` (Dr Salaries Payable/Cr Bank, ref `PAYMENT-SALARY-…`) hai par **FE caller nahi hai**.
5. **Payslips**: download PDF (`PDFService.generatePayslip`, letterhead ke saath), single/bulk email HR department se.
6. **Compliance export**: `GET /payroll/compliance/export?type=epfo|esic` — ECR text file (UAN `employee.skills.uan`, pfWage = min(basic, ceiling), EPS cap min(rate, 8.33)) / ESI CSV (daysWorked raw attendance se). **Tally export code me exist nahi karta.**

## Gotchas

- ✅ **PT fixed 2026-12 (rule engine)**: `statutory-rule.service.evaluateSlab` ab `slabData` ko array ya **state-keyed object** dono handle karta hai (`ptState` → us state ki array → `default`); Employee.ptState se aata hai. Purana `payroll.service.calculateProfessionalTax` ab bhi private/dead hai aur `StatutoryConfig.ptSlabs` (config page + PTSlabsConfig) calc me nahi padhta — config page par PT slabs edit karne ka asar payroll par nahi. Dhyan: `seed-rules.ts` PT object me `'default'` key nahi hai, isliye unknown state par PT = 0 (controller IN ke liye `emp.ptState || 'Maharashtra'` bhejta hai).
- ✅ **Tax-declaration approval fixed 2026-12**: `reviewInvestment` last pending investment approve hone par declaration `status='approved'` set karta hai (transaction me row lock + aggregate se total).
- **Route shadowing (partial)**: `/api/payroll/components` par sirf salary-component.routes mounted hai (payroll.routes me duplicate handlers 2026-12 me hata diye). Salary-structure split abhi bhi hai (GET/PUT salary-structure.routes role-authorize; POST payroll.routes par fallthrough). ⚠️ `GET /payroll/declarations/pending` abhi bhi `GET /payroll/declarations/:employeeId` ke baad register hai → Express use `:employeeId='pending'` se match karta hai, FE tax-review page 404 khata hai (code-verified 2026-12-17).
- Duplicate logic: `isBasic/isPF/isESI/isPT/isTDS` name-matchers payroll.service aur statutory-rule.service dono me verbatim; structure/component CRUD do-do jagah alag semantics ke saath.
- ✅ `Payroll` unique guard fixed 2026-12: `@@unique([employeeId, month, year])` schema me hai aur process `payroll.upsert` atomic usi key par karta hai (concurrent runs ek hi row update karte hain).
- `calculateAttendanceMetrics` service me hai par controller apna inline version use karta hai.

## Related

- [hrms.md](./hrms.md) (attendance LOP source, exit FnF) · [accounting.md](./accounting.md) (journal posting targets) · [platform-saas.md](./platform-saas.md) (statutory rules global/override `/platform/rules`)
- Test cases: TC-PAY-* in `../test-cases.md`
