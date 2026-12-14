# Design: Full Module Audit + Improvement Roadmap, phir Client Portal Team Feature

Date: 2026-12-12
Status: Approach approved by user (order + portal depth + audit scope questions, answered 2026-12-12)
Baseline: `83a51cd` on main (documentation setup commit, pushed)

## Intent / Why

System chal raha hai lekin user chahta hai isey **advanced, super-fast aur lite** banana hai —
usey pehle sach pata hona chahiye: har module me bugs kahan hain, best practices kahan follow
nahi hui, multi-country support asal me kitna hai vs dikhta kitna hai, aur speed kahan atakti hai.
Saath me ek concrete feature: **client portal adhoora hai** — aaj client ki ek hi login hai aur
projects me sirf company Employees member ban sakte hain. Client apne team members portal me add
kar payega, unhe apna login milega, aur company team ke saath milkar projects par kaam hoga.

## Approved Order (user decision)

1. **Phase 1 — Full audit + improvement roadmap** (is design ka pehla hissa): har module ek-ek karke
   check hoga bugs, best practices, security, performance aur multi-country ke dimensions par.
   Output: ek severity-ranked report + phase-wise improvement roadmap (implementation is phase me
   nahi — user priority dekhkar phase-wise hoga).
2. **Phase 2 — Client Portal Team feature (full collaboration)**: audit ke baad is feature ka
   detailed plan banega (is doc me architecture sketch diya hai) aur implement hoga.
3. **Phase 3+ — Roadmap implementation**: audit report se prioritized fixes/improvements, user ke
   saath priority lock karke ek-ek phase.

## Goals — Phase 1 (Audit)

Har module (14 module files wala map) in dimensions par check hoga:

1. **Correctness/Bugs**: logic errors, edge cases, race conditions, galat totals, status drift,
   shadowing, broken FE↔BE contracts (okf me documented known issues se aage, line-level naye bugs).
2. **Security**: auth/authz gaps, unauthenticated endpoints, mass-assignment, token handling,
   secrets exposure, injection/raw-SQL, company scoping leaks. (Known holes se aage naya kuch mile to alag se mark.)
3. **Best practices / code quality**: layering violations (controllers me business logic, apne
   PrismaClient instances), duplication (do systems ek hi kaam ke), dead code, inconsistent
   patterns (responses, validation, permissions), error handling, logging/monitoring gaps.
4. **Performance ("super fast, lite")**: N+1 queries, missing indexes, poori list fetch karke
   in-memory filter, count/sum loops, sync external calls on request path, bundle size / client JS
   weight, image/PDF pipeline, cache ka abhav (exchange rates, permissions, statutory config har
   request par DB), pagination misses. Har finding me **measure karne ka tareeka** bhi likha hoga
   (kyunki abhi koi perf numbers exist nahi karte — pehle measure, phir optimize wala roadmap hoga).
5. **Multi-country support (gehra check)**: statutory rules per country, tax engines (TDS India-hardcoded,
   GST India-specific posting names CGST/SGST/IGST, PT state slabs), compliance exports (EPFO/ESIC India-only),
   currency/exchange, locale/timezone (stub check), COA templates per country, date/fiscal-year assumptions
   (calendar vs Apr–Mar), salary/offer templates per country. Har jagah mark hoga: **kya country-ready hai,
   kya India-locked hai, kya aadha hai**.
6. **Frontend/UX**: components pattern consistency, duplicate libs, bundle/code-splitting, data fetching
   waterfalls, a11y basics jahan dikhe.

Output format: `docs/audit/2026-12-12-full-audit-report.md` —
executive summary, severity-ranked findings per module (evidence: file path + function/line area,
impact, suggested fix, effort S/M/L), multi-country matrix, performance section (bottlenecks +
measure-first plan), aur **improvement roadmap** (Phase A quick wins, Phase B structural, Phase C advanced).
Koi code change is phase me nahi hoga (report + doc updates hi).

## Goals — Phase 2 (Portal Team, full collaboration)

### Aaj kya hai (verified)

- Client ek hi identity hai: `Client` record par password + portalAccess; login par wahi JWT format jo staff ka hai (bina type claim).
- Projects me membership sirf `ProjectMember.employeeId` (Employee FK) — client team member project member ban hi nahi sakta.
- Portal tasks `createdClientId` se bante hain; task assignment sirf staff Users ko hota hai (`TaskAssignee.userId`).
- Client ke projects portal me `Project.clientId` se dikhte hain — client ke paas team/sub-users ka koi model hai hi nahi.

### Design sketch (full collaboration — builder details plan me lock honge)

**Naya model `ClientTeamMember`**: companyId + clientId (parent client), name, email (per-client unique — design me final), hashed password, status (invited/active/disabled), invitedBy (main client contact), lastLogin. Main Client login **client admin** ki tarah team manage karega; members apne login se portal use karenge.

