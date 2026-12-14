# Phase A Security & Money-Integrity Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Execution method already supplied by user: Native (main session implements, one final reviewer).

**Goal:** Audit report ke Critical/High quick-fix items (Phase A) implement karke sabse garambh security aur paisa-wale risks band karna — portal team feature se pehle ye prerequisites hain.

**Architecture:** Har task ek bounded batch hai, apne tests ke saath. Pattern: pehle failing test (mocked Prisma ke saath controller/service logic), phir minimal fix, phir targeted test + full Jest suite + backend build. Ek task = ek commit-ready unit; user confirmation par hi commits (is plan me commit steps user ke "commit kardo" par hi honge).

**Tech Stack:** Express 4 + Prisma 5.22 + PostgreSQL, Jest/ts-jest (mocked `@/prisma/client`), Next.js 14 frontend (kuch tasks me).

**Spec:** docs/audit/2026-12-12-full-audit-report.md (Phase A table) + docs/superpowers/specs/2026-12-12-module-audit-portal-team-design.md

## Global Constraints

- Production behavior changes sirf in tasks me listed files tak; audit ke Phase B/C items is plan me nahi hain.
- Har fix ke saath failing-test-pehle (RED) evidence ledger me; fix ke baad targeted test PASS + full Jest suite PASS.
- Frontend build me `ignoreBuildErrors` hai — har FE task ke baad `npm run build` bhi chalao.
- Secrets: koi credential value chat/log/test output me print mat karo (masked values hi).
- Commits sirf user confirmation par; push uske baad.

## Review Focus

- Privilege escalation attempts: invite/employee-create/register se system role assign karne ki koshish har task me test se pin hogi (T1).
- Secret leakage regression: koi response Company config JSON ya Client.password serialize kare to test/grep pin karega (T2).
- Cross-tenant by-id: har scope-fix me dusre tenant ke id par 403/404 ka negative test hoga (T4/T5).
- Money flows: journal imbalance / duplicate posting / double deduction ke quantified examples tests me honge (T5/T6/T7/T8).
- Breaking legitimate flows: tenant Admin invite, payroll approve happy path, invoice send, portal client sign — har task me happy-path test saath chalega.

---

### Task 1: Auth hardening — invite, role assignment, register fallback

**Files:**
- Modify: `backend/src/controllers/auth.controller.ts` (inviteUser, register, updateUser, login/getProfile only if T2 overlap — yahan sirf invite/register/update), `backend/src/controllers/employee.controller.ts` (roleId create/update), `backend/src/controllers/role.controller.ts` (tenant role naam "Super Admin"/"Platform Admin" banane par rok)
- Test: `backend/tests/unit/controllers/auth-invite.test.ts` (nayi), `backend/tests/unit/controllers/employee-role.test.ts` (nayi)

**Interfaces:**
- Consumes: `PermissionService.hasBasicPermission(user,'User','create')` (existing, `services/permission.service.ts`), Role model (`isSystem`, `companyId`)
- Produces: inviteUser behavior — (a) bina User/create permission 403; (b) roleName diya ho to sirf caller-company ki non-system role milegi, warna 400; (c) response me `temporaryPassword` kabhi nahi (email me jata hai jaisa pehle); (d) seat check: subscription exist kare to limit enforce, na ho to fail-closed nahi — **ruling:** legacy tenants bina subscription ke hain, isliye na ho to invite allow rahega lekin system roles phir bhi blocked (audit ka fail-closed point yahan consciously narrow kiya gaya hai, `TASK_TRACKER` me note hoga)

- [ ] **Step 1:** Failing tests likho (mocked prisma + permission service): Super Admin role se invite → 400; dusri company ki role → 400; bina permission → 403; valid tenant role invite → success aur response body me temporaryPassword absent.
- [ ] **Step 2:** Run → FAIL confirm.
- [ ] **Step 3:** Implement minimal changes in inviteUser + employee roleId validation (role.companyId===caller.companyId && !role.isSystem || platform admin caller) + register Admin fallback sirf `isSystem:true, companyId:null` + role create naming guard.
- [ ] **Step 4:** Run targeted tests PASS; full Jest PASS.
- [ ] **Step 5:** `updateUser` guard: same-company + User/update permission (T9 se pehle yahan minimal company check).

