# Project Management Module — Deep Audit & Advanced Roadmap (2026-12-14)

**Scope:** project/task management poora module (backend engine, frontend UX, cross-module integration, portal collaboration). **Method:** 3 parallel deep explorers line-level code read + main agent synthesis. **Baseline:** commit `1345639`+ uncommitted portal team work. Har finding code-verified hai (file paths dev reports me); ye doc synthesis hai.
**Note:** 2026-12-12 ke Phase A/B batches me kai issues pehle hi fix ho chuke hain (financial masking, timers, bulk events, SSRF, aggregates, project access) — is report me sirf **abhi bache hue** gaps/issues hain.

---

## 1. Executive Summary

Module **feature-rich** hai (projects, kanban, sprints, epics, milestones, wiki, files, timesheets, timers, automation, portal collaboration, SOW, Slack/Teams) lekin **teen structural kamiyaan** hain:

1. **PM engine "connected ERP" nahi hai:** milestone ka amount kabhi invoice nahi banta, approved timesheet hours payroll/P&L me nahi jate, project revenue me draft invoices bhi jud jate hain, aur `actualRevenue/actualExpenses` kabhi likhe hi nahi jate.
2. **Collaboration realtime layer unsafe/incomplete hai:** socket rooms bina auth ke join hote hain, internal comment content portal clients tak wire par jata hai, aur client team members ko in-app notifications mil hi nahi sakti.
3. **Frontend ka spine kamzor hai:** ~850-line boards duplicate hain, shared socket listeners ek modal band hote hi wipe ho jate hain, permission matrix do sources se drift karti hai, aur kai lists silently 50 tasks par truncate hoti hain.

**Sabse zyada ROI wala kaam:** (a) socket auth + payload filtering, (b) milestone→invoice aur timesheet→P&L linkage, (c) financials ko sachchai par lana, (d) shared board/drawer extraction, (e) permission single-source.

---

## 2. Current Capabilities (jo aaj maujood hai)

- **Projects:** CRUD, members (employees) + client team members, milestones (create; portal review), sprints, epics, backlog (sprint assignment), wiki notes, files/documents, financials (masked), SOW PDF, subscription-invoice side-effect for `news_cms`.
- **Tasks:** status/priority/type/tags/story points/position/dates/parent-subtasks/epic/sprint/milestone, legacy assignee + multi `TaskAssignee` + `TaskClientAssignee`, attachments, comments (internal flag, mentions), history, filters/search/pagination (cap 1000), counts, bulk status, kanban, deep link, portal task board.
- **Timesheets/timers:** manual/bulk entries, billable inherit, scoped list, timer start/pause/resume/stop (12h cap, unique running timer), submit/approve/reject (per-entry classification, self-approval denied).
- **Automation:** 6 triggers × 4 actions (email, in-app, Teams, Slack), 7 recipient types, conditions, logs, SSRF-guarded webhooks.
- **Realtime:** project/company/user rooms with events for task/comment/timer/milestone/note/sprint/epic/member/timesheet.
- **Portal:** client login (main + team member), project access resolver, task collaboration, client assignees (API), milestone review, history.
- **Integrations:** Slack/Teams inbound, automation outbound, email notifications (task-assign emails to client members), global search (projects/tasks **missing**), audit (partial).

---

## 3. Kamiyaan (Gaps) — teen dimensions

### 3.1 Data model / PM depth (backend)

