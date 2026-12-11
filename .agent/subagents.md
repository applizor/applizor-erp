# Sub-Agent System — Kaunsa Kaam Kaun Karega

Is repo me kaam karne wale agents ke liye routing. Rule simple hai: **jo kaam khud ek step me
verify karke ho jaye wo main agent khud kare; jo exploration/implementation bada aur independent
ho wo subagent ko context ke saath delegate karo; review hamesha dusri nazar se karao.**

## Available Subagents (OpenCode harness)

| Agent | Kab use karo (is repo ke examples) |
|-------|-----------------------------------|
| `explore` | Sirf padhna hai, badalna nahi: "payroll ke saare routes/service exports nikalo", "schema me X model ke relations batao". Thoroughness specify karo (quick/medium/very thorough). |
| `general` | Multi-step researched kaam jo explore se aage badhkar synthesis maange: "in 3 modules ke Gotchas ek summary me lao aur cross-check karo" |
| `backend-developer` | Server-side implementation: naya endpoint/controller/service, payroll/accounting bugfix, Prisma schema+migration design |
| `frontend-developer` | UI implementation: naya page, component refactor, portal/public pages, form/table patterns |
| `database-architect` | Schema design, migration planning, tenant isolation, indexing/transaction safety (123-model schema par koi bhi structural change) |
| `database-administrator` / `database-optimizer` | DB infra/perf: slow queries, EXPLAIN, connection issues, backup/restore procedures |
| `api-designer` | Naya API surface design, versioning, auth patterns, OpenAPI — implementation se pehle |
| `code-reviewer` | Code quality/security review kisi bhi bade change ke baad (fresh context, khud se alag) |
| `security-auditor` | Security/compliance audit: auth/RBAC holes, public endpoints, secrets handling (is repo me known holes list module files me hai) |
| `multi-agent-coordinator` | Jab 3+ subagents ko ek saath chalana ho aur unke beech coordination/handoff plan chahiye ho |

Skills (process) subagents ke upar orchestrate karte hain — main agent decide karta hai; kuch
zaroori mappings: naya feature → `brainstorming` pehle, phir `writing-plans`; bug → `systematic-debugging`; implementation → `test-driven-development`; completion claim se pehle → `verification-before-completion`; badi deletion/migration → `gravitas-highstakes` checkpoint.

## Routing Table (task → pehla kadam)

| Task type | Pehle ye padho | Kaun karega |
|-----------|----------------|-------------|
| Kisi module ko samajhna / naya dev onboarding | `okf/modules/<module>.md` + `okf/index.md` | `explore` (agar codebase scan chahiye) |
| Naya feature (backend+frontend) | design doc banao → module files → `writing-plans` | main plan banaye; implementation tasks `backend-developer` + `frontend-developer` (independent hisson me parallel) |
| Bugfix | concerned module Gotchas → `systematic-debugging` → failing test pehle | main ya `backend/frontend-developer`; verify `code-reviewer` |
| DB schema change | `okf/backend-map.md` + module model section | `database-architect` design, phir implementation + migration |
| API design | `okf/routing-map.md` + module routes | `api-designer` spec, phir implementation |
| Security review | module files ke Gotchas (holes pehle se documented hain) | `security-auditor` |
| Documentation update | concerned module file + recon patterns | main agent khud (template consistency ke liye) ya `general` |
| Deployment prep | `okf/setup-architecture.md` + `TASK_TRACKER.md` | main agent `bash scripts/preflight.sh` chalaye; fail ho to deploy nahi |

## Delegate Karne Ke Rules

1. **Poora context do** — subagent fresh context se shuru hota hai: repo absolute path, exact files/dirs, kya output chahiye (format samet), kya nahi chhedo (scope lock).
2. **Parallel jab independent ho** — module-wise explorations ek saath bhejo (jaise is setup ki 9-cluster exploration hui thi). Ek dusre par nirbhar kaam serial rakho.
3. **Verify karke lo** — subagent ki report ko khud shell/grep se cross-check karo (counts, paths, endpoints). Galat report mili to wapas usi ko follow-up bhejo with sessionID.
4. **Ek kaam, ek agent** — same subagent ko dobara wahi kaam mat do; follow-up chahiye to sessionID reuse karo.
5. **Review alag rakho** — jisne implement kiya wo review na kare; bade change par `code-reviewer` fresh context me, ya kam se kam main agent ka alag re-read pass.
6. **Destructive kaam delegate mat karo bina checkpoint** — delete/migrate/deploy par pehle user confirmation (gravitas-highstakes), phir hi kisi agent ko do.

## Is Setup Me Kya Hua Tha (reference)

2026-12-11 documentation setup me: 9 `explore` subagents parallel chaley (backend core, database,
hrms, payroll+accounting, crm+projects, recruitment+lms+docs, auth/platform/settings/portal,
shared services, frontend shell) → main agent ne merged `.agent/recon-inventory.md` banayi
(sab counts khud shell se verify karke) → wahi inventory fresh `okf/` docs ki neev bani.
Yehi pattern aage bade explorations ke liye reuse karo.
