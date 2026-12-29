---
type: Module
title: Platform Services (Email, Notifications, Scheduler, Storage, Integrations)
description: 6-provider email with DB outbox, BullMQ/inline queue, socket notifications, 9 advisory-locked cron jobs, S3-only storage, Slack/Teams integrations, global search, audit, bulk-import, currency sync.
tags: [email, notifications, scheduler, cron, storage, integrations, search, audit]
timestamp: 2026-12-11T00:00:00Z
---

# Platform Services

## Purpose

Woh infrastructure jo har module ke peeche chalti hai: mail bhejna (outbox ke saath), realtime
notifications, ghadi wale kaam (cron), files store karna, Slack/Teams se tasks banana, search,
bulk CSV import, aur audit trail.

## Frontend

- `/emails` Email Center (compose + history tabs, settings/email/logs se), `/notifications`, `/search` (⌘K TopHeader se bhi), **`/my-microsoft` Personal Microsoft 365 Hub** (OneDrive lock, Outlook Calendar/Inbox/Send, Joined Teams/Chats, SharePoint project shortcuts), `/profile` (Personal M365 connect/disconnect card), `settings/integrations` (Company M365 OAuth + App-Only email auto-detect toggle + SSO auto-link + default SharePoint library), `settings/email` (6-provider config + dept overrides + logs + optional `useUnifiedMicrosoftIntegration`), `settings/email-templates` (list + editor/preview), `settings/storage`, `settings/audit-logs` ("Security Ledger" paginated table).
- `NotificationCenter` component: socket toast + 30s polling fallback (⚠️ `PUT /notifications/read-all` broken form use karta hai — shadowed route, 404; `POST /mark-all-read` sahi hai).
- Bulk import UI koi page nahi — `components/hrms/BulkImportModal.tsx` modal hai ⚠️ uska template URL singular `/api/bulk-import/template/{type}` hai jabki backend plural `/templates/{type}` (Bearer) hai → template download 404.
- Toast system (dominant) vs AlertContext (1 importer) — do parallel notification UIs hain.

## Backend — Services

| Service | Sach (code-verified) |
|---------|----------------------|
| email.service (1753 lines) | Providers: `smtp` nodemailer · `microsoft` Graph API (refresh→sendMail, shared-mailbox fallback) · `google` OAuth2+Gmail SMTP 465 · `ses` **SMTP** (SDK nahi) · `sendgrid` REST · `mailgun` REST form. Config resolution: tenant dept override > default > platform env fallback (**sirf microsoft/smtp** env se; baaki 4 sirf tenant JSON se). Dept from-address string se infer hota hai (accounts/billing/hr/…12). Templates: DB `EmailTemplate {{key}}` (registry `email-template.registry.ts` = 9 types + declared variables + defaults ka single source; resolver isActive + updatedAt desc; single-pass renderer body values HTML-escape karta hai; editor/API `/api/settings/email-templates`, Company.read/update) ya hardcoded themes. ~35 `notify*` senders departments ke hisab se. companyId resolve na ho to **pehli company DB se** logging ke liye use hoti hai ⚠️ |
| queue.service | BullMQ sirf jab `REDIS_URL` parse ho; `enqueueOrExecute` fallback inline run karta hai. Asal me ek hi queue exist karti hai: `email_dispatch` |
| notification.service | DB row + socket `user:{userId}` emit `'notification'` (DB pehle commit, emit fail swallow); `emitProjectUpdate/emitCompanyUpdate`; mentions regex → automation MENTION_FOUND |
| scheduler.service + cron-lock.service | 9 cron jobs neeche; har job Postgres advisory lock (`pg_try_advisory_xact_lock`, 32-bit hash key) ke andar — ek replica hi chalata hai |
| storage.service | **S3-only, koi local fallback nahi** (comment khud kehta hai). Per-tenant `Company.storageConfig` warna `AWS_*` env; keys `{companyId}/…`; legacy `/uploads` static serving alag se chalta hai server.ts me |
| automation.service | projects-tasks me detail (rules engine) |
| audit.service / history.service | `logAction` AuditLog likhta hai ⚠️ `req.companyId` padhta hai jo `authenticate` set hi nahi karta — zyadatar rows companyId=null, company-filtered audit list me invisible. (Prisma extension wala auto-audit isse alag aur sahi hai.) History: task field diffs (description ki asal text store nahi hoti, sirf "Updated Description"; assignee ids store hote hain naam nahi) |
| slack.service / teams.service | Inbound: Slack Events message → channel integration lookup → root message se Task, thread reply se TaskComment. Teams: Power Automate + native bodies normalize → wahi. Outbound: Slack `chat.postMessage` (stored accessToken), Teams webhook-URL pehle warna Graph replies. Task status dono me project ke default status key se aata hai |
| currency.service | On-demand `open.er-api.com` fetch (no key); exact-date hit warna sync karke re-query, warna latest, warna **silent 1.0**. Koi cron refresh nahi — sirf on-demand ya manual `POST /currencies/sync` |
| locale.service | Static map en-IN(default)/en-US/en-GB/en-AE/en-SG/hi-IN + 20 timezones; `getCompanyTimezone` stub hamesha `Asia/Kolkata`; format helpers ke backend callers nahi |