| Gap | Aaj | Value | Size |
|-----|-----|-------|------|
| Task dependencies/blockers | `TaskLink` model hai par API/cycle-check/UI nahi (dead) | Sequencing, blocked badges, Gantt | M |
| Custom statuses/workflows per project | Hardcoded `todo/in-progress/review/done` | Team-specific workflow, portal-safe stages | L |
| Custom fields | Fixed columns | Client-specific data bina schema churn | L |
| Task templates / recurring tasks | Nahi (sirf TASK_REMINDER) | Repeatable ops | M |
| Checklists | Nahi | Subtask-lite steps | M |
| Estimate vs actual time | Sirf `storyPoints`; hours Task se linked nahi | Capacity, billing | S |
| Labels (vs free tags) | `tags String[]` only | Filtering/reporting | S |
| Saved filters/views | Nahi | Power users | M |
| Project templates | Nahi | Fast setup | M |
| Workload/capacity | Nahi | Resource leveling | M/L |
| Sprint velocity/burndown | Sprint par koi metrics nahi | Sprint decisions | M |
| Milestone → invoice link | `Milestone.amount` display-only | Delivery→cash loop | M |
| Watchers API | `TaskWatcher` model dead | Opt-in notifications | S |
| Client-visible task flag | Task par internal/external flag nahi (portal sab tasks dekhta hai) | Client privacy | S |
| Project archive | Hard delete only (orphans data) | Retention | S/M |
| Generic webhooks API | Sirf Slack/Teams automation actions | Integrations ecosystem | M |
| CSV import/export (backend) | FE-only export, cap 1000 | Migration/reporting | M |
| iCal/calendar feed | Nahi | External scheduling | S/M |
| SLA/escalation | Nahi | Support-style PM | M |
| Attachment versioning | `Document.version` never incremented | Audit | S |

### 3.2 Integrations (broken/incomplete)

| # | Integration | Aaj | Needed |
|---|-------------|-----|--------|
| H1 | Milestone → Invoice | amount kabhi bill nahi hota | `Milestone.invoiceId` + "bill milestone" action |
| H2 | Timesheet → Payroll/P&L | zero linkage; hours sirf efficiency me | rate field, cost aggregation, optional payroll variable pay |
| H3 | Project financials | `actualRevenue/actualExpenses` kabhi write nahi hote; invoice aggregate bina status filter (draft/cancelled bhi revenue); FE remaining formula alag | status filter (sent/paid/partial), expenses derive, FE align |
| H4 | Portal payload | `getMyProjects` poora project row (budget, settings webhooks, git path) + invoices + member emails deta hai; milestone amount bina budget permission | explicit select/DTO, member billing routes main-client-only |
| H5 | Socket realtime | bina auth room join; full payloads; internal comments portal tak | JWT handshake + membership + slim/filtered payloads |
| M1 | Teams/Slack inbound | Slack uppercase status `TODO` invalid; reply arg swap; Teams reply stub; outbound token configure nahi ho sakta; `project.ownerId` missing field | status normalize, signature fix, token API, Teams reply implement |
| M2 | Default task notifications | Bina automation rule ke assignment par kuch nahi; multi-assignee sirf primary event | direct assignment email + in-app, saare assignees |
| M3 | Portal → staff notifications | portal issue create par manager ko koi Notification row nahi | notification create |
| M4 | In-app notifications members ko | `Notification.userId` staff-only FK | polymorphic recipient ya alag table |
| M5 | Client assignee UI | API exists, zero frontend usage | task modal + portal issue modal |
| M6 | Contract ↔ Project | schema-only link, na UI na project view | FE selector + project section |
| M7 | Search | projects/tasks/milestones include nahi | globalSearch extension |
| M8 | Audit | project/task mutations partial; TaskHistory sirf status/priority/assignee/description, description text store nahi hota | activity/audit completion |

### 3.3 Frontend UX gaps

