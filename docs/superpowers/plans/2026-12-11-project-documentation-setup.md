# Fresh Project Documentation Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Applizor ERP ki saari purani bikhri docs (okf/, docs/, .agent/rules duplicates) hata kar code-verified fresh single-source documentation setup banana — har module, routing, rules, sub-agents, handoff, changelog ke saath.

**Architecture:** Recon pehle code se (routes/controllers/services/prisma/frontend dirs), phir archive+delete, phir core maps, phir module files batch-wise ek hi template par, aakhir me rules/AGENTS/HANDOFF/CHANGELOG + cross-check verification. Code ko haath nahi lagega — sirf docs files.

**Tech Stack:** Markdown, git, shell (`ls`/`grep`/`find`/`wc`), Prisma schema (backend/prisma/schema.prisma), Next.js app-router (frontend/app).

**Spec:** docs/superpowers/specs/2026-12-11-project-documentation-setup-design.md

## Global Constraints

- Delete scope (user-approved): saare purane `.md` delete; `.docx/.pdf/.sql` → `archive/` folder.
- `docs/superpowers/` (specs + plans process record) cleanup se bahar rahega.
- Code change zero: backend/src, frontend/app, prisma schema — kuch modify nahi. Sirf docs.
- Har number/path code se verified hoga (`ls backend/src/routes` = 68, `grep -c "^model " schema.prisma` = 123, frontend dirs). Purane docs se number copy nahi hoga.
- Commits sirf user confirmation ke baad; bina puche `main` pe commit nahi.
- Untracked local files (test_*.png, backend/scripts/*.js, .playwright-mcp/) ko touch nahi.
- Module file template fixed: Purpose → Frontend pages → Backend (routes/controllers/services) → Prisma models → Permissions → Key flows → Gotchas → Related files.
- Addendum (Task 9–11): `okf/test-cases.md` catalog, `scripts/preflight.sh` deployment gate, `TASK_TRACKER.md` status tracker — teeno isi setup ka hissa hain.
- Gate rule: koi bhi working module FAIL/Pending hai to preflight non-zero exit (deployment blocked). Server/DB unavailable ho to smoke result SKIP likha jayega, PASS nahi.
- Jhootha pass forbidden: jo test run nahi hua woh tracker me Pass nahi likha jayega; har Pass ke saath command + date evidence.

## Review Focus

- Hallucinated path: doc me likha route/page/model code me exist na kare — Task 8 cross-check se pakda jayega (har listed path `ls`/`grep` se verify).
- Binary loss: delete se pehle `.docx/.pdf/.sql` archive/ me move + listing verify, warna business blueprint/backup gaya.
- Module miss: koi route file ya frontend section kisi module file me na aaye — Task 1 inventory vs Task 8 coverage check (68 routes saare mapped).
- Broken routing: AGENTS.md/HANDOFF me jinke link hain woh files exist karein — Task 7+8 link check.
- Number drift: 119 vs 123 model jaisi purani galti — saare counts Task 1 ke commands se, Task 8 par dobara run karke match.
- Jhootha PASS: server/DB band ho ya test run hi na hua ho aur tracker/gate me module Pass dikh jaye — Task 10 gate SKIP alag report karega, Task 11 me bina evidence Pass forbidden.

---

### Task 1: Code Inventory Recon (verified facts)

**Files:**
- Create (temp, baad me absorb): `.agent/recon-inventory.md`

**Interfaces:**
- Consumes: backend/src/{routes,controllers,services}, backend/prisma/schema.prisma, frontend/app/**, package.json (backend/frontend ports/scripts), docker-compose*.yml
- Produces: module → {frontend dirs, route files, controllers, services, models} mapping jo Task 3–6 use karenge; counts: routes 68, models 123 (commands se confirm).

- [ ] **Step 1:** Commands run karke inventory likho: `ls backend/src/routes`, `ls backend/src/controllers`, `ls backend/src/services`, `grep "^model " backend/prisma/schema.prisma`, `find frontend/app -maxdepth 3 -type d`, dono package.json ke scripts/ports, `grep -E "^(services:|  [a-z])" docker-compose.yml`.
- [ ] **Step 2:** Parallel explore subagents (module clusters: HRMS+Payroll, Accounting+CRM, Projects+Recruitment+LMS+Helpdesk, Platform+Settings+Portal+Documents) se har cluster ki file lists confirm karwao. Main agent `.agent/recon-inventory.md` me consolidate kare.
- [ ] **Step 3: Verify** — har route file ka naam kisi ek module cluster me mapped hai (68/68); model list count = grep count.
- [ ] **Step 4:** Ek bhi file delete/edit nahi is task me (recon read-only). Commit nahi.

### Task 2: Archive Binary + Delete Purane MD

**Files:**
- Move: `docs/*.docx`, `docs/*.pdf`, `docs/db_backup.sql` → `archive/`
- Delete: `okf/**/*.md` (18), `docs/*.md` (12, superpowers/ chhod ke), `.agent/rules/*` + `.agent/rules.md` + `.agent/workflow.md` (purane duplicates), `PROJECT_DETAILS.md`
- Keep/Replace later: `AGENTS.md`, `README.md` (Task 7 me fresh honge — abhi delete nahi, taaki beech me context bacha rahe)

**Interfaces:**
- Consumes: Task 1 inventory (kya delete hai final list)
- Produces: saaf slate; `archive/` me binary files ki listing.

- [ ] **Step 1 (high-stakes checkpoint):** `git status --porcelain` dekho — tracked docs hi delete ho rahe hain, code dirty nahi. Gravitas-highstakes skill load karke checkpoint follow karo.
- [ ] **Step 2:** `mkdir -p archive && mv docs/*.docx docs/*.pdf docs/db_backup.sql archive/` phir `ls archive/` se verify (4-5 files dikhni chahiye: 3 docx, 1 pdf, 1 sql).
- [ ] **Step 3:** Purane MD delete karo `rm` se (okf/, docs/*.md superpowers exclude, .agent/rules/, PROJECT_DETAILS.md). `docs/superpowers/` untouched.
- [ ] **Step 4: Verify** — `find okf docs -name "*.md" | grep -v superpowers` khaali; `git status --porcelain` me sirf docs deletions + archive moves, koi backend/frontend code file nahi.
- [ ] **Step 5:** Commit sirf user bole to: `docs: archive old binary docs and remove stale markdown`.

### Task 3: Core Maps (index, setup, routing, backend, frontend)

**Files:**
- Create: `okf/index.md`, `okf/setup-architecture.md`, `okf/routing-map.md`, `okf/backend-map.md`, `okf/frontend-map.md`

**Interfaces:**
- Consumes: Task 1 inventory
- Produces: master map jisse module files (Task 4–6) linked honge; saare counts yahi se other files copy karenge.

- [ ] **Step 1:** `okf/index.md` — architecture table (Backend Express+Prisma+PG port 5000, Frontend Next port 3000, docker services package/docker-compose se), bundle structure tree, module table (module → file → models/pages/routes counts), quick reference.
- [ ] **Step 2:** `okf/setup-architecture.md` — prerequisites, env vars (`.env.example` hai to usse, warna code grep se), run commands (backend/frontend package.json scripts se verbatim), docker-compose services, DB/Redis/S3/email/payment integrations, deploy scripts list (deploy-ubuntu.sh, setup.sh...).
- [ ] **Step 3:** `okf/routing-map.md` — frontend routes (frontend/app dirs, (main) group + portal/careers/login public) aur backend API base routes (server.ts me mount paths grep karke) module-wise tables.
- [ ] **Step 4:** `okf/backend-map.md` — 123 models module-wise grouped list, 68 route files → controller → service mapping table, middleware/socket/swagger note.
- [ ] **Step 5:** `okf/frontend-map.md` — layout/contexts, components dirs count, lib/api modules, hooks. Paths `ls` se verified.
- [ ] **Step 6: Verify** — har file me jo count likha hai woh command output se match; andar ke saare relative links exist karte hain (`ls` har linked path).

### Task 4: Module Files Batch 1 (auth-rbac, platform-saas, settings, hrms)

**Files:**
- Create: `okf/modules/auth-rbac.md`, `okf/modules/platform-saas.md`, `okf/modules/settings.md`, `okf/modules/hrms.md`

**Interfaces:**
- Consumes: Task 1 inventory, Task 3 template/counts
- Produces: 4 module files fixed template par.

- [ ] **Step 1:** `auth-rbac.md` — auth.routes, role.routes, auth middleware, JWT/SSO (sso.routes, SamlConfig model), User/Role/RolePermission/UserRole models, login/forgot-password pages, permission modules.
- [ ] **Step 2:** `platform-saas.md` — superadmin pages, platform.routes, subscription/subscription-plan routes, Company/Branch/TenantPlan/TenantSubscription models, plan limits.
- [ ] **Step 3:** `settings.md` — settings/company/user/role(email/storage/payment config pages), settings.routes, services consumption.
- [ ] **Step 4:** `hrms.md` — sabse bada module: employee/department/position/employeeTeam/attendance-leave/shift/shift-roster/policy/holiday/exit/performance/asset routes + hrms/* pages + models (Employee, Attendance, Leave*, ShiftRoster...). Gotchas: roster-validator, leave-accrual services.
- [ ] **Step 5: Verify** — batch ke har route file/path inventory me mapped; koi path bina `ls` ke nahi likha.

### Task 5: Module Files Batch 2 (payroll, accounting, crm-sales, projects-tasks)

**Files:**
- Create: `okf/modules/payroll.md`, `okf/modules/accounting.md`, `okf/modules/crm-sales.md`, `okf/modules/projects-tasks.md`

**Interfaces:**
- Consumes: Task 3 core maps, Task 4 template
- Produces: 4 module files.

- [ ] **Step 1:** `payroll.md` — payroll/salary-structure/salary-component/tax-declaration routes, payroll.service + payroll-accounting posting flow, StatutoryConfig/SalaryTemplate/EmployeeSalaryStructure models, payroll/* pages, compliance exports.
- [ ] **Step 2:** `accounting.md` — accounting/coa-template/reconciliation/invoice/payment/expense/currency routes, COA/journal/reports flows, LedgerAccount/JournalEntry*/Invoice*/Transaction models, accounting/* + invoices/payments pages.
- [ ] **Step 3:** `crm-sales.md` — client/clientCategory/lead/quotation(+template, public)/contract(+template)/sales routes, client/lead/quotation/contract pages, SalesTarget.
- [ ] **Step 4:** `projects-tasks.md` — project/task/timesheet/automation routes, AutomationRule services, operations/* pages, ActiveTimer/socket realtime note.
- [ ] **Step 5: Verify** — same as Task 4 Step 5.

### Task 6: Module Files Batch 3 (recruitment, lms, documents, helpdesk, portal-public, platform-services)

**Files:**
- Create: `okf/modules/recruitment.md`, `okf/modules/lms.md`, `okf/modules/documents.md`, `okf/modules/helpdesk.md`, `okf/modules/portal-public.md`, `okf/modules/platform-services.md`

**Interfaces:**
- Consumes: Task 1 inventory
- Produces: baaki 6 module files; iske baad 68/68 route files kisi na kisi module me covered.

- [ ] **Step 1:** `recruitment.md` — recruitment routes (jobs/candidates/interviews/offers controllers), recruitment/* pages.
- [ ] **Step 2:** `lms.md` — course/class/lecture/student/enrollment/exam routes, lms/* pages, Exam*/LectureProgress models.
- [ ] **Step 3:** `documents.md` — document/document-template/contract-template/certificate/experience-letter routes, document.engine + pdf.service, letterhead continuation rules summary (purane doc se sirf code-verified hisse), templates pages.
- [ ] **Step 4:** `helpdesk.md` — ticket.routes, Ticket/TicketComment/TicketMessage models, helpdesk/* pages.
- [ ] **Step 5:** `portal-public.md` — portal.routes + portal.upload, invoice-public, quotation-public controllers, portal/* + careers pages (client-facing auth alag).
- [ ] **Step 6:** `platform-services.md` — email/notification/automation(execution)/integration/search/audit/upload/bulk-import routes + services (queue, scheduler, socket, storage, slack/teams), jo kisi module me nahi aaya woh yahan.
- [ ] **Step 7: Verify** — 68 route files ka coverage check: `ls backend/src/routes` har naam kisi module file me mention hai.

### Task 7: Rules, Sub-agents, AGENTS.md, README

**Files:**
- Create: `.agent/rules/development-rules.md`, `.agent/rules/ui-rules.md`, `.agent/rules/agent-rules.md`, `.agent/subagents.md`
- Rewrite: `AGENTS.md`, `README.md`

**Interfaces:**
- Consumes: Task 3–6 file names (routing table ke targets), global rules (already loaded AGENTS.md global)
- Produces: agent system; purane `.agent/rules` ke useful rules code/current docs se verify karke nayi 3 files me (verbatim copy nahi).

- [ ] **Step 1:** `development-rules.md` — backend/frontend conventions code me jo dikhe (Prisma migrations rule, API response style server/utils se, permission module add karne ke steps summary, testing commands package.json se).
- [ ] **Step 2:** `ui-rules.md` — page header standard, styling (tailwind config), permission-based UI hide, shadcn patterns components se; purane UI docs ke sirf abhi bhi sahi hisse.
- [ ] **Step 3:** `agent-rules.md` — zero-hallucination, scope lock, OKF pehle padho, code verify, subagent kab use karo.
- [ ] **Step 4:** `.agent/subagents.md` — available subagents table (explore, general, code-reviewer, backend/frontend developer, database-*, security-auditor, api-designer...) task-type → agent mapping + skills routing.
- [ ] **Step 5:** `AGENTS.md` fresh — OKF loader order + "Task → pehle ye file padho" table (payroll fix → payroll.md, nayi API → routing-map + backend-map, UI work → ui-rules + frontend-map, docs update → yehi setup). Frontmatter OKF style rakho.
- [ ] **Step 6:** `README.md` fresh short — project kya hai, setup 5 lines me, docs map links.
- [ ] **Step 7: Verify** — AGENTS routing table ke saare targets exist karte hain.

### Task 8: HANDOFF + CHANGELOG + Final Verification

**Files:**
- Create: `HANDOFF.md`, `CHANGELOG.md`

**Interfaces:**
- Consumes: saari upar ki files
- Produces: completion evidence.

- [ ] **Step 1:** `HANDOFF.md` — current state (HEAD 7dff1f4 synced), is setup me kya hua, pending/next suggestions, gotchas (pdf/gotenberg, env, DB host), "navi session me pehle kya padho".
- [ ] **Step 2:** `CHANGELOG.md` — Unreleased section: "2026-12-11: docs overhaul — purani okf/docs/.agent rules hata kar fresh code-verified single-source set; binary docs archive/ me."
- [ ] **Step 3: Final verification commands run karo aur output note karo:**
  - `git status --porcelain` → sirf docs/archive/AGENTS/README/HANDOFF/CHANGELOG paths, backend/frontend code zero changes.
  - `ls backend/src/routes | wc -l` (68) vs routing-map/module coverage.
  - `grep -c "^model " backend/prisma/schema.prisma` (123) vs backend-map count.
  - Saare internal links: har md me referenced relative paths `test -f` se exist check (script ya manual list).
  - `ls archive/` binary files intact.
- [ ] **Step 4:** Summary user ko: changed files list, verification outputs, unverified items (agar koi), commit suggestion (user decide karega).

---

### Task 9: Test-Case Catalog (har module)

**Files:**
- Create: `okf/test-cases.md`

**Interfaces:**
- Consumes: Task 4–6 module files (flows/permissions wahi se)
- Produces: module-wise TC list — TC-ID (TC-HRMS-01...), scenario, type (Auto/Manual/Smoke), expected result, pass criteria. Task 10 aur 11 isi par chalenge.

- [ ] **Step 1:** Har module ke liye minimum: 1 happy-path, 1 permission-negative (bina permission 403/forbidden UI), 1 module-specific flow (payroll: run→approve→post; accounting: invoice→payment→journal; hrms: leave apply→approve→balance; crm: lead→quotation→contract; LMS: enroll→exam; recruitment: job→candidate→offer).
- [ ] **Step 2:** Type assign karo sach ke hisab se: backend logic jo DB-free testable → Auto (Jest); API flow jo server par chalega → Smoke (verify-features.sh pattern); frontend page behavior → Manual checklist.
- [ ] **Step 3: Verify** — har module file ka naam catalog me hai, har module par ≥3 TCs, koi TC aisa nahi jiska endpoint/page code me na ho (Task 1 inventory se cross-check).

### Task 10: Executable Backend Tests + Preflight Gate Script

**Files:**
- Create: `backend/tests/unit/*.test.ts` (sirf DB-free pure-logic areas — recon me jo milein: roster-validator, leave-accrual calculation, statutory/payroll calculation helpers jaise)
- Create: `scripts/preflight.sh`
- Modify: `okf/setup-architecture.md` (deploy se pehle preflight chalane ki line)

**Interfaces:**
- Consumes: Task 9 catalog (Auto-tagged TCs), Task 8 docs link-check
- Produces: chalta hua gate jo deployment roke/pass kare. Backend jest config pehle se hai: ts-jest preset, testMatch `**/*.test.ts`, `npm test`.

- [ ] **Step 1: Baseline** — `cd backend && npx jest` run karke existing tests ka pass/fail record karo (honest: jo fail hai woh fail hi likha jayega).
- [ ] **Step 2:** Task 9 ke Auto TCs ke liye sirf wohi unit tests likho jinke inputs/outputs DB/bina server ke deterministic hain. Ek test file per area, naam area par (`roster-validator.test.ts` style). Har test: naam me TC-ID.
- [ ] **Step 3: Run** — `cd backend && npx jest` PASS hona chahiye naye tests ke saath (agar purane baseline fail pehle se hain to woh alag se report honge, chhupaye nahi jayenge).
- [ ] **Step 4:** `scripts/preflight.sh` likho — steps: (1) backend jest, (2) backend build (`npm run build` = tsc), (3) frontend lint, (4) frontend build, (5) docs link-check, (6) live smoke sirf agar API up hai (`verify-features.sh`/`test-login.sh` reuse, warna SKIP print). End me summary + `exit 1` agar koi FAIL.
- [ ] **Step 5: Gate khud run karo** (`bash -n scripts/preflight.sh` + full run, lamba build ho to timeout ke saath). Output Task 11 tracker me evidence banega.
- [ ] **Step 6:** `okf/setup-architecture.md` me deploy checklist me "pehle `bash scripts/preflight.sh`, exit 0 bina deploy nahi" line add karo.

### Task 11: Task Tracker + Deploy Signoff

**Files:**
- Create: `TASK_TRACKER.md`
- Modify: `HANDOFF.md` (tracker + gate result ka link/section)

**Interfaces:**
- Consumes: saare tasks ke results, Task 10 gate output
- Produces: ek nazar me pura status — kya pass, kya fail, deploy ready hai ya nahi.

- [ ] **Step 1:** `TASK_TRACKER.md` banao: tables — (a) Setup tasks 1–11 status, (b) Module test status (module | TC count | Auto pass/fail | Manual status | Overall), (c) Deploy-ready summary (counts + YES/NO).
- [ ] **Step 2:** Har row me evidence: command + date + result (gate run, jest output). Jo run nahi hua = Pending/SKIP, Pass kabhi nahi.
- [ ] **Step 3:** `HANDOFF.md` update: tracker link + gate ka result + "deploy se pehle tracker me sab working modules Pass hone chahiye" rule.
- [ ] **Step 4: Verify** — tracker counts Task 10 ke gate output se match; koi module aisa nahi jiska status khaali ho.

---

## Self-Review (spec vs plan)

- Spec goals 1–7 → Tasks 1–8 covered (module files 4–6, routing 3+7, rules 7, subagents 7, handoff/changelog 8, setup 3).
- Addendum goals 8–10 (test cases, pre-deploy gate, tracker) → Tasks 9–11 covered, Review Focus me jhootha-pass line pinned.
- Non-goal code change → Global Constraints + Task 8 git-status proof.
- Delete scope + archive → Task 2 with checkpoint (Review Focus binary-loss pinned).
- No transcript bloat: steps decisions dete hain, file bodies nahi — template fixed hai, content recon se aayega.
