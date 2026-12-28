---
type: Module
title: API Workspace (Enterprise Postman Replacement)
description: Project ke andar API collections/folders/requests, pre-creation permissions & EmployeeTeam grants, environments (project + personal), dual execution (server proxy + browser direct localhost), docs, Postman/cURL IO, aur paginated access matrix.
tags: [api, postman, collections, executor, access-control, localhost, enterprise]
timestamp: 2026-12-28T00:00:00Z
---

# API Workspace

## Purpose

Har project ke andar enterprise-ready in-house API workspace: collections → nested folders → requests (method/url/params/headers/body/auth/examples), **pre-creation & capability permissions** (create karne se pehle access grant, EmployeeTeam group grants, project-level defaults), environments (project + personal scopes, secret variables encrypted), **dual execution mode** (`Server Proxy` + `Browser Direct (Localhost)`), per-level documentation, Postman v2.1 + cURL import/export, aur 100+ member paginated access matrix.

## Frontend

- Staff: `/projects/[id]/api` (`frontend/app/(main)/projects/[id]/api/page.tsx`) — tabs: **Workbench** (multi-request tabs, tree search/collapse, `RequestEditor` with `raw`/`urlencoded`/`formdata`/`graphql`, `inherit`/`oauth2`, `:id` path params, `Cmd+S`/`Cmd+Enter`, dirty guard, cURL copy/import, `ResponsePanel` with truncated banner, binary/image/HTML sandboxed preview, cookies, search, 1-click localhost retry), **Environments** (`EnvironmentPanel` project + personal scopes, masked password inputs + eye toggle + clear secret + import/export/duplicate), **History** (`HistoryPanel` paginated + filtered + clear), **Access & Permissions** (`ApiAccessMatrix` + `ProjectApiSettingsPanel`).
- Project Settings: `/projects/[id]/settings` → API Access section embeds `ApiAccessMatrix` (pre-creation permissions + batched paginated matrix).
- Portal: `/portal/projects/[id]/api` aur `/portal/projects/[id]/settings` — strictly **staff-controlled** (`ApiWorkspaceSettings.clientApiEnabled` default `false`; `clientDefaultCollectionLevel`/`clientDefaultDocLevel` default `'none'`). Neither main `client` nor `client_member` can manage API settings, access grants, matrices, staff history (`scope=all`), or export secrets (`?includeSecrets=true`). Portal settings shows a read-only "Managed by Delivery Team" card; portal API workbench exposes only endpoints/envs/docs granted by staff (plus personal env when allowed).
- Components (`frontend/components/api-workspace/*`): `ProjectApiSettingsPanel.tsx`, `ApiAccessMatrix.tsx`, `AccessPanel.tsx`, `ApiTreePanel.tsx`, `EnvironmentPanel.tsx`, `HistoryPanel.tsx`, `KeyValueEditor.tsx`, `RequestEditor.tsx`, `ResponsePanel.tsx`, `MarkdownView.tsx`, `markdown.ts`.
- Libs: `frontend/lib/api/api-workspace.ts`, `frontend/lib/api/api-workspace-portal.ts`, `frontend/lib/api/browser-executor.ts`.
- Project permission module: `api` added to `frontend/lib/project-permissions.ts` and `projects/[id]/layout.tsx`.

## Backend

