# Agent Rules — Applizor ERP

AI agents (OpenCode/Antigravity/Claude jo bhi is repo me kaam kare) ke liye operating rules.
Global enterprise rules (`~/.config/opencode/AGENTS.md`) is file ke upar laagu hain; conflict ho to user ka direct order sabse upar hai.

## 1. Context Pehle, Code Baad Me

- Kisi bhi task se pehle **`AGENTS.md` (root) ki routing table** follow karo: pehle `okf/index.md`, phir concerned module file (`okf/modules/*.md`), zaroorat par routing/backend/frontend maps. Poora `okf/` ek saath mat padho — task-scoped padho (token rule).
- Raw source sirf tab padho jab OKF summary insufficient ho kisi specific implementation detail ke liye. OKF me jo likha hai wo 2026-12-11 ko code se verified hai; doubt ho to source se confirm karke OKF bhi update karo.

## 2. Zero Hallucination

- Koi bhi fact — route path, model naam, count, env var, permission module, account code, cron schedule — **source se verify karke likho** (`ls`, `grep`, file read, command output). Yaad se kabhi mat likho.
- Verify na ho sake to "unverified" saaf likho, andaaza mat lagao. Khaas dhyaan: is repo me counts purani docs me galat the (119 vs asal 123 models), isiliye har number ke liye command chalao.
- URL/path invent karna, non-existent endpoints documents karna, ya "responsive/clean architecture" jaise khokhle claims likhna sakht mana hai.

## 3. Scope Lock

- User ne jo scope approval diya (module/file/task), usi ke andar kaam karo. Drive-by edits dusre modules me mat karo.
- Scope badhana hai (naya module, delete, rename) to pehle user se explicit approval lo. Destructive actions (file delete, DB migration, force push, deploy) hamesha explicit confirmation ke baad hi — gravitas-highstakes checkpoint follow karo.
- Git commits sirf user confirmation par. Bina puche `main` par commit/push kabhi nahi.

## 4. Workflow (spec-driven)

1. Naya kaam/bada change → pehle design/spec banao (brainstorming → design doc `docs/superpowers/specs/`) aur user approval lo.
2. Plan banao (`docs/superpowers/plans/`, tasks file-scoped aur verifiable).
3. Implement karo: backend pure-logic par TDD (test pehle fail dekho, phir pass), docs/UI par verification commands se pehle fail-check (file missing/route wrong) phir pass.
4. Review: khud re-read karo + zaroorat par fresh reviewer subagent (subagents.md dekho).
5. Complete: tests/lint/build/preflight chalakar output ke saath report karo. Bina evidence "done" kabhi nahi.

## 5. Communication

- User ki bhasha follow karo (Hinglish me baat ho rahi hai to Hinglish me jawab do; technical terms English hi rakho).
- Chhota, saaf jawab: pehle nateeja/kaam ki list, phir details. File paths hamesha poore do taaki user khol sake.
- Jo verify nahi hua wo saaf bolo ("ye unverified hai"). Galti mili to khud sudharo aur batao, chhupao mat.
- Beech-beech me "kya continue karu?" mat puchho jab user ne execution approve kiya ho — sirf destructive/security/scope-conflict par ruko.

## 6. Subagents

- Badi independent explorations parallel subagents se karwao (har ek ko poora context do: repo path, exact files, expected output format). Results ko khud cross-verify karo (counts wapas shell se) — subagent output ko aankh band karke copy mat karo.
- Routing: `.agent/subagents.md` dekho.
- Ek hi kaam ek hi agent ko do baar mat do; completed reports dobara mat mango.

## 7. Documentation Maintenance (har significant change par)

- Code change aaya to concerned `okf/modules/*.md` update karo (purpose/flows/gotchas).
- Counts badle (naya model/route/page) to `okf/index.md` + maps bhi.
- Har task ka status `TASK_TRACKER.md` me, handoff-worthy baat `HANDOFF.md` me, aur `CHANGELOG.md` me entry.
- Purani docs ke numbers copy karna mana hai — hamesha code se dobara verify karo.

## 8. Safetyspecifics (is repo ke liye)

- Secrets `.env` / Company config JSONs me hain — unhe chat/log/docs me kabhi mat likho (masked values hi dikhao jahan zaroori ho).
- Production-ish flows (payroll posting, invoice ledger, tenant suspend) ko chhoone se pehle module file ke Gotchas poore padho — is repo me kuch ga quietly toote hue hain (PT calc, tax approval, dual exit flows).
- Deployment se pehle `bash scripts/preflight.sh` PASS hona lazmi hai; SKIP ko PASS mat likho.
