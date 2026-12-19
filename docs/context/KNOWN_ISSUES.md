# Known Issues

Purpose: Open items only, each pointing at its audit/tracker source. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

Snapshots hain: audit files apni date ke state batate hain; kuch items uske baad fix ho chuke ho sakte hain. Har row apne source file ko point karti hai — wahan evidence detail hai. Fixed items yahan listed nahi.

## TASK_TRACKER Open Known Issues

Source: [`TASK_TRACKER.md`](../../TASK_TRACKER.md) (section "Known Issues" + Deploy Summary)

| Severity | Module | Issue | Evidence/pointer |
|----------|--------|-------|------------------|
| M | Settings | TC-SET-05: settings users page galat `/users` endpoint call karta hai (mounted nahi) | `TASK_TRACKER.md` #1 · `okf/test-cases.md` TC-SET-05 |
| H | HRMS | TC-HRMS-06: approved leave reject karne par balance restore nahi hota (tracker open; CHANGELOG 2026-12-12 me fix claim — verify before acting) | `TASK_TRACKER.md` #2 · `okf/test-cases.md` TC-HRMS-06 |
| M | Documents | TC-DOC-05: Documents hub save `POST /documents` (route nahi) | `TASK_TRACKER.md` #7 · `okf/test-cases.md` TC-DOC-05 |
| M | HRMS | Do exit flows `ExitDetail` unique constraint par takrate hain | `TASK_TRACKER.md` #11 |
| Release | — | **Deploy Ready: NO** — preflight full PASS + smoke + manual TCs pending | `TASK_TRACKER.md` Deploy Summary |

## Backend OPEN (snapshot 2026-12-16)

Source: [`docs/audit/2026-12-16-remaining-gaps.md`](../audit/2026-12-16-remaining-gaps.md) (re-verified then)

| Severity | Module | Issue | Evidence/pointer |
|----------|--------|-------|------------------|
| H | Payroll | Statutory deduction pehchan ab bhi component **name** se (`statutoryCode` nahi) | remaining-gaps #1 |
| H | Accounting | Expense auto-approve fail-open + approved expense par GL posting nahi | remaining-gaps #2 |
| H | Accounting | Razorpay webhook env secret se verify (tenant `paymentConfig` ignore) | remaining-gaps #3 |
| H | Platform-services | Email config: company resolve na ho to pehli company ke credentials | remaining-gaps #4 |
| H | HRMS | Shift-roster controller par koi permission check nahi | remaining-gaps #5 |
| M | HRMS | Attendance `allowedIPs` check commented out (no-op) | remaining-gaps #6 |
| M | Helpdesk | `updateTicket` mass-assignment (`req.body` seedha update) | remaining-gaps #7 |
| M | Payroll | Route shadowing `/api/payroll/components` | remaining-gaps #8 |
| M | CRM | Quotation reminder casing (`DAILY` vs `'daily'`) | remaining-gaps #9 |
| M | Recruitment | Careers apply par captcha/honeypot nahi | remaining-gaps #10 |
| M | Platform-services | Storage per-op naya S3Client | remaining-gaps #11 |
| M | Platform-services | Dual audit system (extension + logAction) | remaining-gaps #12 |

Same file me "NOT re-verified (open-risk treat karo)" list bhi hai (SAML replay, password policy, Subscription ownership, indexes, Documents High findings, etc.) — detail wahan.

## Frontend OPEN (snapshot 2026-12-16)

Source: [`docs/audit/2026-12-16-remaining-gaps.md`](../audit/2026-12-16-remaining-gaps.md)

