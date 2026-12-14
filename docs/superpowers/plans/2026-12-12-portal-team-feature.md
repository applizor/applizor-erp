# Client Portal Team Feature — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: subagent-driven ya executing-plans. Steps checkbox style me. **Ye plan abhi sirf planning ke liye hai** (night run me N6) — implementation alag approval ke baad.
> **Design source:** `docs/superpowers/specs/2026-12-12-module-audit-portal-team-design.md` (Phase 2 sketch, user-approved "Full collaboration") + portal readiness map in `docs/audit/2026-12-12-full-audit-report.md`.

**Goal:** Client (customer company) apne portal se apni team ke members bana sake (invite/login), aur company team + client team milkar same project par role-based kaam kar sake — company ka `ProjectMember` system untouched rahe.

**Architecture:** Do naye identity/authorization layers: `ClientTeamMember` (portal sub-identity, main `Client` ke neeche) aur `ProjectClientMember` (project-wise membership + role flags). Ek dynamic `accessibleProjectWhere(actor)` resolver har portal handler ke hard-coded `project.clientId` checks ko replace karega. `authenticateClient` actor-aware hoga (`client` vs `client_member`) aur company context set karega. Billing surfaces sirf main client ko.

**Tech Stack:** Express+Prisma (backend), Next 14 portal pages (frontend), Jest unit tests, Prisma migration.

---

## Global Constraints (locked decisions)

- **Email uniqueness:** `ClientTeamMember.email` globally unique store hogi; invite par app-level check ki wahi email kisi `Client` (main portal identity) me pehle se na ho. Isse portal login hamesha deterministic rehta hai (pehle main Client, phir member) aur purana `findFirst` ambiguity double nahi hoti.
- **Token type claim:** `generateToken(id, type?: 'staff' | 'client' | 'client_member')` optional claim add karega. Purane tokens (claim ke bina) legacy behaviour se chalte rahenge (middleware id se lookup karta hai). Secret abhi same rahega (Phase B me separate ho sakta hai).
- **Billing rule:** Invoices/quotations/contracts ke portal endpoints sirf `actorType === 'client'` (main client) ke liye. Members ko 403/404. Documented behaviour: TC-POR-05.
- **Notifications:** Phase 1 email-only (existing email service), in-app member notifications Phase 2.5 (Notification.userId staff FK hai).
- **Project membership:** `ProjectClientMember` alag model — `ProjectMember` (employee) ko chhedna nahi hai. Task assignment bhi alag join `TaskClientAssignee` (TaskAssignee.userId staff FK hai).
- **Scope lock:** Har task sirf listed files touch kare; git commit/push user ke bina nahi.

## File Structure

```
backend/prisma/schema.prisma                      ← 3 naye models + 2 optional columns (migration ke saath)
backend/prisma/migrations/<ts>_client_portal_team/ ← nayi migration
backend/src/utils/portal-access.ts                ← accessibleProjectWhere(actor), resolveActor, isMainClient
backend/src/middleware/client.auth.ts             ← actor resolution + company context
backend/src/utils/jwt.ts                          ← optional type claim
backend/src/controllers/client.auth.controller.ts ← login Client OR member
backend/src/controllers/client-team.controller.ts ← NAYA: staff-side team CRUD
backend/src/controllers/portal-team.controller.ts ← NAYA: main-client team management
backend/src/controllers/portal.controller.ts      ← project.clientId checks → resolver (billing pages main-only)
backend/src/controllers/portal.task.controller.ts ← create/update/assign/comment/history actor-aware
backend/src/routes/client.routes.ts               ← staff team routes
backend/src/routes/portal.routes.ts               ← portal team routes
backend/src/routes/project.routes.ts              ← ProjectClientMember add/remove/list
backend/src/controllers/project.controller.ts     ← client members section
backend/src/services/email.service.ts             ← member invite email sender
frontend/app/portal/team/page.tsx                 ← NAYA: main client team settings
frontend/app/portal/layout.tsx                    ← Team menu item (main client only)
frontend/app/(main)/clients/[id]/page.tsx         ← client team tab (staff)
frontend/app/(main)/projects/[id]/members/page.tsx← client team section
frontend/lib/api/portal-team.ts                   ← NAYA: typed portal team API
frontend/lib/portal-access.ts                     ← NAYA: isMainClient/role flags helper (FE)
backend/tests/unit/portal/                        ← access resolver, login, project scoping, task assign, billing deny tests
```

---

### Task P1: Schema + migration + access resolver (foundation)