| Gap | Aaj | Proposal | Size |
|-----|-----|----------|------|
| Task detail surface | 1221-LOC full-screen modal, Save required, no watchers/links/reactions, no focus trap/Escape/scroll-lock | Right-side **task drawer** + inline autosave + unified activity | L |
| Views | Sirf kanban (+ portfolio table/grid) | Board / List / Timeline / Calendar switcher | L |
| Gantt/task timeline | Roadmap sirf Task-epics; calendar sirf holidays | Task Gantt/timeline (drag dates) | L |
| Quick add | Sirf backlog inline | Board columns, palette, global | S/M |
| Command palette / shortcuts | Global search input only; `M` shortcut broken; Escape modals par nahi | ⌘K palette + shortcut layer | M |
| Saved views / URL filter state | Filters state-only (sirf `?taskId=`) | URL state + save view | S/M |
| Mentions picker | Nahi (backend regex detect) | Lexical mention plugin + picker | M |
| Attachments preview | Sirf links | Inline image/PDF preview + thumbnails | M |
| Bulk edit | Sirf status | Assignee/sprint/priority/delete + select-all by filter | M |
| Export | CSV cap 1000 | XLSX/PDF, async export | M |
| Sprint workspace | Backlog + board filter, koi metrics nahi | Board + burndown + velocity + capacity | L |
| Dashboard widgets | Fixed charts, fake trends | Customizable widget grid | L |
| Workload view | 3 bars per member, `assignedToId`-only, O(n·m) render loops | Heatmap, multi-assignee, memoized | M |
| Timesheets UX | Staff timer sirf detail modal me; project page single approve + `prompt()`; no pagination | Global timer bar, week view, bulk approve with dialogs | M |
| Inline editing | Staff modal Save required | Inline edit on drawer | M |
| Virtualization | Nahi | Long backlog/lists ke liye | M |
| Skeletons | Spinner/text zyadatar | Shared skeleton per surface | S |
| Breadcrumbs / deep links | Partial (sirf board ?taskId=) | Route breadcrumbs, har entity URL-addressable | S/M |
| Glass theme coverage | PM pages me sirf 2 components theme read karte hain (raw bg-white tables/forms) | Shared `Surface` component (`glass-card` vs solid) across PM pages | M |
| A11y | TaskDetailModal no role/trap/esc; custom overlays bespoke; icon buttons partial | Reuse Dialog/Drawer primitives + labels | M |
| Shared formatters | `$` hardcoded, `en-US` Intl, raw toLocaleDateString mixed | `formatCurrency/formatDate` (company currency+locale) | S |
| Confirm/prompt/alert | Mixed native + bespoke modals | `useConfirm` + reason dialogs | S |
| PWA polish | Nahi | Manifest/SW, prefetch, optimistic nav | L |

---

## 4. Issues (bugs/security) jo abhi bhi bache hain

**HIGH**
1. **Socket rooms unauthenticated** (`socket.ts`) + full payload broadcasts (internal comments, milestone amounts) → cross-tenant realtime leak/dup delivery.
2. **Timesheet approve/reject escalation:** hasBasicPermission('Timesheet','update') ko global maana jata hai jabki scope `owned` ho sakta hai → koi bhi owner-scope user company-wide approve kar sakta hai.
3. **Cross-tenant task counts:** `getTaskCounts` me `projectId` pass hote hi company/membership filter drop ho jata hai.
4. **Project update/delete scope/membership ignore:** sirf basic permission; owned-scope user koi bhi project edit/delete kar sakta hai.
5. **Task create foreign relations:** global task-create scope par project company check skip; parentId/epicId/sprintId/milestoneId unvalidated (parent cycles possible).
6. **Portal billing not main-client-only:** member parent client ke invoices/contracts list/pay kar sakta hai (documented rule ke ulta).
7. **Milestone project payload leaks amount** bina `canViewBudget`; portal project row internal settings/git/budget leak (H4).
8. **Backlog/members silent 50-task truncation** (controller default limit 50, koi pagination nahi).
9. **Shared socket listener wipe:** `socket.off('TASK_UPDATED')` bina handler → board realtime dead.
10. **Permission matrix drift/wipe:** settings save `team` module chhod deta hai, hook defaults alag, Members tab gayab ho sakta hai.
11. **Broken contract `/ai/generate-task`:** backend mount hi nahi — har use 404.
12. **Fake portfolio metrics** (hardcoded 0%, fake trends).
13. **XSS risk:** `CommentItem` dangerouslySetInnerHTML bina client sanitization.

**MEDIUM**
- Staff `updateTask` history nahi likhta; permission model 3 sources; project detail ~10 queries + all-tasks load; timer stop non-transactional; portal sees all tasks; unbounded lists (portal tasks, comments, history, notes, sprints, epics); N+1 loops (bulk manager check, doc URLs, scheduler per assignee); task search title-only, `%` unescaped; kanban position recency ke peeche; dates clear nahi ho sakte; clientId project create par unvalidated; duplicate epic concepts/shells; no approver notification on timesheet submit; `getTaskTimers` plural naming; status drift completed/done; dead `TaskWatcher/TaskLink`; automation rule validation/log retention gaps; assigned email ignores recipient; 12h cap accumulated time ignore; timesheet taskId unvalidated; member role unvalidated/last manager removable; `isSuperAdmin` misses Administrator.
- Frontend: TaskDetailModal a11y; custom overlays bypass Dialog; no gating on mutating UI; multi-assignee blind spots; fetch waterfalls per tab; search spam per keystroke; no typed PM API layer; currency/date inconsistency; fixed fetch caps; portal board no renderClone/pagination; build gates off (lint+TS ignore, no ESLint config); dead UI/imports.

