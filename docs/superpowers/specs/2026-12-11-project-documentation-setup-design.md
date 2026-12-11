# Design: Fresh Project Documentation Setup (Single Source)

Date: 2026-12-11
Status: Approved approach (user picked A + delete scope + sub-agent scope via questions)
HEAD at design time: `7dff1f4` on `main`, already synced with `origin/main`

## Intent / Why

Purani documentation teen jagah bikhri hai (`okf/`, `docs/`, `.agent/rules/` duplicates) aur
code se peeche hai (likha 119 models, asal 123; modules missing). AI agents aur naye
developers ko ek hi jagah, code-verified, module-wise sahi context mile — "kis module me
kya hai", routing, rules, handoff aur changelog — taaki har task se pehle poora codebase
tokhna na pade aur purani galat docs confuse na karein.

## Goals

1. Har module ki ek module-file: purpose, frontend pages, backend routes/controllers/services,
   Prisma models, permissions, key flows, gotchas — numbers code (`ls`/`grep`/schema) se verified.
2. Full routing knowledge: frontend route map + backend API route map, module-wise.
3. Ek hi source of truth: `okf/` fresh. Root `AGENTS.md` loader + task→file routing table.
4. Rules saaf: `.agent/rules/` me sirf 3 files — development, UI, agent rules (duplicates khatam).
5. Sub-agent system doc: `.agent/subagents.md` — kaunsi task → kaunsa subagent/skill, kab delegate karo.
6. `HANDOFF.md` (current state, pending, gotchas) + `CHANGELOG.md` (fresh, aaj se history).
7. Setup/architecture doc: stack, ports, env, docker, run/deploy commands — package.json /
   docker-compose se verified.

## Non-goals

- Code change, bugfix, refactor — ye sirf documentation setup hai. Code me koi badlav nahi.
- Purane docx blueprint content ko markdown me convert karna (binary archive rahega).
- `openspec/` workflow shuru karna is task me (folder baad me alag change se).
- Untracked local files (test screenshots, backend/scripts/*.js, `.playwright-mcp/`) ko chhedna.

## Anti-goals (fail = agar...)

- Purane numbers/text copy karke "fresh" naam dena (drift wali docs).
- Binary business docs (docx/pdf/sql) bina archive delete karna.
- Aisi file banana jiska path code me exist hi na karta ho (hallucinated routes/pages).
- Duplication nayi jagah le aana (same rule 3 files me).

## Constraints

- Delete scope (user-approved): saare purane `.md` delete; `.docx/.pdf/.sql` → `archive/` folder.
  Tracked files git history se recoverable hain, phir bhi archive safe side hai.
- `docs/superpowers/` (ye design + plan process record) cleanup se bahar rahega.
- Global AGENTS.md rules laagu: low-token, zero hallucination (har fact code se verify),
  evidence before completion (counts/commands run karke dikhana).
- Project AGENTS.md purani OKF-loading instruction ko nayi routing table se replace karega
  (bmad-project-context / writing-for-agents ke hisab se).

## Approaches Considered

- **A. Single source fresh `okf/` (CHOSEN)** — Ek jagah sach, duplication khatam, AGENTS loader
  simple. Tradeoff: ek bada one-time rewrite; purane docs ka kuch unique content (jaise
  permission-module how-to ke kuch hisse) code se re-verify karke hi aayega, verbatim nahi.
- B. Purane refresh — kam mehnat, par teen jagah duplication aur drift problem bani rehti.
- C. `docs/` + `okf/` alag — zyada maintenance, hamesha drift risk. User ne reject kiya.

Files (A):

```
AGENTS.md                  loader + task→doc routing table (fresh)
README.md                  short project intro + docs map (fresh, purana replace)
okf/index.md               master module map
okf/setup-architecture.md  stack/ports/env/run/deploy
okf/routing-map.md         frontend routes + backend API routes
okf/backend-map.md         schema(123 models)/services/controllers map
okf/frontend-map.md        pages/components/API-client map
okf/modules/*.md           auth-rbac, platform-saas, settings, hrms, payroll, accounting,
                           crm-sales, projects-tasks, recruitment, lms, documents,
                           helpdesk, portal-public, platform-services(email/notification/
                           automation/audit/search/integration)
.agent/rules/development-rules.md
.agent/rules/ui-rules.md
.agent/rules/agent-rules.md
.agent/subagents.md        routing: task → subagent/skill + kab delegate
HANDOFF.md  CHANGELOG.md
archive/                   purane .docx/.pdf/.sql (docs/ se move)
```

## Key Decisions (user-approved)

- Approach A, single source `okf/`.
- Delete: purane MD sab delete; binary (docx/pdf/sql) `archive/` me.
- Sub-agents: routing doc + agent rules (victual config files nahi).

## Builder's Freedom (plan me settle hoga)

- Module files ki exact list naam recon ke baad (code ke route/page/model clusters se).
- Har module file ka template (Purpose/Pages/API/Models/Permissions/Flows/Gotchas/Related files).
- Recon ke liye parallel explore subagents (module clusters) — facts wahi se, synthesis main agent.
- Verification: generated maps vs code counts script se cross-check (route files 68,
  models 123, frontend dir list) before completion claim.

## Success Criteria

- [ ] Purane MD delete, binary archive me, `git status` me sirf docs changes (code untouched).
- [ ] Har module file code-verified numbers ke saath; koi hallucinated path nahi.
- [ ] AGENTS.md routing table har task type ko sahi file par bhejti hai.
- [ ] 3 rule files + subagents routing + HANDOFF + CHANGELOG exist aur index se linked.
- [ ] Verification commands run + output summary me.

## Addendum (2026-12-11, user addition — scope me shamil)

User ne teen cheezein aur jodi hain:

8. **Test cases har module ke banege** — `okf/test-cases.md` catalog (TC-ID, module,
   scenario, manual/auto, expected result). Jahan harness ready hai wahan executable
   tests bhi: backend Jest (`npm test`, `backend/tests/unit/*.test.ts`, ts-jest preset
   pehle se hai). Frontend me koi test framework nahi hai (sirf `lint` + `build`) —
   frontend test depth user question se confirm hogi, default manual checklist + gate me.
9. **Pre-deployment gate** — `scripts/preflight.sh`: jitne modules working hain, sab
   PASS hue bina new deployment nahi hoga. Gate fail = non-zero exit. Root ke existing
   smoke scripts (`verify-features.sh`, `test-login.sh`) live tier me reuse honge —
   server band ho to result SKIP hoga, PASS nahi (jhootha pass forbidden).
10. **Task tracker** — `TASK_TRACKER.md`: har task/module ka status
    (Pending/WIP/Pass/Fail/Blocked), test-case mapping, evidence (command + date),
    deploy-ready summary. HANDOFF isse link karega.