| Severity | Area | Issue | Evidence/pointer |
|----------|------|-------|------------------|
| H | Build gates | `ignoreBuildErrors` + `ignoreDuringBuilds` ON | remaining-gaps FE #1 |
| H | ESLint | 25 `rules-of-hooks` warnings (tracker 2026-12-17 says 0 now — verify) | remaining-gaps FE #2 |
| H | Data caching | Koi React Query/SWR nahi (audit ke baad react-query add hua — verify) | remaining-gaps FE #3 |
| H | Fetch caps | Dashboard 500/200 capped, invoices client-side filter, 1000 caps | remaining-gaps FE #4 |
| M | Dependencies | 151 exhaustive-deps warnings | remaining-gaps FE #5 |
| M | Money formatting | 30 hardcoded ₹ literals | remaining-gaps FE #6 |
| M | Dates | 158 raw `toLocale*` | remaining-gaps FE #7 |
| M | Glass coverage | PM pages par `useTheme` coverage kam | remaining-gaps FE #8 |
| M | A11y overlays | AlertDialog focus trap missing; bespoke overlays | remaining-gaps FE #9 |
| M | Code-splitting | Recharts 8 files static, calendar static | remaining-gaps FE #10 |
| M | Validation | zod sirf 3 files | remaining-gaps FE #11 |
| L | Dead code | `leads/policies/subscriptions/locale` libs, `types/cms.ts`, stray `image.png`, dev pages, old DnD | remaining-gaps FE #12 |
| L | Duplicates | `employeesApi` x2, doc-template libs x2, `ScheduleInterviewModal` x2, `useCurrency` x2 | remaining-gaps FE #13 |
| L | Orphan route | `/operations/projects` (sidebar `/projects` par) | remaining-gaps FE #14 |
| L | Dev artifacts | `/documents/test`, `debug-permissions.html`, `image.png` | remaining-gaps FE #15 |

## P1 Backlog (snapshot 2026-12-18)

Source: [`docs/audit/2026-12-18-improvement-task-list.md`](../audit/2026-12-18-improvement-task-list.md). A1 (deploy pipeline) ka bada hissa `fac74d0` hardening commit me address ho chuka hai (hard-fail migrate, pre-deploy pg_dump, N-1 rollback) — audit file ka evidence us commit se pehle ka hai.

| Priority | Workstream | Task | Evidence/pointer |
|----------|-----------|------|------------------|
| P1 | Ops | ~~A2 Quality gates CI me (PR workflow)~~ | resolved 2026-12-18: PR triggers + docs-links job |
| P1 | Ops | ~~A3 Backup + DR automation (scheduled backup, uploads)~~ | scripts ready 2026-12-18 (backup.sh uploads + install-backup-cron.sh); server install pending |
| P1 | Ops | ~~A4 Restore drill record + RPO/RTO doc~~ | drill PASS 2026-12-18, record okf/setup-architecture.md |
| P1 | Ops | ~~A5 Deploy rollback + concurrency (frontend rollback missing)~~ | resolved 2026-12-18: frontend N-1 + rollback.sh |
| P1 | Ops | A6 Hardcoded secrets hatao + rotate | task-list A6 |
| P1 | Ops | ~~A7 Dependencies patch + Node LTS~~ | Node 22 done 2026-12-18; residual major-gated advisories accepted (user decision 2026-12-18) |
| P1 | Testing | B1 Integration test layer (real Postgres) | task-list B1 |
| P1 | Frontend | C1 Portal identity lifecycle (forgot/change password, no plaintext) | task-list C1 |
| P1 | Frontend | C2 Mobile pass top-10 dense pages + mobile search | task-list C2 |
| P1 | Frontend | C5 Shared EmptyState + error/retry pattern | task-list C5 |
| P1 | Product | D1 Notifications coverage + preferences | task-list D1 |
| P1 | Product | D2 First-run onboarding | task-list D2 |
| P1 | Product | D3 Settings gaps (timezone/locale, geo-fence UI, ledger lock, security page, broken link) | task-list D3 |
| P1 | Product | D4 Accounting completion (expense approvals UI, reconciliation UI, credit notes, GSTR-1) | task-list D4 |

P2/P3 backlog usi file me hai.
