---
type: Module
title: Projects, Tasks, Timesheets & Automation
description: Project delivery (members/milestones/sprints/epics/notes), kanban tasks with realtime + automation triggers, timers→timesheets approval, project rules engine (6 triggers × 4 actions), Slack/Teams integrations.
tags: [projects, tasks, timesheets, automation, kanban, timers]
timestamp: 2026-12-11T00:00:00Z
---

# Projects, Tasks, Timesheets & Automation

## Purpose

Kaam ki delivery: projects with members/milestones/sprints/epics/wiki, tasks kanban (standalone bhi),
live timers jo timesheets me badalte hain aur approve hote hain, aur project-scoped automation rules
jo task events par email/notification/webhook bhejte hain.

## Frontend

- Projects (14): portfolio list, new (client + news_cms subscription plan select), [id] layout tabs (permission-filtered: Overview/Roadmap/Backlog/Board/Milestones/Members/Files/Wiki/Financials/Timesheets/Automation/Settings), overview stats, tasks board (828 lines), backlog (sprint DnD), roadmap (epic timeline — `/tasks?type=epic` use karta hai ⚠️), milestones, members/teams, files (`ERP Uploaded Files` + folder-locked `SharePoint Folder` tab with inline Word/PPT/Excel/PDF/Image viewer `MicrosoftFilePreviewDialog`), wiki notes, financials (masked agr no access), timesheets, automation page+logs, settings (incl. Slack/Teams guided dropdown picker + `SharePoint folder sync` config).
- Global tasks board (805 lines, project board ka near-duplicate) aur operations shell (`/operations/projects` cards + SOW download + `/operations/timesheets/approvals` cross-project queue) — dono same APIs par dusre shells hain.
- Components: `tasks/` (KanbanTaskCard, TaskBoard (shared board+list), TaskDrawer (task view/edit + timer caller; purana TaskDetailModal ab thin wrapper), TaskCommentsPanel/TaskHistoryPanel/TaskAttachmentsPanel, FilterBar, ExportButton, CommentItem), `projects/` (Edit/Member/Sprint/AutomationRule/WebhookGuide modals), `portal/` task board portal-public me.
- ⚠️ `components/crm/KanbanBoard.tsx` unused hai (leads page inline DnD hai); `kanban.controller.ts` backend me recruitment ka hai, projects ka nahi (naam par mat jao).

## Backend

Mounts: `/api/projects` (auth+requireModule(projects)+checkPermission(Project); automation rules CRUD+logs **yahi mount** par `/projects/:projectId/automation`, `/projects/automation/:ruleId`), `/api/tasks`, `/api/timesheets`, `/api/automation` (⚠️ alag cheez — neeche).

| File | Kaam |
|------|------|
| project.controller (1084) | CRUD, detail with masked financials+stats+activity+efficiency, members (single/team bulk, 409 dup), milestones create (sirf create route; list detail me embedded), notes/wiki, documents, sprints/epics CRUD (delete par tasks unassign), SOW PDF (`DocumentTemplate type='sow'` ya fallback), news_cms project par subscription Invoice side-effect |
| task.controller (1060) | create (status validate `todo/in-progress/review/done`, assigneeIds multi + legacy, automation fires + socket), update (assignee replace, position), delete, counts, list (scope+filters, limit cap 1000), detail (subtasks/comments 2-level/timers/docs), bulk-update (har changed task par automation + socket + TaskHistory), comments (root-flatten replies, isInternal default true, mentions→automation), history, my analysis |
| timesheet.controller (853) | manual/bulk draft entries (billable project se inherit, override sirf global Timesheet-update scope), timer start (auto-pause others, same task resume)/pause/resume/stop (12h cap → draft Timesheet auto-create, timer delete), submit own drafts, approve/reject (manager/global), scoped list |
| automation.controller | Rule CRUD project-scoped + logs (last 50); plus manual trigger delegates (accrual/probation/quotation reminders) jo `/api/automation` GET triggers ko back karte hain |
| automation.service | `evaluateRules(projectId, trigger, payload)` → condition → action → AutomationLog; recipients assignee/client/custom/mentions/project_manager/project_members/task_creator; errors caller side swallow |
| notification.service (emitters) | `emitProjectUpdate` project room (+optional company room `_projectId`) events TASK_CREATED/UPDATED/DELETED, COMMENT_ADDED/DELETED, TIMER_UPDATED, MILESTONE_*, NOTE_CREATED, SPRINT_*, EPIC_* |

## Prisma Models