## Routes

- `/api/emails/send` (auth) — generic send; ⚠️ queued hote hi 200 deta hai, baad ki failure sirf EmailLog me dikhti hai (controller ka `mock-*` check queued sends par dead hai).
- `/api/my-microsoft/*` (self-service `authenticate`; `/callback` HMAC state + `User.email` verification): per-employee `UserMicrosoftConnection` OR Hybrid App-Only (`/users/{req.user.email}/...`) workspace for OneDrive (locked by `personalFolderPath`), Word/PPT/Excel/PDF/Image/Text preview (`/preview` + `/preview-pdf`), Outlook Calendar/Task Sync, Teams Channels/Chats (Inbox & 1:1 Chats strictly `delegated`-only).
- `/api/settings/integrations/microsoft/*` (`Company update` / discovery `requireDiscoveryAccess`): unified Graph connect + `Sites.ReadWrite.All`, `/app-only`, `/app-only/test`, SharePoint `/sharepoint/sites|drives|browse`, `/teams`.
- `/api/notifications` (auth): GET list (last 50 + unread), PUT `/:id` read, PUT `/read-all` ⚠️ shadowed by `/:id` (404 jab id='read-all'), POST `/mark-all-read` (sahi), DELETE `/clear-all`.
- `/api/automation/*`: POST monthly-accrual/probation-confirmation/quotation-reminders (cron-test triggers) ab `authenticate` + `requireSuperAdmin`; Microsoft auth-url `authenticate` + `Company update`, callback public (signed state company bind karta hai; token server-side save hota hai).
- `/api` bare mount integration.routes: `POST /integrations/slack/webhook`, `/integrations/teams/webhook` (public), reply endpoints (auth), `GET/POST /projects/:projectId/integrations` (auth).
- `/api/search` (auth): `?q=` min 2 chars, 5 tables contains-insensitive take 5 (employees, clients, invoices, documents, leads) → flat results with hrefs (₹ formatting hardcoded invoice totals me).
- `/api/audit-logs` (auth): company-scoped paginated (upar wali companyId=null wali rows isme nahi aati).
- `/api/upload`: POST `/editor-asset` (auth, S3), GET `/editor/*` (**public**, ACAO:* ke saath stream).
- `/api/bulk-import` (auth): templates download (employees/attendance/shift-roster), POST import teeno (multer memory → papaparse sync; employees auto-create Department/Position, dup employeeId per-company + email global checks; attendance/roster upserts).
- Settings side: `/api/settings/email` (config/test/logs/retry), `/api/settings/storage` (config/test) — settings module dekho.
- Currency: `/api/currencies/` GET, `/rates`, POST `/convert`, POST `/sync` (auth).

## Scheduler — 9 Cron Jobs (asal list)

