# Design: Multi-Country Support (statutory, tax posting, currency, compliance)

Date: 2026-12-14 · Source: docs/audit/2026-12-14-project-management-audit.md nahi — multi-country matrix docs/audit/2026-12-12-full-audit-report.md se. User ne "point 4" approve kiya (multi-country engine).

## Intent / Why

Applizor aaj "India system with different labels" hai: TDS India-only, GST posting names CGST/SGST/IGST par hardcode, account codes 1200/2200 hardcode, compliance sirf EPFO/ESIC, currency defaults USD/INR mishmash, timezone field unused. Multi-country customers ke liye asal country-aware engine chahiye.

## Goals
1. Statutory rule engine asal country semantics: wage base, monthly/annual period, marginal slabs, employer share, per-country evaluator behaviour.
2. Payroll tax per country: IN (existing, improved), US (annualized marginal federal + FICA), GB (PAYE annual + NI two-rate), AE (nationality-gated social), SG (CPF age bands, gross base).
4. Posting accounts **role-based** (Debtor, Tax Payable, Bank, Sales...) per COA template — hardcoded codes khatm.
5. Company defaults Country se: currency, timezone, locale (ek hi source); reports company currency/locale me.
6. Compliance exporters framework: IN EPFO/ESIC (existing), baaki countries stub hooks with clear TODO (real files Phase later).
7. Fiscal year config (Apr–Mar vs calendar) TDS/reports ke liye.

## Non-goals (is phase)
- US/GB/AE/SG ke asal compliance filing formats (FPS/WPS/IR8A) full implementation.
- State/province tax engines (US states) full.
- i18n translations.

## Constraints
- India behaviour current se behtar ho, kam na ho (regression tests).
- Live DB data par migrations safe (Payroll/payroll rows, StatutoryRule existing rows).
- Ek waqt me ek hi dev schema.prisma chhdega.

## Approaches (chosen)
- **A. Rule-shape extension + country evaluator functions (CHOSEN):** StatutoryRule me `wageBaseType`, `period`, `slabMode`; evaluator per ruleType + country code switch service me. Kam schema, incremental.
- B. Full plugin registry per country file: zyada clean par bada refactor; Phase C me A ke upar ho sakta hai.
- C. Sirf seed data theek karna: quick par structural bugs (annual vs monthly) nahi sudharte.

## Batches
- **MC-1 (schema owner):** StatutoryRule fields (`wageBaseType String? @default("gross")`, `period String? @default("monthly")`, `slabMode String? @default("flat")`), evaluator upgrade, payroll per-country base/period/employer=0 for tax, TDS engine ko country-aware skeleton (`calculateCountryIncomeTax` with IN implementation moved), seed-rules update (IN/US/GB/AE/SG shapes), tests.
- **MC-2:** Role-based posting account mapping: `LedgerAccount.role String?` (ya coa template entries me role) + `getPostingAccount(companyId, role)` service; invoice/payment/payroll posting hardcoded codes ki jagah roles; COA templates me roles; migration + backfill for existing companies by code.
- **MC-3:** Company defaults from country: register/onboard country → currency/timezone/locale; locale service getCompanyTimezone real; report PDF currency/locale company se; fiscal year config (`Company.fiscalYearStartMonth Int @default(4)`).
- **MC-4:** Compliance framework: `exportCompliance(type, country)` registry; IN existing; US/GB/AE/SG explicit "not implemented" 501 with hook docs.
- **MC-5:** Frontend: country selector effects, statutory config UI country-aware labels, reports currency display, payroll country hints.

## Hybrid Configurability (2026-12-17 user direction)

Principle: **platform country-wise defaults deta hai, tenant unhe override/configure kar sakta hai** — koi per-country behaviour hardcode nahi.

- **StatutoryRule:** global country rules (effective-dated) + company-level override (existing `companyId`) + naya `eligibility Json?` (nationalities, min/max age, residency) data-driven. Har tenant apne rules seed/override kar sakta hai; evaluator sirf generic engine hai.
- **Company registrations:** `Company.taxRegistrations Json?` (ein, ssn? no, payeRef, aoRef, molId, wpsAgentCode, uen, cpfSubmissionNumber, gstin, pan, tan...) — Country suggested keys deta hai, tenant edit karta hai. Rigid columns nahi.
- **Employee statutory identifiers:** `Employee.statutoryIdentifiers Json?` (nric, ssn, nino, iban, uan, esiNumber, labourId...) with per-country required-key defaults; `skills` legacy reads preserved.
- **Fiscal year:** `Company.fiscalYearStartMonth Int @default(4)` + `fiscalYearStartDay Int @default(1)` (GB 4/6 etc.) — tenant editable, country default suggested; TDS/report windows isse derive honge.
- **Payroll residency/age:** `Employee.nationality?`, `residencyStatus?`, `residencyStartDate?` (nullable) — evaluator context me optional; null par explicit documented policy (block ya skip) kisi silent default ke bina.
- **Exporters:** country exporter config (field mapping + required identifiers) JSON/config-driven; missing data par **preflight report** (kaunse fields missing) deta hai, fake file kabhi nahi. Tenant jab data fill kar de tab file banti hai.
- Company currency/timezone/locale country se aate hain par explicit values se override ho sakte hain (pehle se).

## Success criteria
- Har country ke seeded rules se non-zero, mathematically documented deductions (hand-checked tests).
- India suite green (regression).
- Posting journals per template role ke saath balanced.
- Naya tenant apne country ke currency/timezone/locale ke saath banta hai.