`ProjectSharePointConfig` (per-project folder lock: `siteId`, `driveId`, `rootItemId`, `rootFolderPath`, `accessMode`, `deltaLink`) · `ProjectSharePointItem` (cached metadata index, `clientVisible=false` staff-only default) · `UserMicrosoftConnection` (encrypted per-employee delegated M365 tokens + `personalFolderPath`) · `Project` (company, optional client, budget/actuals, settings JSON permissions+webhooks, git fields) · `ProjectMember` (Employee join — User nahi; role member + canManageTasks/Team/ViewBudget flags) · `Milestone` (amount optional, reviewStatus) · `Sprint` · `Epic` · `Task` (projectId optional SetNull — standalone tasks allowed; parentId subtasks; assignedToId legacy + TaskAssignee join dono; position Float drag order; estimateHours; visibility internal|client) · `TaskComment` (user/client dono ho sakte hain, parentId self) · `TaskHistory` · `TaskWatcher`/`TaskAssignee`/`TaskLink` (watch/unwatch aur links CRUD routes hain; links blocks/blocked_by/relates_to/duplicates + cycle guard) · `TaskChecklistItem` · `ProjectActivity` · `SavedView` (PM list views) · `CustomFieldDefinition`/`CustomFieldValue` · `Timesheet` (companyId plain string, status draft/submitted/approved/rejected) · `ActiveTimer` (companyId plain, accumulatedTime seconds) · `AutomationRule`+`AutomationLog` · `ProjectIntegration` (SLACK/MICROSOFT_TEAMS unique per project) · `ProjectNote`

## Automation Engine — Asal Sach

Triggers (code me wired): `TASK_CREATED`, `TASK_ASSIGNED` (assignee change par hi, same-assignee suppressed), `TASK_STATUS_CHANGE` (triggerConfig from/to, `*` wildcard), `COMMENT_ADDED`, `MENTION_FOUND` (comment HTML mention regex se), `TASK_REMINDER` (scheduler due-date sweep, `daysBefore` config).
Actions: `SEND_EMAIL` (built-in templates mention/assigned/created/status/reminder ya custom `{{vars}}`), `IN_APP_NOTIFICATION` (Notification row + socket), `TEAMS_NOTIFICATION` (MessageCard webhook: actionConfig.customEmail ya project.settings.teamsWebhookUrl), `SLACK_NOTIFICATION` (attachment webhook wahi resolution).
Filters: triggerConfig.priority/type (`*` = any).
⚠️ **Naam ka confusion**: `/api/automation/*` routes asal rules ke liye nahi hain — wahan cron-test POST triggers (monthly-accrual, probation-confirmation, quotation-reminders; `authenticate` + `requireSuperAdmin`) aur Microsoft email-OAuth routes hain. Rules ka CRUD `/api/projects/...` par hai. FE automation page sahi jagah wired hai.

## Key Flows

1. **Task lifecycle**: create → kanban drag (`PUT {status, position}`) ya bulk-update → detail modal (subtasks/comments/attachments/timers) → done. Har create par `TASK_CREATED` (+assignee ho to `TASK_ASSIGNED`), status change par `TASK_STATUS_CHANGE`, comment par `COMMENT_ADDED` + mentions par `MENTION_FOUND` — sab fire-and-forget, errors swallow.
2. **Timer→Timesheet**: start (dusre running timers auto-pause; same project+task ka paused timer resume) → pause (seconds accumulate) → resume (dusre running timers ke elapsed seconds accumulate hoke pause hote hain; resume bhi advisory lock ke andar) → stop (hours 2dp, 12h cap, description `Timer: …`, draft Timesheet banta hai, timer delete) → employee submit → manager/global approve/reject (reason required) → approved hours project financials/efficiency me jate hain. Rejected entry edit karne par wapas draft.
3. **Project detail**: `GET /projects/:id` financials mask karta hai jab tak (`canViewBudget` legacy flag ya settings.permissions[memberRole] matrix ya Admin/SuperAdmin) allow na kare; saath me task distributions, merged activity (history+comments+milestones), efficiency, critical-path next milestone.
4. **Integrations**: project settings me Slack/Teams webhook + channel set hota hai; inbound Slack/Teams messages Task/Comment banate hain, task comments wapas broadcast hote hain (platform-services detail + uske bugs).

## Gotchas

