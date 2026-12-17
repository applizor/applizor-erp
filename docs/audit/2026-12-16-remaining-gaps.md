# Remaining Gaps Snapshot (2026-12-16)

Consolidated from the two research agents (backend + frontend) against audits 2026-12-12/14, the SDD ledger and current code. Full detail audits me hai; ye short-verified snapshot hai. Buckets: OPEN (aaj bhi maujood), PARTIAL, FIXED.

## Backend OPEN (re-verified)
| # | Module | Sev | Finding | Batch |
|---|--------|-----|---------|-------|
| 1 | Payroll | H | Statutory deduction pehchan ab bhi component **name** se (`SalaryComponent.statutoryCode` nahi) | PM-5 payroll |
| 2 | Accounting | H | Expense auto-approve fail-open (config match na ho to approved) + approved expense par GL posting nahi | PM-5 accounting |
| 3 | Accounting | H | Razorpay webhook env secret se verify (tenant `paymentConfig` ignore) | PM-5 accounting |
| 4 | Platform-services | H | Email config: company resolve na ho to **pehli company** ke credentials se mail | PM-5 services |
| 5 | HRMS | H | Shift-roster controller par koi permission check nahi | PM-5 services |
| 6 | HRMS | M | Attendance `allowedIPs` check commented out (no-op) | PM-5 services |
| 7 | Helpdesk | M | `updateTicket` mass-assignment (`req.body` seedha update) | PM-5 services |
| 8 | Payroll | M | Route shadowing `/api/payroll/components` | PM-5 payroll |
| 9 | CRM | M | Quotation reminder casing (`DAILY` store vs `'daily'` compare) | PM-5 payroll |
| 10 | Recruitment | M | Careers apply par captcha/honeypot nahi | PM-5 services |
| 11 | Platform-services | M | Storage per-op naya S3Client | B3-perf |
| 12 | Platform-services | M | Dual audit system (extension + logAction) | B3-perf |

## Backend NOT re-verified (open-risk treat karo jab tak audit na ho)
PM audit ke bache MEDIUM items; SAML replay protection; password policy; tenant→client Subscription ownership; role-level validation; plan module-alias asymmetry; email config partial POST merge; platform revenue double-post race; storage signed URLs; bulk import request-blocking; currency fallback; Documents module ke High findings (HTML injection, `getImageBase64` SSRF, DOCX vm execution, certificate lifecycle bypasses); indexes/measurement items.

## Frontend OPEN (re-verified)
| # | Area | Sev | Finding | Quick fix |
|---|------|-----|---------|-----------|
| 1 | Build gates | H | `ignoreBuildErrors` + `ignoreDuringBuilds` ON | S (hooks+TS fix ke baad) |
| 2 | ESLint hooks | H | 25 `rules-of-hooks` warnings | S |
| 3 | Data caching | H | Koi React Query/SWR nahi | M-L |
| 4 | Fetch caps | H | Dashboard 500/200 capped, invoices client-side filter, 1000 caps | M |
| 5 | Dependencies | M | 151 exhaustive-deps warnings | M |
| 6 | Money formatting | M | 30 hardcoded ₹ literals | S-M |
| 7 | Dates | M | 158 raw `toLocale*` (shared util ignore) | M |
| 8 | Glass coverage | M | PM pages par `useTheme` coverage kam | M |
| 9 | A11y overlays | M | AlertDialog focus trap missing; bespoke overlays | S-M |
| 10 | Code-splitting | M | Recharts 8 files static, calendar static | S-M |
| 11 | Validation | M | zod sirf 3 files |
| 12 | Dead code | L | `leads/policies/subscriptions/locale` libs, `types/cms.ts`, stray `image.png`, dev pages, old DnD lib | S |
| 13 | Duplicates | L | `employeesApi` x2, doc-template libs x2, `ScheduleInterviewModal` x2, `useCurrency` x2 | S |
| 14 | Orphan route | L | `/operations/projects` (sidebar `/projects` par) | S |
| 15 | Dev artifacts | L | `/documents/test`, `debug-permissions.html`, `image.png` | S |

## Frontend FIXED (re-verified)
AuthProvider single fetch · LMS hooks crash · broken libs deleted · dead components removed · moment/react-pdf removed · Dialog/Drawer focus trap+Escape · kanban keyboard move · socket listener + polling fix · superadmin gating · shared TaskBoard · TaskDrawer · 26 files dynamic · aria labels 151 · ESLint config present.

## PARTIAL
Seat-check fail-open subscription-less invite · payment subscription status non-atomic · quotation→invoice do controller entry points · initializeCompanyDefaults idempotency/tx · public token auto-expiry · non-IN compliance exports 501 by design · audit consolidation.

## Docs drift (okf stale entries)
accounting (invoice by-id public, INR PDF), auth-rbac (updateUser scope, Microsoft login), crm-sales/portal-public (contract PDF auth, portal ownership), payroll (PT, declaration approval, unique guard), settings (no RBAC), platform-services (Slack/Teams fixes, token API). Helpdesk/hrms/projects entries still true. Fix in next docs-sync pass.

## Top 10 next fixes (priority)
1. Payroll statutoryCode · 2. Expense fail-open + GL · 3. Razorpay tenant secret · 4. Email first-company fallback · 5. Shift-roster perms · 6. Attendance IP allowlist · 7. Ticket mass-assignment · 8. Payroll route shadowing · 9. Quotation reminder casing · 10. FE build gates ON (+ captcha).