| Schedule | Lock key | Kaam |
|----------|----------|------|
| `0 * * * *` hourly | quotation_reminders | Sent public quotations past nextReminderAt → reminder email + reschedule |
| `0 0 1 * *` monthly 1st | monthly_leave_accruals | Leave accrual processing (hrms) |
| `1 0 * * *` daily 00:01 | daily_probation_check | Probation confirmations+bonus |
| `0 1 * * *` daily 01:00 | recurring_invoices | Recurring invoice generation (accounting) |
| `30 9 * * *` daily 09:30 | daily_task_reminders | `TASK_REMINDER` automation rules due tasks par |
| `0 9 * * *` daily 09:00 | daily_stuck_task_reminders | Todo/in-progress ≥2 din untouched → in-app+email (≤1/day/task) |
| `5 0 * * *` daily 00:05 | daily_crm_alerts | Lead follow-up alerts (⚠️ notification row seedha prisma se — **socket emit nahi hota**, sirf 30s polling par dikhega; email bare HTML fragment) + quotation expire |
| `0 10 * * *` daily 10:00 | invoice_reminders | Per-company reminderSettings (default overdue 1,3,7,14,30 / pre-due 3,1) — token/PDF generate + activity log |
| `30 10 * * *` daily 10:30 | contract_reminders | Sent contracts frequencyDays (default 3) par reminders |

Email pipeline poori: `sendEmail()` → EmailLog pending → `enqueueOrExecute('email_dispatch',…)` → return `{messageId: logId, status:'queued'}` turant → processor (BullMQ worker **aur** inline **aur** 30s interval sweep — teeno ek saath registered hain, attempts counter hi guard hai; `attempts>=4/5` par failed) → resolve config → provider send → status sent/failed+errorMessage. Retry endpoint pending/0-attempts reset karta hai — **attachments retry par kho jate hain** (sweep attachments ke bina process karta hai).
⚠️ SendGrid/Mailgun dispatchers undefined return karte hain (processor ignore karta hai isliye chalta hai).
Client `receiveNotifications=false` ho to invoice/quotation/contract sends skip hote hain.

Socket flow: handshake par JWT auth hota hai (`io.use(authenticateSocket)`; token `handshake.auth.token` ya Bearer header, staff/client/client_member resolve, `pwd` fingerprint + parent-client checks). Room joins authorized hain: `join-company` sirf staff apni company, `join-project` company + client/member ownership/membership check, `join-user` sirf apna id. Notifications DB-first hain isliye socket miss ho to bhi record rehta hai; FE 30s polling fallback bhi hai.

## Gotchas

- ✅ Slack/Teams reply fixed 2026-12: Slack `postMessage(channel, text, thread_ts)` sahi order me call hota hai; Teams `replyToMessage` ab Graph `/messages/{id}/replies` par asli reply bhejta hai (pending stub nahi). Slack/Teams task status ab project ke default status key se resolve hota hai (uppercase `TODO` drift nahi). `saveProjectIntegration` ab `accessToken`/`isActive` bhi accept karta hai (response me token masked).
- BulkImportModal template URL singular vs backend plural (upar) → 404.
- Audit `logAction` companyId bug (upar) — audit list par bharosa karne se pehle Prisma-extension auto-audit aur iska fark samjho.
- Scheduler `generatePublicLink` controller function import karta hai (kabhi call nahi hota, commented khud cycle-risk note karta hai).
- Hardcoded fallbacks: `localhost:3000` FRONTEND_URL (kai jagah), `localhost:5000` BACKEND_URL, socket CORS me `iam.applizor.com`/`applizor.com` + devtunnels + bare IPs, email templates me Google Fonts @import.
- `email-template.controller` apna PrismaClient banata hai; `sendMockEmail` recruitment templates page se reachable mock hai (kuch bhejta nahi).

## Related

- [projects-tasks.md](./projects-tasks.md) (automation engine triggers/actions) · [settings.md](./settings.md) (email/storage config save) · [accounting.md](./accounting.md) (invoice/contract reminders consumption) · [hrms.md](./hrms.md) (accrual cron)
- Test cases: TC-SVC-* in `../test-cases.md`
