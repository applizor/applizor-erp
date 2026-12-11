---
type: Module
title: Helpdesk
description: Support tickets with scoped lists, threaded replies (internal flag), email notifications — chhota module, kuch wiring gaps samet.
tags: [helpdesk, tickets, support]
timestamp: 2026-12-11T00:00:00Z
---

# Helpdesk

## Purpose

Internal support tickets: koi bhi employee ticket kholta hai, support team assignees ke saath
threaded replies (internal notes samet) me resolve karti hai, har step par email notifications jati hain.

## Frontend

- `/helpdesk` list + create (`GET/POST /tickets`), `/helpdesk/[id]` detail (reply `POST /tickets/:id/reply`, status `PUT /tickets/:id`).
- Sidebar Operations category me "Helpdesk" (module `Ticket`).
- ⚠️ `lib/api/tickets.ts` teen **non-existent** endpoints call karta hai: `GET /tickets/mine`, `DELETE /tickets/:id`, `POST /tickets/:id/comments` — asal reply endpoint `/:id/reply` hai (pages direct calls use karte hain isliye UI kaam karta hai, lib galat hai).

## Backend

Mount `/api/tickets` (`router.use(authenticate)`; file `checkPermission` import karti hai par **kabhi use nahi karti** — permission scope controller ke andar `PermissionService` se hota hai).

Only 5 routes asal me hain (backend-map meri list):
`POST /` create · `GET /` list · `GET /:id` · `PUT /:id` update · `POST /:id/reply`

| Handler | Kaam |
|---------|------|
| `createTicket` | status `open`, priority default medium, category default General; support (`SUPPORT_EMAIL || EMAIL_FROM`) ko email |
| `getTickets` | filters status/priority; `mine` query param destructure hota hai par **unused** hai (scope hamesha PermissionService scope se banta hai — owned/added/all creator/assignee fields par); `_count.messages` included |
| `getTicketById` | messages+sender ke saath; sirf company check — internal messages bhi har reader ko dikhte hain ⚠️ |
| `updateTicket` | ⚠️ **raw `req.body` seedha Prisma update me** — status/assignee/category/koi bhi column mass-assign ho sakta hai (ksii bhi authenticated user ke paas scope check controller me hai, par fields whitelist nahi hain) |
| `addReply` | `TicketMessage{isInternal}` create, `updatedAt` bump; counterpart ko email (sender=creator ho to assignee/support, warna creator), `notifyTicketReply` |

Email senders `email.service` me: `notifyNewTicket`, `notifyTicketReply` (support department/templates).

## Prisma Models

`Ticket` (company, creator + assignee User FKs, `clientContactId` plain string bina FK, subject/description/category required, priority medium default, status `open` default, `resolvedAt` field hai par controller **kabhi set nahi karta**) · `TicketMessage` (sender optional, content, `isInternal=false`) · `TicketComment` ⚠️ **dead model** — controller TicketMessage hi use karta hai, TicketComment kahin use nahi hota.

## Flow

1. Create → open ticket + support email.
2. List (scoped) → detail (messages thread chronological) → reply (internal notes bhi same endpoint se `isInternal` flag ke saath) → counterpart email.
3. Status/assignee `PUT` se badalta hai (free-form strings, koi enum validation nahi; `resolvedAt` auto-set nahi hota isliye reports is field par bharosa na karein).

## Gotchas

- `updateTicket` mass-assignment — naya field add karte waqt dhyaan do ki `req.body` seedha DB me jata hai.
- Internal messages access: detail endpoint company+read scope check karta hai, par internal flag par koi extra filter nahi — jo ticket dekh sakta hai wo internal notes bhi dekhta hai.
- FE lib galat endpoints (upar) — naye kaam me lib ko theek karke use karo ya direct API calls rakho jaise pages abhi karte hain.
- `TicketComment` vs `TicketMessage` do models hain, ek dead — fresh code TicketMessage hi use kare.

## Related

- [platform-services.md](./platform-services.md) (email notifications transport) · [auth-rbac.md](./auth-rbac.md) (scope `owned/added/all` semantics)
- Test cases: TC-HLP-* in `../test-cases.md`
