# Phase B Bug-Fix Batches (audit findings jo Phase A me nahi nikle)

Source of truth: `docs/audit/2026-12-12-full-audit-report.md`. Rule: har fix TDD (failing test pehle), QA gate ke baad PROGRESS update, no commit/push bina user ke.

## Batch B1 (parallel, disjoint files)
**B1a Security pack (backend-dev):**
1. `encryptPII` fail-closed: production me ENCRYPTION_KEY na ho to throw (silent plaintext band); malformed `enc:` decrypt par error. Test.
2. Microsoft OAuth callback: HTML me client secret/refresh token kabhi print nahi, error text escaped. Test.
3. `markReconciled`: company scope + Accounting permission + audit; (unmark endpoint Phase C).
4. TaxRate fetch me company filter (invoice.service, quotation.controller) + inactive reject. Test.
5. Public candidate endpoint: company `jobOpeningId` ke job se derive ho (body companyId par bharosa nahi), job open+public verify, dedupe (company,email) job ke bina bhi, route par strict limiter. Test.

**B1b Money/auth pack (backend-dev):**
1. Subscription expiry enforcement: `authenticate`/`checkLimit` me trialEndsAt/currentPeriodEnd date-aware; scheduler me nightly expire job (cron lock).
2. Password reset ke baad purane JWT invalid: token me `pwd` claim (password hash ka short fingerprint) ya passwordChangedAt check middleware me; sab generateToken call sites update.
3. Email normalization: register/login/forgot/reset me trim+lowercase (unique case-sensitive column ke saath consistent).
4. TaxDeclaration approve transition: review ke baad jab saare investments terminal hon to status approved (ya explicit endpoint), TDS sirf current FY ka latest approved declaration padhe (FY filter). Test.
5. TDS slab correctness: old-regime bases 45k/90k/150k (continuity), new-regime std deduction ₹75,000, ₹7L rebate par marginal relief, surcharge bands (>50L 10%, >1cr 15%, >2cr 25% capped new regime), slab-boundary tests ±₹1.

## Batch B2 (B1 ke baad)
- Leave: single seeding function (C-12), accrual/probation per-employee tx (C-14), carry-forward math prior-year rows se.
- Employer PF/ESI journal lines + `Payroll.employerBreakdown` (migration).
- Payroll: `@@unique(employeeId,month,year)` + dedupe migration + status `processed→posted→paid` + process N+1 hoist.
- Invoice: inclusive-tax rounding, plug alert, single convert service (idempotent), atomic numbering, recurring clone snapshot.
- Contract sign order (client sign company-sign ke baad) + portal ownership T3 wala.
- Lead convert ek hi endpoint (legacy delete).
- Currency: nearest-prior rate + loud failure (silent 1.0 band).

## Batch B3 (performance/systemic)
- Cron lock session-level + run-record table (C-21).
- Email attachments S3 persist (retry-safe).
- Company config memo + auth single query.
- Composite indexes (invoice/task/employee/audit/notification/emailLog) + pg_trgm search indexes.
- 12 `new PrismaClient()` → shared client.
- Frontend: fetch-all ends server pagination/stats; remaining dead dupes; a11y focus trap.

## Gate har batch ke baad
`bash scripts/preflight.sh` (backend Jest + build + frontend lint/build + docs links) + per-task QA reviewer. T13 (git dumps) abhi bhi user decision par.
