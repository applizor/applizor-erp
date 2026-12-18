# Improvement Task List (2026-12-18)

Sources: do parallel research agents (engineering/operations + product/UX completeness) against the live repo (HEAD `1debad7` + working tree). Counts verified: backend Jest **207 suites / 1479 tests PASS** at research time; frontend 170 pages, 74 raw tables, 54 hand-rolled modals vs 17 Dialog, 151 lint warnings (0 errors), 0 frontend tests, 0 e2e.
Har item ka evidence source report me hai; priorities P1 (blocker/urgent) > P2 > P3; sizes S (<1 din) / M (1-3 din) / L (>3 din).

---

## WORKSTREAM A — Operations, CI/CD & Disaster Recovery

| # | Task | Today | Why | P | Size |
|---|------|-------|-----|---|------|
| A1 | CI deploy pipeline safe karo | `ci.yml:91` `prisma migrate deploy \|\| true`; `:94` deploy par `restore_sanket.js` prod data mutate karta hai; `deploy-ubuntu.sh:97` `db push --accept-data-loss` | Silent failed migration + data loss capable deploy | **P1** | M |
| A2 | Quality gates CI me lagao | Sirf deploy job hai; koi PR workflow nahi | Test/lint/build/audit bina deploy hota hai | **P1** | M |
| A3 | Backup + DR automation | Koi scheduled backup nahi; `backup.sh` dusre repo path par likhta hai; uploads volume un-backed | Data loss ka seedha risk | **P1** | M |
| A4 | Restore drill + RPO/RTO doc | Koi restore testing record nahi | Untested backups = no backups | **P1** | S |
| A5 | Deploy rollback + concurrency | Purana image prune ho jata hai, rollback nahi, concurrent deploys possible | Bad deploy se recovery nahi | **P1** | M |
| A6 | Hardcoded secrets hatao + rotate | `applizor123` 5 tracked files me, JWT fallback | Credential leak | **P1** | S |
| A7 | Dependencies patch + Node LTS | Backend 4 critical/36 high, FE Next critical advisory, node:18 EOL | Known CVEs prod me | **P1** | M |
| A8 | Observability baseline | No logger/request-id/metrics/Sentry/alerting; 934 console calls | Production blind | P2 | M |
| A9 | Healthchecks + log rotation prod compose | Missing backend/frontend healthcheck, log limits | Ops reliability | P2 | S |
| A10 | trust proxy + rate-limit store | In-memory limiter behind nginx | Limiter bypass/overshare | P2 | S |
| A11 | Deployment docs + env example | `.env.example` nahi, script legacy | Onboarding | P2 | S |
| A12 | Load/perf measurement setup | No k6/Lighthouse | "Measure first" abhi possible nahi | P2 | M |

## WORKSTREAM B — Testing & Correctness

| # | Task | Today | Why | P | Size |
|---|------|-------|-----|---|------|
| B1 | Integration test layer (real Postgres) | 181/181 Prisma-touching tests mocked; tenant-scoping extension never real-DB tested | Highest-risk layer untested | **P1** | L |
| B2 | Frontend e2e smoke (Playwright) | Zero FE tests | Regression safety | P2 | L |
| B3 | Coverage reporting + thresholds | No coverage config | Visibility | P2 | S |
| B4 | `forceExit`/open handles cleanup | Leaked handles masked | Test honesty | P2 | S |
| B5 | Test DB/fixtures strategy | No factories/test env | Integration ke liye zaroori | P2 | M |
| B6 | Flaky test quarantine evidence | `payroll-process-b2a` load par flaky dikha tha | Trust | P3 | S |

## WORKSTREAM C — Frontend Quality (mobile, a11y, i18n)

| # | Task | Today | Why | P | Size |
|---|------|-------|-----|---|------|
| C1 | Portal identity lifecycle | Portal ke liye forgot/change-password hi nahi; welcome email me plaintext password | Security + unusable without it | **P1** | M |
| C2 | Mobile pass top-10 dense pages + mobile search | 74 raw tables, sirf 3 card layouts; mobile search hidden | Customers phone par use karte hain | **P1** | L |
| C3 | a11y: keyboard Select, toast aria-live, 54 modals → Dialog, contrast | Reported gaps | Cheap broad impact | P2 | M |
| C4 | i18n readiness | Company locale FE me use nahi hota; 170 pages English hardcoded; dates en-US (INR ke liye bhi) | Multi-country/market | P2 | L |
| C5 | Shared EmptyState + error/retry pattern | 76 text-only empty states, error sirf console | UX consistency | P1 | S |
| C6 | Shared Pagination + skeleton coverage | 28 ad-hoc paginations, 17 skeleton pages | Consistency | P2 | M |
| C7 | Responsive table/card standard | Har module apna tarika | Consistency | P2 | M |