**Project membership**: naya `ProjectClientMember` (projectId + clientTeamMemberId, role manager/member/viewer, flags jaise canManageTasks / canReviewMilestones / canUploadDocuments; billing/financials default hidden). Alag model isliye taaki `ProjectMember` (employee) ko na chhedna pade. Access rule: project portal me dikhega agar (a) logged-in main client hai aur project usi client ka hai, ya (b) member us project ka `ProjectClientMember` hai. Company team members page par client team tab se inhe add/remove + role set hoga.

**Kaam karna**: portal task create/assign me client members bhi assignees ho payenge (naya `TaskClientAssignee` join ya existing pattern ka extension — plan me decide), comments par authorship member-wise dikhegi (`TaskComment.clientMemberId` optional, existing clientId ke saath), milestone review role-based hoga, documents upload/download member ke project access se gated hoga.

**Auth**: portal login Client aur ClientTeamMember dono ko support karega; tokens me **type claim** (`client` / `client_member`) add hoga taaki staff/portal/member alag pehchane ja sakein (purane tokens backward-compatible resolve honge). Member invite: client admin email+role dega → welcome email temp password ke saath (existing portal credentials flow jaisa) — ya member khud password set kare (invite link) — plan me ek choose hoga, default email invite.

**Staff side**: project members UI me client team section; client detail page par team list view (company dekh sake kaun client team me hai). **Notifications scope**: pehle phase me email (task assigned/document status jaisi existing patterns) rakhenge; in-app portal notifications agar bane to Phase 2.5.

### Phase 2 non-goals abhi

Billing/invoice visibility member-wise split nahi (members ko client ke invoices dikhne ka rule plan me lock hoga — default: sirf admin ko billing, members ko sirf projects/tasks/docs), client team ka recruitment/HRMS access bilkul nahi, cross-client collaboration nahi (member sirf apni client company ke projects me).

## Constraints

- Phase 1 me **code change zero** — sirf report. Quick security fixes bhi is phase me nahi (user ne roadmap-only chuna hai); report me unhe Phase A me sabse upar rakhenge.
- Har finding code evidence ke saath — file/location, asal behavior. Andaaza severity inflate nahi hogi; joystick: Critical = data loss/security/stuck money flow, High = roz ke kaam me galti/blocker, Medium = workaround hai, Low = cleanup.
- Audit subagents sirf padhenge (explore mode), koi file edit nahi. Main agent cross-verify karega (counts/grep) aur report synthesize karega.
- Portal team implementation se pehle alag plan + user approval (is doc ka sketch approval ka matlab design direction hai, implementation details plan phase me lock honge).
- Scope lock: ROADMAP items implement karna is design ka hissa nahi — har phase ke liye user priority + alag approval.

## Approaches Considered

**Order:**
- A. Audit pehle → portal team → roadmap phases (**CHOSEN**) — pehle sach, phir feature sahi jagah, phir improvements.
- B. Portal team pehle — feature jaldi, lekin audit ke bina design me purani galtiyan (token format, scoping leaks) repeat hone ka risk.
- C. Dono parallel — tez, par design decisions adhoore audit par lene padte.

**Portal team depth:**
- A. Full collaboration (**CHOSEN**) — member logins, project roles, task assignment, comments, milestone review.
- B. Lite (login+view+comment) — chhota, par "milkar kaam karna" wala maksad aadha reh jata.
- C. Sirf design doc abhi — build baad me; user full depth chahta hai isliye reject.

**Audit scope:**
- A. Report + roadmap (**CHOSEN**, koi code fix is phase me nahi).
- B. Report + quick security fixes saath me — user ne roadmap-only chuna (fixes Phase A me prioritized refresh honge).

## Builder's Freedom (plan me settle hoga)

- Audit clusters ki exact baant (module groups) aur har cluster ke checklist items.
- Severity/effort labels ke exact definitions report template me.
- Portal team plan me: invite mechanism (temp password email vs set-password link), member email uniqueness scope, `ProjectClientMember` role flags exact set, task assignment ke liye join model vs extension, token type claim + secret alag karna hai ya nahi, billing visibility default.
- Performance measurement approach report me propose hogi (kahan timer/log lagana, kahan EXPLAIN, kahan bundle analyzer) — implementation nahi.

## Success Criteria

Phase 1:
- [ ] 14 modules + cross-cutting (auth/security/perf/multi-country) sab covered, har finding evidence ke saath.
- [ ] Multi-country matrix: per area (statutory, tax, compliance, currency, locale/timezone, COA, fiscal calendar) ready/India-locked/aadha status.
- [ ] Roadmap phases A/B/C user ke saamne, har item par effort + impact.
- [ ] Koi production code change nahi (git status se proof).

Phase 2 (baad me plan hoga):
- [ ] Portal team models + migration, login, team management, project roles, task collaboration — test cases `okf/test-cases.md` me TC-POR-* update ke saath.
- [ ] Preflight gate green ke saath feature merge-ready.

## Non-Goals (abhi)

- Audit findings fix karna (Phase 3 roadmap se hoga).
- Multi-country ko "poora support" banana — pehle matrix + design proposals, implementation baad me.
- Performance rewrite (cache/queue/index changes) — pehle measure plan.
- Portal redesign (UI overhaul) — team feature existing portal patterns par hi banega.