| File | Kaam |
|------|------|
| `services/api-access.service.ts` | Unified `ApiActor`, `ApiWorkspaceSettings` defaults, `ApiWorkspacePermission` pre-creation capabilities, `EmployeeTeam` group inheritance (highest wins across direct + team), fixed `Project.update/delete === 'all'`, batched O(N) `resolveProjectTreeAccess` (≤6 queries total) |
| `utils/api-secrets.ts` | Single-source secret encryption/decryption/masking/merge (`mergeRequestHeaders`/`mergeAuthSecrets` preserve `************` masks, targeted sensitive-header regex, `enc:iv:tag:cipher` envelope check, prototype-pollution guards) |
| `utils/api-execution-policy.ts` | Cloud metadata/link-local/NAT64/Teredo/TEST-NET always blocked; `API_EXEC_ALLOW_LOCALHOST` (auto on in `development` only, off in `production` & `test`) + `API_EXEC_ALLOWED_HOSTS` CIDR allowlist; DNS-pinned HTTP/HTTPS agents (anti-TOCTOU); structured `SSRF_LOCALHOST_BLOCKED` / `SSRF_PRIVATE_BLOCKED` + `suggestion` |
| `controllers/api-workspace.controller.ts` + routes | Collections/folders/requests CRUD + detail + duplicate + reorder + search, optimistic locking (`expectedVersion`), folder force-delete deletes descendant requests inside tx, doc child delete guard, project + personal environments, `settings`, `permissions/me`, `permissions`, `candidates` (paginated), `access-matrix` (paginated/batched), `access-matrix/batch`, Realtime Socket.IO `API_WORKSPACE_UPDATED` |
| `controllers/api-execution.controller.ts` + routes | Stream >2MB truncation, binary base64, expanded 22 safe headers + live cookies, `urlencoded` array + `graphql` + `:id` path params + dynamic vars (`{{$guid}}`/`{{$timestamp}}`/`{{$isoTimestamp}}`/`{{$randomInt}}`), collection/folder auth inheritance, secret exfiltration guards, Redis-backed rate limiter, filtered/paginated/clearable history |
| `controllers/api-collection-io.controller.ts` + routes | Postman v2.1 collection/env import & export (secrets encrypted on import, masked by default on export unless `manage` + `?includeSecrets=true` audited), query-param dedup, batched `$transaction(createMany)`, pure-TS `importCurl` & `exportCurl` |
| `services/scheduler.service.ts` | Daily `api_history_retention` cron pruning `ApiRequestHistory` per `historyRetentionDays` (default 30d) |

## Prisma Models (migration `20261228120000_api_workspace_enterprise`)

`ApiCollection` (`collectionAuth`, `variables`, `version`), `ApiFolder` (`folderAuth`, `version`, timestamps), `ApiRequest` (`examples`, `version`), `ApiEnvironment` (`scope`, `ownerUserId`, `ownerClientMemberId`, `description`, `version`), `ApiWorkspaceSettings`, `ApiWorkspacePermission` (XOR `userId | clientTeamMemberId | teamId`), `ApiCollectionAccess`, `ApiFolderAccess`, `ApiDocAccess` (all support `teamId` + XOR CHECK constraints), `ApiRequestHistory` (composite retention/actor indexes), `ApiDoc` (`version`).

## Security & Localhost Policy

- Cloud production: `API_EXEC_ALLOW_LOCALHOST` stays `false`; users testing their own `http://localhost:...` use **Browser Direct (Localhost)** mode (`fetch()` with Chrome `targetAddressSpace: 'loopback' | 'local'`, zero server SSRF risk!).
- Local dev / self-hosted: `NODE_ENV=development` (or `API_EXEC_ALLOW_LOCALHOST=true`) + optional `API_EXEC_ALLOWED_HOSTS` allows server proxy to reach explicitly permitted loopback/internal hosts. Cloud metadata IPs (`169.254.169.254`, `100.100.100.200`, `fd00:ec2::254`, `metadata.google.internal`) are **never** allowlistable.
- Prisma auto-audit (`backend/src/prisma/client.ts`) skips `ApiRequestHistory` double-logging and redacts `variables`, `headers`, `auth`, `collectionAuth`, `folderAuth`, `value`, `queryParams`, `body`, `url`, `examples` on API models.
- `removeProjectMember` / `removeProjectClientMember` clean up all API grants & workspace permissions inside a transaction (no zombie access).
- Note: Additive migration `20261228120000_api_workspace_enterprise` must be applied via `npx prisma migrate deploy` when Postgres is running.
