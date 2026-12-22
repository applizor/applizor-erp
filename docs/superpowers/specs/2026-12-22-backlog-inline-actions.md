# Backlog Inline Actions (status + assignee)

Date: 2026-12-22
Status: approved by user ("ok" on quick wins proposal)

## Goal
Projects → Backlog page par task row se hi (drawer khole bina) status change aur assignee set ho sake; assignee ka poora naam hover par dikhe.

## Scope (quick wins)
- Inline status change: status pill click → project workflow statuses (fallback legacy: todo/in-progress/review/done) ka menu.
- Inline assignee: avatar click → project members menu (single assignee, "Unassign" option). Avatar par hover → full name (`title` + menu me full names).
- Dono actions sirf `can('tasks', 'edit')` hone par interactive; warna static display (existing behaviour).
- Baaki backlog UI unchanged (real task key, comments, filters = future spec).

## API (existing endpoints, no backend change)
- `PUT /tasks/:id` body `{ status }` ya `{ assigneeIds: [userId] }` (empty array = unassign).
- Statuses: `GET /projects/:id/statuses` (`lib/api/project-statuses`).
- Members: `GET /projects/:id` response ka `members[].employee.{userId,firstName,lastName}` (page already load karta hai).

## UX / a11y
- Menu: `aria-haspopup`, `aria-expanded`, `role=menu/menuitem`, Escape + outside click se band, current value par check.
- Row click (drawer) aur menu interactions conflict na karein (stopPropagation).
- Colours existing ent-*/slate tokens; glass themes ke liye solid white overlay (ui-rules ke mutabiq).

## Acceptance
- Status badalte hi row update + toast; assignee badalne par avatar initials update.
- Permission na ho to menu open na ho.
- `npm run lint` + `npm run build` (frontend) green.
