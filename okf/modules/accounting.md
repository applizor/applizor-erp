---
type: Module
title: Accounting, Invoicing, Payments & Expenses
description: Double-entry GL with running balances, system posting guards, invoice lifecycle + public token pay, 3 payment gateways, multi-level expense approvals (bina GL), reconciliation aur reports.
tags: [accounting, gl, invoice, payment, gst, expenses, reconciliation]
timestamp: 2026-12-11T00:00:00Z
---

# Accounting

## Purpose

Company ki books: chart of accounts, manual journals, system-generated postings (invoice/payment/payroll),
reports (trial balance, balance sheet, P&L, GST summary, aging, general ledger, day book, cash flow, account statement, GSTR-3B) with CSV/PDF export —
aur usi ke saath invoicing, gateway payments, aur employee expenses.

## Frontend

- `accounting/*` (8): chart-of-accounts (CRUD + Sync/Reconcile + Export CSV), journal (manual/auto entries + export), reports/* (trial-balance, balance-sheet, profit-loss, gst-summary, aging, day-book, cash-flow, gstr-3b — har par Sync Ledgers + Export CSV/PDF jahan supported), reports/ledger/[accountId] (account statement + server CSV).
- `invoices/*` (4): list (stats, batch send/status, cancel/delete), create, [id] detail (send, PDF, payments record/delete, public link, duplicate, cancel, convert quotation), [id]/edit.
- `payments` page: payments list + payment link issue.
- Public: `/public/invoices/[token]` (view/download/pay).
- Platform books (superadmin): `/superadmin/accounting`, `/superadmin/coa` — platform-saas dekho.
- ⚠️ **Expenses ka koi FE page nahi hai** (API-only module).

Libs: `lib/api/accounting.ts`, `invoices.ts`, `payments.ts`.

## Backend

Mounts: `/api/accounting` **do baar** (accounting.routes phir reconciliation.routes), `/api/invoices`,
`/api/payments`, `/api/expenses`, `/api/currencies`, `/api/platform/coa` (COA templates, superadmin writes).

| File | Kaam |
|------|------|
| accounting.controller + accounting.service (1550 lines) | COA CRUD (lazy-seed defaults sirf jab 0 accounts), manual journal create (**hamesha autoPost**), update/delete guards, reports (TB=running balances, BS + virtual 3999 net-profit row, P&L 50xx incomes→COGS — salary expense COGS me jata hai, GST summary B2B agar GSTIN len>5, aging gross buckets), reconcile backfill, export CSV (+BOM xlsx) / PDF (company currency/locale, fallback INR/en-IN; CHART_OF_ACCOUNTS/JOURNAL/AGING par throw) |
| reconciliation.controller | Per-account statement (balance hamesha Σdebit−credit, liability par bhi ⚠️), markReconciled (**bina company check** raw ids par), aging data |
| invoice.controller (1482) + invoice.service (995) | Create/update tax math, numbering, send (+PDF+token+email, async ledger post on email success), status whitelist, cancel vs delete, duplicate, recurring (scheduler), convert quotation, stats, public token handlers |
| invoice-public.controller | Token lookup + view logging, public PDF, public pay link create (whiteLabel check) |
| payment.controller + payment.service | Link create (partial-pay enforcement), verify (Razorpay signature / Cashfree fetch / PayPal capture), webhook Cashfree signature + Razorpay HMAC (**env secret sirf**), success par ledger posting; delete payment reverse tx |
| expense.controller (674) | Multi-level approvals: amount-threshold configs → sequential levels, auto-approve agar koi config match na ho, current-level approver action, config CRUD (validate approvers in-company) |
| currency.controller/service | list/rates/convert/sync — on-demand `open.er-api.com` fetch, miss par silent 1.0 (platform-services) |
| coa-template.controller/service | Country templates CRUD + apply (missing accounts create, existing skip; currency IN→INR warna USD hardcoded binary) |

## Prisma Models

`LedgerAccount` (live COA: company+code unique, running `balance` Decimal(15,2)) · `JournalEntry`+`JournalEntryLine` (reconciledAt, koi timestamps lines par nahi) · `TaxRate` (GST % yahi DB rows se — hardcoded GST rates kahi nahi) · `Invoice`/`InvoiceItem`/`InvoiceItemTax` (snapshot taxes)/`InvoiceActivity`/`InvoiceSequence` · `Payment` (transactionId unique, gatewayOrderId, invoice optional — direct payments bhi) · `Expense`+`ExpenseApproval`+`ExpenseApprovalConfig` · dead: `Account`+`Transaction` (legacy, zero usages — kabhi haath na lagao).
Default account codes jo service lazy-seed karta hai: 1000 Cash, 1001 Bank, 1200 Debtors, 1300/1301/1302 Input CGST/SGST/IGST, 2000 Creditors, 2100 Salaries Payable, 2200/2201/2202 Output CGST/SGST/IGST, 2203 TDS Payable, 3000 Capital, 3100 Retained, 4000 Sales, 4100 Service Income, 4200 Other Income, 5000 Salary Expense, 5100 Rent, 5200 G&A, 5201 Discount Allowed, 5300 Marketing, 5400 Bank Charges.

## Posting Model (sabse important samjho)

- `createJournalEntry(autoPost=true)`: balance check |Dr−Cr| ≤ 0.01, ledger-lock date guard (`Company.accountingLockDate`), tx me lines + `LedgerAccount.balance` update (asset/expense Dr−Cr, baaki Cr−Dr).
- **System-linked refs protected hain**: `INV-`, `QTN-`, `PAY-`, `PAYROLL-`, `CN-/DN-/CRN-/DBN-` wali entries manual update/delete se blocked hain jab tak source invoice/payment exist karta hai (orphan ho jaye to allowed). Reconciled lines bhi block karte hain.
- **Invoice posting**: sirf `sent|paid|partial` par — Dr 1200 Debtors = total; Cr 4000 Sales = subtotal; Cr GST accounts tax **name** match par (SGST→2201, IGST→2202, otherwise CGST 2200 default); Dr 5201 Discount = plug `max(0, subtotal + recordedTax − total)` (legacy invoices bina tax rows ke tax effectively discount me book hota hai ⚠️).
- **Payment posting**: sirf `status='success'` — ref `PAY-{paymentId last6}`; Dr 1000 (cash) / 1001 (else Bank), Cr 1200. Delete payment par postings delete + invoice amounts revert.
- **Timing quirks**: `sendInvoice` ledger post email success ke `.then` me hota hai; `generatePublicLink` draft→sent karta hai **bina post ke** (baad me sirf reconcile backfill post karega). `createInvoice` ke andar auto-post guard asal me dead hai dono types ke liye — controller dobara post karta hai.
- Tax math: tax-inclusive par base back-compute `/(1+Σtax%/100)`; `InvoiceItem.amount` taxable amount store karta hai; item taxes `TaxRate` rows se snapshot hote hain (quotation conversion par snapshot preserve). Invoice numbering `INV-{year}-{5-digit}` sequence + DB max suffix dono dekhkar.
- **Delete vs Cancel**: delete sirf draft (GST rationale, converted quotation unlink); cancel kisi bhi status par, number retained, saari postings delete. Cancelled invoice par payment/status change blocked.

## Key Flows

1. **Invoice→payment→ledger**: create draft → send (PDF+email+publicToken, async status sent + journal) ya generate-link (sent, token, post pending) → client public page kholta hai (viewCount+activity) → pay (pending Payment + gateway checkout, whiteLabel required) → verify/webhook → Payment success, Dr Bank/Cr Debtors, invoice paidAmount/status paid|partial. Manual path `POST /invoices/:id/payments` synchronous tx me wahi karta hai.
2. **Manual journal**: create hamesha posted hota hai (draft option asal me nahi) — create hote hi balances badal jate hain. Update/delete par balances revert→replace→reapply.
3. **Expense**: submit → amount par configs match → approvals levels bante hain (0 levels = auto-approved) → current approver approve/reject sequential (out-of-order 403) → terminal. Final approval par `postExpenseToLedger` journal post karta hai (ref `EXP-<id>`; Dr expense account / Cr Sundry Creditors); reject/pending par koi journal nahi.
4. **Reconcile**: `POST /accounting/reconcile` missing invoice postings backfill karke saare balances zero se recompute karta hai; statement marking alag endpoint hai (bina company check ke ids par).
5. **Recurring invoices**: scheduler daily 01:00 due recurring clone karta hai (dueDate = today+30d hardcoded), dono next-date fields advance.

## Gotchas

- ✅ **Fixed 2026-12**: by-id public routes (`GET /api/invoices/:id/public`, `/:id/public/pdf`) hata diye gaye; public access sirf `/public/:token*` se hai (token+enabled+expiry guarded). Controller me purane by-id handlers (`getPublicInvoice`/`getPublicInvoicePdf`) abhi exported hain par koi route register nahi karta. Kai auth'd handlers abhi bhi id-only fetch karte hain bina company filter ke — haath lagane se pehle check karo.
- Duplicate route registration: `POST /invoices/:id/revoke-link` do baar (lines 47–48).
- `invoice-public.routes.ts` dead file hai (kabhi mount nahi hota).
- Gateway asymmetries: PayPal webhook branch hai hi nahi (verify/capture only); Razorpay webhook sirf env secret se verify hota hai (company config secret ignore); `getGenericPaymentDetails` sirf razorpay implement hai, baaki throw. Cashfree order hardcoded INR.
- Two TDS payable codes coexist: DEFAULT_ACCOUNTS 2203 vs payroll fallback 2300.
- Aging buckets gross hain (purane bucket ki payment naye bucket ko net nahi karti); report PDF ab company currency/locale use karta hai (`reportCurrency = company.currency || 'INR'`, fallback en-IN).
- `GET /accounts` lazy-seed sirf count=0 par hota hai — COA-template se accounts wali company ko defaults kabhi nahi milte.
- ExpenseApprovalConfig.approverId plain string hai jabki ExpenseApproval.approverId real FK — inconsistent.
- `updateInvoice/updateJournalEntry` tax lookup `TaxRate` ko bina company filter fetch karta hai (create me bhi).

## Related

- [payroll.md](./payroll.md) (payroll journals isi GL me) · [crm-sales.md](./crm-sales.md) (quotation convert) · [platform-saas.md](./platform-saas.md) (platform books + COA templates) · [platform-services.md](./platform-services.md) (currency/exchange cron reminders)
- Test cases: TC-ACC-* in `../test-cases.md`