## WORKSTREAM D — Product Completeness

| # | Task | Today | Why | P | Size |
|---|------|-------|-----|---|------|
| D1 | Notifications coverage + preferences | In-app sirf 13 callsites, `notifyLeaveRequested` dead, koi staff prefs nahi | Users critical alerts miss karte hain | **P1** | M |
| D2 | First-run onboarding | Register → bare dashboard; no setup wizard/checklist/demo data | New tenant experience | **P1** | M |
| D3 | Settings gaps | timezone/locale read-only, geo-fence UI nahi, ledger lock UI nahi, security page nahi, broken forgot-password link | Backend exists but unreachable | **P1** | M |
| D4 | Accounting completion | Expense approvals UI + reconciliation UI hi nahi; credit notes, GSTR-1 export missing | Whole backend modules without screens | **P1** | L |
| D5 | Plan-aware navigation + seat limit on invite | Sidebar locked modules dikhata hai phir 403; invite seat check skip | SaaS UX correctness | P2 | M |
| D6 | Helpdesk upgrade | No attachments/SLA/KB/portal tickets | Freshdesk-class gap | P2 | L |
| D7 | HRMS/Payroll depth | No loans/advances/arrears/bonus/FnF calculator/Form-16 | Payroll product gap | P2 | L |
| D8 | CRM Deals pipeline | No Deal/Opportunity entity separate from Lead | CRM gap | P2 | L |
| D9 | Import/export everywhere | Existing CSV endpoints ka UI nahi; modules ke bina import | Data migration | P2 | M |
| D10 | Reports expansion | No cash-flow/day book/statement/GSTR exports; attendance/payroll register | Reporting gaps | P2 | M |
| D11 | Email template editor | Model exists, no routes/UI | Config gap | P2 | M |
| D12 | LMS/Recruitment/Documents enhancements | Assignments, referrals, funnel, bulk generation | P3 | M each |

## WORKSTREAM E — Code & Docs Hygiene

| # | Task | Today | Why | P | Size |
|---|------|-------|-----|---|------|
| E1 | Response envelope + asyncHandler + zod validation adoption | 279 raw res.json, 1554 ad-hoc errors, 0 asyncHandler, 0 zod routes | Consistency, error handling | P2 | M |
| E2 | Counts single source + docs refresh | README/AGENTS/okf counts stale (123 vs 143 models), test counts stale | Trust in docs | P2 | S |
| E3 | Dead code sweep | schema.bak, accounting_schema_part.txt, migrate-toasts, unwired seeds, dist tests | Cleanliness | P3 | S |
| E4 | CONTRIBUTING/LICENSE/PR template/dependabot | Missing | Onboarding | P3 | S |
| E5 | Pre-commit hooks (lint-staged + secret scan) | None | Local gate | P3 | S |

---

## Top 10 recommended next batches (priority order)

1. **Ops-safety batch:** A1+A2+A3+A4+A5+A6 (deploy pipeline, quality gates, backups/restore drill, rollback, secrets) + A7 dependency patches.
2. **Portal identity batch:** C1 (set-password/forgot/change, no plaintext passwords).
3. **Notifications batch:** D1 (preferences + coverage + wire dead senders).
4. **Onboarding batch:** D2+C5 (setup wizard, getting-started checklist, shared EmptyState).
5. **Settings reachability:** D3 (locale/timezone editable, geo picker, ledger lock, security page, fix link).
6. **Mobile & a11y batch:** C2 top-10 pages + mobile search, C3 (Dialog migration, Select keyboard, toast aria-live).
7. **Accounting screens:** D4 (expense approvals, reconciliation UI, credit notes, GSTR-1).
8. **Integration test layer:** B1 (testcontainers Postgres) + B3 coverage.
9. **Observability:** A8+A9+A10.
10. **SaaS correctness:** D5 (plan-aware nav, seat limit invite).

Batch 1 ko mera strong recommendation hai kyunki wahi production risk ko seedha kam karta hai. Bolo kaunsa batch pehle chalayein.