**LOW:** debug logs, invalid Tailwind `bg-slate-150`, bottom imports, roadmap abs/clamp, fake issue keys, 4-status board hides legacy statuses, select-all only loaded page, dropdown keyboard, chart `doing` key mismatch, fixed board height mobile.

---

## 5. Advanced + Smooth Roadmap

### Phase P1 — Trust & safety (pehle ye; backend + minimal FE)
1. **Authenticated sockets** (JWT handshake, room membership, slim payloads, internal comments/amounts filter) `M`
2. Timesheet decision scope fix (use `scope.all` for global) `S`
3. Project update/delete scope+membership; task relation scope helper + parent cycle detection; task-count company filter `M`
4. Portal billing main-client-only + project payload DTO + milestone amount masking `M`
5. Shared project socket hook (FE listener wipe) `S`
6. Single permission source (`lib/project-permissions.ts`) + settings matrix merge + mutating UI gating `M`
7. Backlog/members fetch cap fix `S`
8. `/ai/generate-task`: backend implement ya UI hatao `S`
9. Real portfolio metrics ya fake numbers remove `S`
10. Comment sanitization `S`

### Phase P2 — Connected ERP (delivery → cash → payroll)
11. **Milestone → Invoice** (`Milestone.invoiceId`, bill action, portal visibility) `M`
12. **Timesheet → project P&L + payroll variable pay** (rate field, approved-hours cost, optional payroll component) `L`
13. Project financials sachchai (status filter, expenses derive, FE formula align) `S`
14. Contract↔Project wiring (FE selector + project section) `S`
15. Client-visible notifications (polymorphic recipient ya alag table) + portal NotificationCenter + automation recipients/mentions me client members `M`
16. Default task assignment notifications (saare assignees) + portal issue → staff notification `S`
17. Client assignee UI (staff task modal + portal issue modal) `M`
18. Slack/Teams fixes (status normalize, reply signature, token API, Teams reply) `M`
19. Search me projects/tasks/milestones `S`

### Phase P3 — PM depth (advanced)
20. Task dependencies API + cycle check + blocked badges + timeline `M`
21. Per-project workflow/custom statuses (portal mapping ke saath) `L`
22. Sprint metrics (velocity/burndown/capacity endpoints + workspace UI) `L`
23. Estimate hours + logged rollups; workload/capacity endpoint + heatmap `M`
24. Saved views/filters (backend model + FE) `M`
25. Project activity table (full audit trail) + history improvements (real description diff) `M`
26. Task templates + recurring tasks (scheduler materialization) `M`
27. Custom fields + checklists `L`
28. Project templates + soft archive `M`
29. Generic outbound webhooks (signed, retries, delivery log) `M`
30. CSV import/export endpoints `M`

### Phase P4 — Frontend smoothness
31. **Task drawer** with inline autosave, watchers, links, attachment preview, unified activity `L`
32. **Shared `TaskBoard`** component (project + global) + List view + saved views + URL filter state `L`
33. Command palette (⌘K) + shortcut layer + focus trap everywhere `M`
34. Quick add + bulk edit expansion `M`
35. Global timer bar (TopHeader) + timesheet week view + bulk approve on project page `M`
36. Mentions picker + attachment previews `M`
37. Workload heatmap (multi-assignee) + members O(n·m) memoize `M`
38. Glass theme pass via shared `Surface` + formatters (`formatCurrency/formatDate`) + replace confirm/prompt/alert `M`
39. Virtualized backlog/list/table; async export `M`
40. Portal board parity (renderClone, pagination, keyboard) `M`
41. Orphan routes cleanup (`/operations/projects`), dead UI/imports remove `S`
42. PWA polish (manifest/SW, prefetch, optimistic nav) `L`

---

## 6. Recommended Execution Order (short)

1. **P1 items 1–10** (safety + lying numbers) → QA → commit.
2. **P2 items 11–19** (connected ERP) → QA → commit.
3. **P3 items 20–30 + P4 items 31–42** interleaved by user priority (backend pehle jahan FE depend karta hai).

Portal team (P1-P7) already complete hai; is report ka P1 socket/auth kaam uski notifications phase ka prerequisite hai.