### Task 2: Secrets strip — responses aur audit redaction

**Files:**
- Modify: `backend/src/controllers/auth.controller.ts` (login/getProfile company select), `company.controller.ts` (getCompany safe fields staff ke liye bhi config strip — settings GETs alag se masked dete hain), `invoice-public.controller.ts`, `portal.controller.ts`, `quotation-public.controller.ts` (already safe company select — pattern copy karo), `client.controller.ts` (client serialize me password strip), `backend/src/prisma/client.ts` (audit redaction: `*Config` keys + password fields)
- Test: `backend/tests/unit/controllers/public-payloads.test.ts` (mocked prisma returns, assert response JSON me emailConfig/paymentConfig/storageConfig/ssoConfig/password keys nahi)

**Interfaces:**
- Produces: helper `stripCompanySecrets(company)` (nayi chhoti util `backend/src/utils/company-safe.ts`: config JSON keys remove karke shallow copy) — saare listed call sites isko use karenge. FE ko company ke jo fields chahiye (name, logo, currency, timezone, locale, branding) wo bache rahenge — FE grep se pehle confirm karo kaun se fields use hote hain.

- [ ] **Step 1:** Failing tests: mocked company object ke saath handler response me secret keys absent hon.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement select allowlists (preferred) ya strip helper jahan include select mushkil ho; audit redaction list me `emailConfig|paymentConfig|storageConfig|ssoConfig` + nested bhi.
- [ ] **Step 4:** Run tests PASS + full Jest + backend build.
- [ ] **Step 5:** Grep verification: `grep -rn "company: true"` backend/src in public/portal/auth controllers → baaki bache hue sirf staff-admin contexts me justified hon to list karo final summary me.

### Task 3: Unauthenticated surfaces band karo

**Files:**
- Modify: `backend/src/routes/automation.routes.ts` (3 triggers par `authenticate` + `authorize(['Admin','Super Admin'])`, GET→POST), `backend/src/routes/portal.routes.ts` (login par authLimiter jodo), `backend/src/routes/invoice.routes.ts` (by-id public routes hatao — pehle FE grep confirm karo koi caller nahi hai), `backend/src/routes/contract.routes.ts` (pdf par authenticate), `backend/src/controllers/contract.controller.ts` + `services/contract.service.ts` (portal sign/view me `clientId` ownership service me)
- Test: route-level assertions via grep-based checks + unit test contract sign ownership (mocked prisma: dusre client ke contract par sign → 403/404)

- [ ] **Step 1:** Failing tests: portal sign dusre client ke contract par reject; automation triggers bina auth 401 (router test supertest ke saath mock auth? — feasible na ho to handler-level test + route grep evidence).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run targeted + full Jest + backend build; FE grep for removed by-id public routes (`grep -rn "invoices/.*public" frontend/app` — token routes hi bache hon).

### Task 4: Company-scope sweep (core by-id handlers)

**Files:**
- Modify: `backend/src/controllers/project.controller.ts` (sub-resources assert helper + removeProjectMember + member add/update company checks + financial masking list/detail strip), `task.controller.ts` (comments/history scope reuse getTaskById visibility), `timesheet.controller.ts` (timer ownership employeeId), `performance.controller.ts` (FnF company+permission), `interview.controller.ts` + `offer.controller.ts` (company filters + Recruitment permission checks), `salary-component.controller.ts` (company filter + field whitelist), `quotation.controller.ts` + `lead.controller.ts` (scope-all wheres me companyId AND)
- Test: per-handler mocked tests jahan feasible (removeProjectMember cross-tenant 404, timer pause dusre employee 403, FnF cross-tenant 404)

- [ ] **Step 1:** Failing tests for listed handlers (sample har file se kam se kam 1 negative).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `assertProjectInCompany` helper project.controller me; har listed handler me companyId where.
- [ ] **Step 4:** Run tests PASS + full suite + build.

### Task 5: Journal + Contract guards

**Files:**
- Modify: `backend/src/services/accounting.service.ts` (createJournalEntry: accounts company validation, system-prefix reject, ≥2 lines/aamounts ≥0 validation update jaisi), `backend/src/services/contract.service.ts` (update whitelist fields, companyId required param har method me, sign ordering: company-signed hone par content lock), `backend/src/controllers/contract.controller.ts` (companyId pass karo)
- Test: `backend/tests/unit/services/journal-guards.test.ts` (foreign account id → throw; system ref manually entry → throw; happy path balanced entry pass), contract whitelist test

