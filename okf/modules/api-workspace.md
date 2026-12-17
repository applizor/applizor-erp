---
type: Module
title: API Workspace (Postman replacement)
description: Project ke andar API collections/folders/requests, environments, docs, member-wise access aur server-side API execution.
tags: [api, postman, collections, executor, access-control]
timestamp: 2026-12-16T00:00:00Z
---

# API Workspace

## Purpose

Har project ke andar in-house API workspace: collections → nested folders → requests (method/url/params/headers/body/auth), environments (secret variables encrypted), per-level documentation, member-wise access control (staff + client portal team members), aur server-side API execution (response + history). Postman ki zaroorat nahi.

## Frontend

`/projects/[id]/api` tab: tree panel (collections/folders/requests + docs tree, access badges), request editor (params/headers/body/auth/docs, save edit+), response panel (status/time/size/headers/body/copy + history), access matrix tab (manage only), environment selector + editor, Postman import/export buttons.
Portal: `/portal/projects/[id]/api` same components read-only/execute-gated (grants ke hisaab se).
Components: `frontend/components/api-workspace/*`, libs `frontend/lib/api/api-workspace.ts` + `api-workspace-portal.ts`.

## Backend

| File | Kaam |
|------|------|
| `services/api-access.service.ts` | `ApiActor` (staff/client/client_member), access levels `view<execute<edit<manage`, folder chain inheritance (nearest wins, cycle-safe) → collection → defaults, `requireApiAccess`, `assertProjectApiActor` (404 cross-company) |
| `controllers/api-workspace.controller.ts` + routes | Collections/folders/requests CRUD + access-filtered tree, environments (secret encrypt/mask), docs tree/CRUD, access grants, request detail masked |
| `controllers/api-execution.controller.ts` + routes | Server-side execution (SSRF guard reuse, redirects off, 30s timeout, 2MB cap, header sanitize, variable substitution, auth apply, sanitized history, rate limit) |
| `controllers/api-collection-io.controller.ts` + routes | Postman v2.1 import/export, environment import |

## Prisma Models

`ApiCollection`, `ApiFolder` (nested), `ApiRequest`, `ApiEnvironment`, `ApiCollectionAccess`, `ApiFolderAccess`, `ApiRequestHistory`, `ApiDoc`.

## Access Rules

- Grant collection ya folder par; folder chain me nearest jeetta hai; revoke = row delete → parent/default.
- Defaults: staff project manager/admin = manage; staff member = execute; main client = manage; **client team member = kuch nahi jab tak grant na ho**.
- `manage` = grants + collection/folder edit/delete; `edit` = requests/folders create/update; `execute` = run APIs; `view` = dekhna/docs.
- Secrets (auth, sensitive headers, env secret vars) encrypted at rest (`encryptPII`), responses me masked; history URLs sanitized.

## Gotchas

- Execution is server-side proxy: http/https only, private/metadata hosts blocked, redirects disabled, hop-by-hop headers dropped, response capped.
- `ApiRequest.headers/auth` JSON me secrets ciphertext hote hain (execution me decrypt); audit extension nested secrets redact karta hai.
- Portal actor company context: `resolveApiActor` from `req.portalActor` (client_member ke project access se).