- **Status drift normalized 2026-12**: writes legacy `'completed'` ko canonical `'done'` me normalize karte hain aur `getMyTaskAnalysis` dono count karta hai; custom project statuses (ProjectStatus keys) validate hote hain, standalone/legacy tasks par purana `TASK_STATUSES` fallback.
- Do "epic" concepts: real `Epic` model + CRUD hai, par roadmap page `/tasks?type=epic` (Task-as-epic) dikhata hai.
- Duplicate board UIs: global tasks vs project tasks (~800 lines each), `/projects` vs `/operations/projects`, project timesheets vs operations approvals — same APIs.
- Milestones ka sirf create route hai; list/update/delete detail embedding se hi milta hai.
- Sub-resource routes top-level par hain (`/api/projects/notes/:noteId`, `/sprints/:sprintId`, `/documents/:docId`…) aur kuch update/delete handlers company re-check nahi karte.
- Task comments/history/analysis routes par route-level checkPermission nahi (scope andar handlers me hai) — route table dekhkar permission assume na karo.
- Bulk status update ab har changed task par automation, socket aur TaskHistory fires karta hai (per project grouped); unchanged-status tasks par kuch nahi hota. Note: history write aur status update ek transaction me nahi hain (concurrent change par oldValue drift ho sakta hai).
- Ek employee ke ek waqt par sirf ek running timer (partial unique index `active_timers_employee_running_unique`); resume/start advisory lock ke andar.
- Automation webhook URLs https-only + private/link-local/metadata blocked (IPv4/IPv6 mapped + DNS resolve check) + 5s timeout, redirects disabled; email templates me substituted values HTML-escaped hote hain.
- `getTaskTimers` naam plural hai par `findFirst` single deta hai.

## Related

- [hrms.md](./hrms.md) (timesheets employee side, teams) · [crm-sales.md](./crm-sales.md) (contract project link) · [portal-public.md](./portal-public.md) (portal tasks) · [platform-services.md](./platform-services.md) (automation actions ke email/Teams/Slack transports, scheduler)
- Test cases: TC-PRJ-* in `../test-cases.md`


## Client Team Members on Projects (2026-12-14)

`ProjectClientMember` (client portal team member + flags) alag model hai — `ProjectMember` (employees) untouched rehta hai. Staff `/api/projects/:id/client-members` se add/edit/remove hota hai (project manager guard). Task assignees me client members `TaskClientAssignee` join se aate hain aur staff task payload me `clientAssignees` (additive) dikhte hain. `TaskComment.clientMemberId` / `TaskHistory.clientMemberId` member authorship ke liye hain (actorType `'client_member'`).


## Task Depth, Saved Views & Activity Trail (2026-12-15)

- **Dependencies/estimates/watchers:** `GET/POST /api/tasks/:id/links` + `DELETE /api/tasks/links/:linkId` (relationType blocks/blocked_by/relates_to/duplicates, normalized cycle check, `isBlocked`/`blockerCount`), `Task.estimateHours` + logged/remaining rollups, `POST/DELETE /api/tasks/:id/watch` (watchers ko comment notifications), checklists (`TaskChecklistItem` CRUD + reorder).
- **Saved views:** `SavedView` model + `/api/saved-views` CRUD; FE `components/tasks/SavedViewsMenu.tsx` board par.
- **CSV/iCal:** task CSV export/import (`GET /tasks/export`, `POST /tasks/import` — project status keys validate hote hain); project iCal feed `GET /api/projects/:id/calendar.ics`.
- **Activity trail/visibility/attachments:** `ProjectActivity` recorder + `GET /api/projects/:id/activity` (paginated); `Task.visibility` internal|client (portal read/write parity); task document replace `POST /api/tasks/:id/documents/:docId/replace` version history ke saath.

## Custom Workflows (2026-12-15)

`ProjectStatus` per project: `name, key (unique per project), category (todo|in_progress|review|done), color, order, isDefault, portalVisible`. Har project create par 4 defaults seed hote hain (todo/in-progress/review/done) ek transaction me. Routes `/api/projects/:id/statuses` (GET Project read; POST/PUT/DELETE/reorder Project update + project manager guard). Task create/update/bulk status ko project ke keys se validate karte hain (standalone/legacy tasks par purana `TASK_STATUSES` fallback); default status = `isDefault` ?? pehla todo category. Portal: `portalVisible=false` statuses board aur by-id detail/comments/history se hidden (404); portal ke todo/in-progress/done category-match se project status key par map hote hain. In-use status delete 400, last done status aur isDefault status protected.

## Per-User Board & Table Order (2026-12-30)

`UserTaskOrder` (`@@unique([companyId, actorKey, scopeKey, viewMode])`): drag-and-drop task index ordering (both Staff Board/List & Portal Board/Table via `@hello-pangea/dnd`) strictly per-actor isolated hai (`staff:<userId>`, `client:<clientId>`, `client_member:<memberId>`) taaki ek user ka drag doosre users ka board na badle. LocalStorage instant cache + server-side sync (`GET/PUT /api/tasks/user-order`, `GET/PUT /api/portal/tasks/user-order`); status-only moves `PUT /tasks/:id` / `PUT /portal/tasks/:id` shared `position` write nahi karte.