- [ ] **Step 1:** Failing tests.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests PASS + suite + build. Note: existing accounting.service.test.ts ke mocked tx shapes ke hisab se mocks adjust karo bina assertions kam kiye.

### Task 6: Payment verification hardening

**Files:**
- Modify: `backend/src/controllers/payment.controller.ts` (verify company-scoped lookup via invoice.companyId, amount/currency compare Cashfree+PayPal+Razorpay captured amount, overpay guard createPaymentLink + recordPayment), `backend/src/controllers/platform.controller.ts` (subscription verify: orderId binding — notes.checkoutOrderId mismatch par reject (fallback khatm), amount compare), `backend/src/server.ts` (express.json rawBody capture sirf webhook routes ke liye verify option), webhook handlers (raw body HMAC + timingSafeEqual + fail-closed jab secret empty)
- Test: `backend/tests/unit/controllers/payment-verify.test.ts` (mocked gateway fetch + prisma: amount mismatch reject, cross-tenant order reject, overpay reject)

- [ ] **Step 1:** Failing tests.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement stepwise: pehle verify guards (no raw-body change), phir raw body + signature (server.ts verify callback sirf `/api/payments/webhook` aur platform webhook paths ke liye rawBody save kare).
- [ ] **Step 4:** Tests PASS + suite + build. Gateway sandbox unavailable hai — tests mocked honge, live gateway verification manual rahega (tracker note).

### Task 7: Leave quick fixes

**Files:**
- Modify: `backend/src/controllers/leave.controller.ts` (updateLeaveStatus tx + conditional transition + reject-from-approved restore + status whitelist; createLeaveRequest overlap detection + admin-assign target-company/target-eligibility checks), `backend/src/controllers/leave-carry-forward.controller.ts` (permission check + shared prisma client + tx) — **full leave engine rewrite Phase B me hai, yahan sirf integrity fixes**
- Test: `backend/tests/unit/controllers/leave-transitions.test.ts` (mocked: approved→reject restore called, overlap reject, cross-tenant target reject)

- [ ] **Step 1:** Failing tests.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with $transaction inside updateLeaveStatus (status conditional updateMany count check + balance increment/decrement prisma increment se).
- [ ] **Step 4:** Tests PASS + suite + build.

### Task 8: Payroll quick fixes (approve journal, PT, toggles, TDS skip)

**Files:**
- Modify: `backend/src/controllers/payroll.controller.ts` (approve: bulk builder reuse — ensured accounts PF2400/ESI2410/PT2420/TDS2300 + other deductions Cr Salaries Payable, company-scoped fetch), `backend/src/services/statutory-rule.service.ts` (evaluateSlab: object unwrap by ptState/default + null max → Infinity; calculateAllDeductions ptState forward; slab employer=0 for tax category), `backend/src/services/payroll.service.ts` (toggle deletion exact codes pf/epf nahi substring; getStatutoryConfig create defaults pf/esi true — existing configs untouched), `backend/src/controllers/payroll.controller.ts` process skip-set me TDS include
- Test: existing payroll.service.test.ts me additions (PT object slab with ptState → 200; CPF not deleted when only PF off... wait CPF is SG: pf toggle off must not delete cpf key; approve journal balance test via mocked prisma tx capturing lines sum Dr=Cr for ESI case)

- [ ] **Step 1:** Failing tests (PT object-form, CPF toggle, approve balanced with ESI 157 example).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests PASS (existing PF/ESI/PT tests bhi green rehne chahiye) + suite + build.

### Task 9: Settings & company write guards

**Files:**
- Modify: `backend/src/routes/settings.routes.ts` (GET email/payment/storage/logs: `checkPermission('Company','read')`; POST/PUT/DELETE/test: `checkPermission('Company','update')`), `backend/src/routes/company.routes.ts` (PUT/logo/signature/letterhead: Company/update), `backend/src/routes/sso.routes.ts` (SAML config save: Company/update), `backend/src/routes/auth.routes.ts` (PUT /:id updateUser: User/update — T1 me company check ke saath)
- Test: route grep evidence + middleware behavior existing checkPermission tests se (naya test sirf agar harness ho; warna build + manual note tracker me)