**Files:** `backend/prisma/schema.prisma`, nayi migration, `backend/src/utils/portal-access.ts`, test `backend/tests/unit/portal/portal-access.test.ts`

**Models (exact fields):**
```prisma
model ClientTeamMember {
  id              String   @id @default(uuid())
  companyId       String
  clientId        String
  name            String
  email           String   @unique
  password        String?
  status          String   @default("invited") // invited | active | disabled
  invitedBy       String?  // main Client.id
  lastLogin       DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  company         Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)
  client          Client   @relation(fields: [clientId], references: [id], onDelete: Cascade)
  projectMembers  ProjectClientMember[]
  taskAssignments TaskClientAssignee[]
  comments        TaskComment[]
  history         TaskHistory[]
  @@index([companyId, clientId])
}
model ProjectClientMember {
  id                  String  @id @default(uuid())
  projectId           String
  clientTeamMemberId  String
  role                String  @default("member") // manager | member | viewer
  canManageTasks      Boolean @default(false)
  canReviewMilestones Boolean @default(false)
  canUploadDocuments  Boolean @default(false)
  canComment          Boolean @default(true)
  canViewBudget       Boolean @default(false)
  joinedAt            DateTime @default(now())
  project             Project @relation(fields: [projectId], references: [id], onDelete: Cascade)
  clientTeamMember    ClientTeamMember @relation(fields: [clientTeamMemberId], references: [id], onDelete: Cascade)
  @@unique([projectId, clientTeamMemberId])
}
model TaskClientAssignee {
  id                 String @id @default(uuid())
  taskId             String
  clientTeamMemberId String
  task               Task   @relation(fields: [taskId], references: [id], onDelete: Cascade)
  clientTeamMember   ClientTeamMember @relation(fields: [clientTeamMemberId], references: [id], onDelete: Cascade)
  @@unique([taskId, clientTeamMemberId])
}
// TaskComment: clientMemberId String? + relation (existing clientId ke saath coexist)
// TaskHistory: clientMemberId String? (actorType already string ['user'|'client'] → 'client_member' add)
```
Company/Client/Project/Task back-relations schema me add karna zaroori hai (Prisma validate).

**Resolver (`portal-access.ts`):**
- `type PortalActor = { actorType: 'client' | 'client_member'; clientId: string; memberId?: string; companyId: string }`
- `accessibleProjectWhere(actor)`: main ⇒ `{ clientId: actor.clientId }`; member ⇒ `{ clientMembers: { some: { clientTeamMemberId: actor.memberId } } }`.
- `getProjectAccess(actor, projectId)`: project + (main: clientId match) ya (member: ProjectClientMember row) → `{ project, membership?: ProjectClientMember, isMainClient }` ya null.
- Tests: main client sab apne projects; member sirf assigned; dusre client ka project null; dusri company null.

### Task P2: Token type claim + actor-aware middleware + login

**Files:** `backend/src/utils/jwt.ts`, `backend/src/middleware/client.auth.ts`, `backend/src/controllers/client.auth.controller.ts`, test `backend/tests/unit/portal/portal-login.test.ts`

- `generateToken(id, type?)` → payload `{ userId, ...(type && { type }) }`; staff callers `'staff'`, client login `'client'`, member login `'client_member'` (auth.controller/sso call sites update, behaviour same).
- `authenticateClient`: verify → if claim `client_member`: member findFirst `{id: userId, status:'active'}` include client+company → actor set; else existing Client lookup (legacy tokens claim-less → Client first, phir member id se, dono na mile to 401). `companyContextStore.run({companyId: client.companyId, userId: clientId})` set karo (storage prefixing bug bhi fix hota hai). `req.portalActor` + purane `req.clientId/req.client` backward-compatible rakho (main client ke liye).
- Login: email se pehle `Client` (active+portalAccess) password check; na mile to `ClientTeamMember` (active). Invited/disabled reject. `lastLogin` update. Response `user.type = 'client' | 'client_member'`, `clientId`, `name`, `companyName`, role flags.
- Tests: member login; main login; disabled reject; wrong password; legacy token (no claim) abhi bhi Client se resolve; company context set verify.

### Task P3: Portal project scoping via resolver (no billing change yet)

**Files:** `backend/src/controllers/portal.controller.ts` (getMyProjects, dashboard, milestones, project documents), `backend/src/controllers/portal.task.controller.ts` (project checks in create/list/update/members/upload/detail/comments/status/history)

