# Design: Microsoft 365 + Slack Integration Suite

Date: 2026-12-15 · User request: "Slack, Teams, 365 connect karna hai" + "saare points".
Context: existing Slack/Teams inbound/outbound code, Microsoft email OAuth helper, per-tenant email/payment/storage JSON configs.

## Intent / Why

ERP ko Microsoft 365 (Outlook, Teams, Calendar, OneDrive/SharePoint, directory) aur Slack se jodna taaki notifications, files, meetings aur users ek jagah se sync hon. Sab per-tenant credentials se, secrets encrypted aur masked.

## Goals (user ke 6 points + Slack)

1. **Email** Microsoft 365 se (Graph/SMTP) — server-side token storage + refresh (abhi refresh token `.env` me copy hota hai).
2. **Microsoft login (SSO)** — login page par "Sign in with Microsoft" (Google jaisa: pre-existing user by email, tenant domain whitelist, token redirect).
3. **Teams** — per-tenant Graph tokens, task notifications Teams channel me, Teams se task/comment create/reply (existing integration complete karo).
4. **Outlook Calendar sync** — task due dates / milestones Outlook calendar me (per project opt-in, Graph Calendars.ReadWrite).
5. **OneDrive/SharePoint** — project documents/attachments Microsoft drive par store/sync (StorageService ke andar provider abstraction: s3 | graph).
6. **Directory sync** — Microsoft 365 tenant users ko Employees me import (admin action, preview + confirm).
7. **Slack** — OAuth install flow, token storage encrypted, events verification, thread reply fix.

## Architecture decisions (locked for this suite)

- **Credentials per-tenant JSON** (no new secrets in env): `Company.ssoConfig` (microsoft {clientId, clientSecret, tenantId}, slack {clientId, clientSecret}), `Company.emailConfig` (microsoft refresh token), `Company.integrationsConfig Json?` (naya column, sirf `TenantIntegration` data ke liye — ek schema owner per wave).
- **Secrets at rest**: `encryptPII` (AES-256-GCM) se encrypt; API responses me hamesha masked (`xoxb••••` / `••••last4`).
- **OAuth state**: signed state (HMAC + companyId + provider + nonce, 10 min expiry) taaki callback bina login ke bhi sahi tenant me save kare; replay guard.
- **Token refresh**: ek shared `MicrosoftGraphTokenService` / `SlackTokenService` jo expiresAt par refresh karke JSON config update kare (single-flight per company+provider).
- **Graph calls**: ek shared `graph.client.ts` (axios, 15s timeout, retry 429/5xx max 2, clear errors).
- **Scopes minimal**: email `Mail.Send offline_access`; Teams `ChannelMessage.Send, ChannelMessage.Read.All`; Calendar `Calendars.ReadWrite`; OneDrive `Files.ReadWrite.All` (ya `Sites.ReadWrite.All` SharePoint); Directory `User.Read.All`. SSO login scopes: `openid profile email User.Read`.
- **Wave order (har wave alag devs, QA gate ke saath)**: W1 = Email token + Microsoft SSO + Slack OAuth; W2 = Teams + Graph shared client; W3 = Calendar + OneDrive provider; W4 = Directory sync + Slack events verification + docs/UI polish.

## Wave 1 exact contracts (dispatched now)

- `GET /api/auth/sso/microsoft` → 302 to Microsoft authorize URL (tenant: ssoConfig.microsoft.tenantId || env || 'common', scopes openid profile email User.Read, state signed).
- `GET /api/auth/sso/microsoft/callback` → validate state, exchange code, fetch profile (Graph /me ya id_token), user findUnique by lowercased email; inactive/unknown → redirect `?error=`; domain whitelist (`ssoConfig.restrictToDomains`) respect; JWT (type staff, pwd fingerprint) → redirect `${FRONTEND_URL}/sso-callback?token=...`.
- `GET|POST /api/auth/sso/microsoft/config` → authenticate; GET `Company/read`, POST `checkPermission('Company','update')` (ruling 2026-12-15); POST `{clientId, tenantId, clientSecret?}` → save Company.ssoConfig.microsoft (secret encryptPII, GET masked; empty secret = preserve existing).
- Email: `GET /api/automation/microsoft/auth-url` ab `authenticate` + Company/update required; state me companyId signed; callback code→refresh token→`Company.emailConfig.default.microsoftRefreshToken` (encryptPII) save, HTML me token kabhi nahi (generic success/error page). `email.service.resolveEmailConfig` stored token (decrypt) → env fallback. Refresh token rotate hone par update.
- Frontend: login page "Sign in with Microsoft" button; settings/company Microsoft SSO card (clientId/tenantId/secret masked, save/connect); settings/email page "Connect Microsoft 365" button (existing provider fields ke saath).

## Non-goals (wave 1)

Teams/Calendar/OneDrive/Directory (W2-W4), multi-country filing, Microsoft login JIT provisioning.

## Constraints

- Existing Google/SAML login flows na tootein; email microsoft provider ka current behavior (env token) fallback rahe.
- Koi push/commit bina user ke. Har wave ke baad full gate (backend Jest + build, frontend build).
- Zero hallucination: Graph endpoints/scopes Microsoft docs se verify (context7/find-docs) dev ke hissa hai.

## Success criteria (suite)

- Login Microsoft se hota hai (pre-existing user), token URL redirect Google jaisa.
- Email Microsoft 365 se bhejti hai bina manual `.env` token ke (settings connect se).
- Slack OAuth se tenant install hota hai aur token DB me encrypted hai.
- Teams notification + reply, Calendar event push, OneDrive upload, Directory import preview+confirm (baad ki waves).
- Har step masked secrets, tests, QA gate.