- [ ] **Step 1:** Verify FE settings pages Admin role se hi use hote hain (sidebar Company module gated hai) taaki legit flow na toote.
- [ ] **Step 2:** Implement route middleware.
- [ ] **Step 3:** Backend build PASS; note tracker me manual verification pending.

### Task 10: Frontend quick fixes

**Files:**
- Modify: `frontend/app/(main)/lms/courses/page.tsx` (hooks hoist/split views), `frontend/app/(main)/superadmin/*/page.tsx` (AccessDenied gating — shared check jaisa Sidebar use karta hai), `frontend/hooks/useProjectPermissions.ts` (manager/lead default matrix), `frontend/components/NotificationCenter.tsx` (socket.off handler-ref + poll sirf disconnected par — minimal), delete dead: `frontend/lib/api/{cms,tickets,sales}.ts`, dead components list audit se (har ek pehle grep zero-import confirm karke), remove deps `@react-pdf/renderer` (0 imports) + `moment` → calendar page dateFnsLocalizer
- Test: frontend build PASS (lint SKIP rahega config nahi hai); har delete se pehle import grep output ledger me

- [ ] **Step 1:** LMS hooks fix + build.
- [ ] **Step 2:** Superadmin gating + project matrix + socket fix + build.
- [ ] **Step 3:** Dead code/deps cleanup + build + `npm install` lock update (package.json/lock diff sirf un deps ka ho).

### Task 11: Query logging prod-off + dead backend deps

**Files:**
- Modify: `backend/src/prisma/client.ts` (log prod me `['warn','error']`), `backend/package.json` (bcrypt, sharp, libreoffice-convert, express-validator hatao — zero-import grep pehle)
- Test: build PASS; grep zero imports dobara confirm

- [ ] **Step 1:** Grep confirm all four deps zero imports in backend/src.
- [ ] **Step 2:** Implement + `npm install` lock sync.
- [ ] **Step 3:** Backend build + full Jest PASS.

### Task 12: Email atomic claim

**Files:**
- Modify: `backend/src/services/email.service.ts` (`processSingleQueuedEmail` shuru me atomic claim: `updateMany({where:{id, status:'pending'}, data:{status:'processing'}})` count 0 ho to return; failure par claimed snapshot attempts se pending/failed; success par sent)
- Test: `backend/tests/unit/services/email-claim.test.ts` (mocked prisma: do concurrent calls me sirf ek claim jeet-ta hai — claims count assert; provider send mock-count 1)

- [ ] **Step 1:** Failing test.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement claim + status processing handling sweep me (stuck processing reaper: updatedAt/lastAttempt purana ho to pending wapas — EmailLog schema me lastAttempt hai, usi se).
- [ ] **Step 4:** Tests PASS + suite + build.

### Task 13 (GATED): Committed dumps/secrets git cleanup

**Files:** `archive/db_backup.sql`, `backend/backup_*.sql`, `uploads/*` tracked files, `.gitignore`
- [ ] **STOP**: Ye task user confirmation ke bina execute nahi hoga. Options: (a) sirf working-tree se hatao + gitignore (history me password hashes rahenge), (b) history rewrite (destructive, sab clones prabhavit). Pehle user decision.
- Agar (a) approve ho: `git rm --cached` dumps + gitignore entries (`*.sql` dumps, uploads/) + seed password env-var based document karo (code change alag se).

---

## Self-Review

- Spec coverage: report Phase A A1–A16 sab tasks me mapped (A15 = T13 gated; A16 = T12; A-freeze items jaise subscription expiry, SAML replay lib, checkout table — ye Phase B hain jaanbujh kar, plan me note hai).
- Step scan: har task me failing test pehle, phir implement, phir suite — koi "TBD" nahi; T9/T3 kuch route tests grep/build evidence par hain kyunki route-harness maujood nahi — honestly marked.
- Consistency: T1 produces role-validation rule jo T4/T9 reuse karte hain; T2 strip helper T3/T4 ke portal fixes se pehle aata hai isliye order sahi hai.
- Proportion: plan spec se chhota hai; koi code bodies nahi, sirf decisions.