- Har `project.clientId === req.clientId` check → `getProjectAccess(req.portalActor, projectId)`. Members ko sirf apne member projects milte hain; main client ko sab.
- Project list: main ⇒ clientId se; member ⇒ `clientMembers` join se.
- Member dashboard counts sirf accessible projects se.
- Tests: member project list isolation (dusra project 403/404), main sees all.

### Task P4: Task collaboration for members

**Files:** `backend/src/controllers/portal.task.controller.ts`, `backend/src/controllers/task.controller.ts` (staff-side assignee display), test `backend/tests/unit/portal/portal-task-members.test.ts`

- Portal create: `clientAssigneeIds?: string[]` (sirf members jo project ke `ProjectClientMember` me hain); validate karke `TaskClientAssignee` rows.
- Portal update: same assignee set replace (sirf `canManageTasks` ya main client).
- Comment: agar actor member hai to `TaskComment.clientMemberId` set karo (clientId null), warna `clientId` (main). Parent same-task validation reuse hoti hai (T4b fix).
- Status approve/reject: `canManageTasks` ya main client.
- Staff task payload (`getTaskById`, `getTasks`): client assignees include (`clientAssignees: {clientTeamMember}`) taaki UI dikha sake.
- History: member actor `actorType 'client_member'` + clientMemberId.
- Tests: member assign only in-project; foreign member id reject; comment authorship; canManageTasks false par update 403.

### Task P5: Staff-side team management APIs

**Files:** `backend/src/controllers/client-team.controller.ts` (new), `backend/src/routes/client.routes.ts`, `backend/src/controllers/project.controller.ts` + `backend/src/routes/project.routes.ts`, `backend/src/services/email.service.ts`

- `GET /api/clients/:id/team` (Client/read), `POST /api/clients/:id/team` invite `{name,email}` (Client/update): email unique + not-in-Client check → create `invited` + temp password (crypto) + email `sendPortalTeamInvite`. `PUT /api/clients/:id/team/:memberId` `{status}` disable/activate, `DELETE`. Company scope hamesha `{clientId, companyId}`.
- `GET /api/projects/:id/client-members`, `POST` `{clientTeamMemberId, role, flags}` (Project/update + callerCanManageTeam guard jo T4a me hai), `PUT /:memberId`, `DELETE /:memberId`.
- Tests: invite duplicate email 409; cross-company clientId 404; project member add foreign member 400; disable member portal login block.

### Task P6: Portal team management UI + staff UI

**Files:** `frontend/app/portal/team/page.tsx` (new), `frontend/app/portal/layout.tsx`, `frontend/lib/api/portal-team.ts` (new), `frontend/lib/portal-access.ts` (new), `frontend/app/(main)/clients/[id]/page.tsx`, `frontend/app/(main)/projects/[id]/members/page.tsx`

- Portal Team page sirf main client (admin) ko: members list, invite form (name+email), disable/enable, per-project role assign (project select → member select → role flags), resend invite.
- Portal layout: "Team" menu sirf main client ko (`user.type === 'client'`).
- Members ke liye portal pages: role flags se buttons hide (canManageTasks → create/edit; canReviewMilestones → milestone review; canUploadDocuments → upload). `lib/portal-access.ts` helper.
- Staff: client detail par "Team" tab (list/invite/disable), project members page par "Client team" section (add/remove/role flags).
- Verify: `npx tsc --noEmit` (pre-existing errors only) + `next build` orchestrator.

### Task P7: Notifications email + tests + docs

**Files:** `backend/src/services/email.service.ts` (member ko task assigned / document status email), `okf/modules/portal-public.md`, `okf/modules/projects-tasks.md`, `okf/test-cases.md` (TC-POR-05..08), `TASK_TRACKER.md`, `PROGRESS.md`

- Email-only notifications; in-app Phase 2.5 documented.
- Test cases add karo: member login, project isolation, billing deny, invite duplicate, disable blocks login.
- Docs update module files me.

---

## Review Focus

- Main client ka broad access (sab projects) na toote jab member logic add ho.
- Billing endpoints par members ka koi bhi rasta na khule (invoices/quotations/contracts/export/pdf/pay).
- Portal login ambiguous email par deterministic rahe (unique constraints + lookup order).
- `authenticateClient` company context set karne se existing portal handlers ka behaviour na bigde (scoping double filter na kare).
- Existing staff task APIs par client assignee add karne se payload shape break na ho (additive only).
- Invite flow me temp password response me na aaye (sirf email me) — T1 ka rule.

## Non-Goals

- In-app member notifications (Phase 2.5), client team ka billing access, cross-client collaboration, member ke liye socket realtime auth (separate task), multi-country i18n of invite emails.
