# Design: In-House API Workspace (Postman Replacement)

Date: 2026-12-16 · User request: project ke andar API documentation + collections, members ko per-folder/collection access, wahi se API calls, Postman ka system khatam, client portal team members bhi isse kaam karen.
Status: Research + plan ready (implementation user approval ke baad).

## Intent / Why

Team Postman par depend na rahe: har project ki API collections, requests, environments, docs aur access control **humare ERP ke andar**. Client portal team members ko sirf utna hi dikhe/jis par chalne ki permission ho, jitna grant kiya gaya ho. API calls bhi humare system se execute hon (browser se CORS nahi, secrets server par safe).

## Goals

1. Project-scoped API workspace: collections → folders (nested) → requests; har level par docs.
2. Request editor: method, URL, query params, headers, body (json/text/form-urlencoded/form-data), auth (bearer/basic/api-key/no-auth), variable substitution `{{var}}`.
3. Environments/variables (project-level, secret variables encrypted).
4. **Server-side execution** (API calls humare backend se chalein) + response viewer + request history.
5. Documentation: collection/folder/request-level docs + standalone docs pages; markdown render (sanitized).
6. **Member-wise access**: staff aur client portal team members ke liye per-collection ya per-folder grants (`view | execute | edit | manage`), tree me inherit; UI me grant matrix.
7. Postman Collection v2.1 **import** (migration) + **export** (backup/portability). Koi external Postman dependency nahi.
8. Client portal members bhi (grant ke hisaab se) dekh sakein, chal sakein, docs padh sakein.

## Non-Goals

- Scripts/tests runner (Postman ke pm.* scripts) — security reason se Phase 3+ (sandbox chahiye ho to alag design).
- Mock servers, monitors, team chat.
- Auto-generated OpenAPI docs from our own backend (optional later: import OpenAPI se requests banana).
- Binary request bodies >2MB.

## Architecture Decisions

- **Workspace project ke andar**: collections `projectId` hold karte hain. Project access pehle check hota hai (`getProjectAccess` for portal, `getProjectInCompany` + Project permission for staff), phir collection-level ACL.
- **Actor model reuse**: `PortalActor` (client/client_member) aur staff `User`. Ek helper `resolveApiActor(req)` jo `{ kind:'staff'|'client'|'client_member', userId?, clientMemberId?, projectRole... }` deta hai.
- **Access levels** (ascending): `view < execute < edit < manage`.
  - Grant collection par ya folder par (folder ke andar sab par inherit; sabse specific grant jeetta hai, warna parent).
  - Defaults: staff project `manager/admin` = manage; staff project member = execute; main client (admin) = manage (apni team ko grant kar sakta hai); client team member = **koi access nahi** jab tak explicit grant na ho.
  - `manage` = collection/folder edit/delete + grants manage. `edit` = requests create/update. `execute` = requests chalana + environments (non-secret) use. `view` = sirf dekhna/docs.
- **Execution server-side**: `POST /api/api-workspace/execute` (`requestId` ya ad-hoc `{method,url,headers,body,auth,environmentId}`) → variable substitute → **SSRF-safe outbound** (`assertSafeWebhookUrl` jaisa guard: http/https, private/link-local/metadata blocked, DNS resolve check, redirects 0 ya re-validated) → timeout 30s, response size cap 2MB, rate limit per user (e.g. 60/min). Secrets server par hi resolve hote hain; response me request secrets kabhi echo nahi.
- **Secrets**: auth values, environment secret variables, header values jinke keys sensitive ho → `encryptPII` at rest, API responses me `************` masked. History me request headers/body sanitized (secrets redacted).
- **Docs storage**: markdown text; render `marked`-style (naya chhota markdown renderer ya existing dependency check) + sanitize client-side DOMPurify / server-side allowlist. Authoring existing Lexical `PagedRichTextEditor` ya simple markdown textarea (decide in build; markdown textarea simpler + portable).
- **Import**: Postman collection JSON parse → map `item[]` tree (folder = item jisme item hai, request = item jisme request hai), auth/variables/headers/body map; invalid entries skip with warnings. Export reverse.
- Audit: har create/update/delete/grant/execute `AuditLog` (extension se) + `ApiRequestHistory` (execute).

## Data Model (Prisma)

```
ApiCollection        id, projectId FK Project Cascade, name, description?, documentation?, order, createdById?, timestamps
                     @@index([projectId])
ApiFolder            id, collectionId FK Cascade, parentId? FK ApiFolder Cascade (nested), name, description?, documentation?, order
ApiRequest           id, collectionId FK, folderId? FK ApiFolder SetNull, name, method String @default("GET"),
                     url String, headers Json?, queryParams Json?, body Json?, auth Json?, documentation?, order, timestamps
ApiEnvironment       id, projectId FK, name, variables Json ( [{key,value,secret}] ), isActive Bool, timestamps
                     @@unique([projectId, name])
ApiCollectionAccess  id, collectionId FK Cascade, clientTeamMemberId?, userId?, level String @default("view"),
                     grantedById?, timestamps
                     @@unique([collectionId, clientTeamMemberId]) / @@unique([collectionId, userId])
ApiFolderAccess      id, folderId FK Cascade, clientTeamMemberId?, userId?, level, ...
ApiRequestHistory    id, requestId?, projectId, actorUserId?, actorClientMemberId?, method, url, requestSnapshot Json?,
                     responseStatus Int?, durationMs Int?, responseSize Int?, error String?, createdAt
                     @@index([projectId, createdAt])
ApiDoc               id, projectId, parentId? FK ApiDoc (self, docs tree), title, content (markdown), order, timestamps
```

Relations `Project.apiCollections`, `Project.apiEnvironments`, `Project.apiDocs`, `ClientTeamMember.apiCollectionAccess`, `User.apiCollectionAccess` (back-relations), `ApiCollection.folders/requests/access`, `ApiFolder.folders/requests/access`.

## API Surface (backend)

```
# collections (Project read/update + ACL)
GET    /api/projects/:id/api/collections                  → tree with my access level per node
POST   /api/projects/:id/api/collections                  (staff manager / main client)
PUT    /api/api-workspace/collections/:collectionId
DELETE /api/api-workspace/collections/:collectionId
GET    /api/api-workspace/collections/:collectionId/tree

# folders / requests
POST   /api/api-workspace/collections/:collectionId/folders
PUT    /api/api-workspace/folders/:folderId
DELETE /api/api-workspace/folders/:folderId
POST   /api/api-workspace/collections/:collectionId/requests
PUT    /api/api-workspace/requests/:requestId
DELETE /api/api-workspace/requests/:requestId
POST   /api/api-workspace/requests/:requestId/duplicate

# environments
GET/POST/PUT/DELETE /api/projects/:id/api/environments[/:envId]

# execution + history
POST   /api/api-workspace/execute                         { requestId } ya ad-hoc
GET    /api/api-workspace/history?projectId&page
GET    /api/projects/:id/api/history

# docs
GET/POST/PUT/DELETE /api/projects/:id/api/docs[/:docId]

# access grants (manage)
GET    /api/api-workspace/collections/:collectionId/access
PUT    /api/api-workspace/collections/:collectionId/access   { userId? | clientTeamMemberId?, level }
DELETE /api/api-workspace/collections/:collectionId/access/:grantId
GET/PUT/DELETE .../folders/:folderId/access

# import / export
POST   /api/projects/:id/api/import-postman          (multipart JSON ya raw body)
GET    /api/projects/:id/api/export-postman?collectionId
```

Portal routes (`authenticateClient`) mirror read/execute subset: `/api/portal/projects/:id/api/tree`, `.../requests/:id`, `.../execute`, `.../docs`, `.../history` (self).

## Frontend

- **Project → "API Workspace" tab** (`/projects/[id]/api`): left tree (collections/folders/requests, badges for access), right pane tabs: **Request** (editor + Send + response + history), **Docs** (collection/folder/request markdown), **Access** (grant matrix modal, manage-level only), **Environments**.
- Request editor Postman-jaisa: method select + URL bar + Send, tabs Params / Headers / Body / Auth / Docs, response panel (status, time, size, headers, pretty JSON viewer, copy).
- Import/Export buttons (Postman JSON file input / download).
- **Portal**: `/portal/projects/[id]/api` same tree/read/execute UI (grants ke hisaab se; no access = hidden node ya lock icon), docs viewer. Main client ko Access management (apni team ko grant).
- Access matrix: members list (company employees + client team members) × collection/folder rows with level select.
- Docs tree ko markdown render (sanitized) + copy/download.
- Theme: Liquid Glass compatible, `PageHeader`, `ent-*` classes; response viewer monospace.

## Security Requirements

- Executor SSRF guard mandatory (reuse `assertSafeWebhookUrl` logic, redirects off, DNS re-check), no file://; blocked metadata/private.
- Secrets never returned in list/detail responses (masked), never in history snapshots, never logged.
- Response body cap + timeout + rate limit; execution permission checked server-side (ACL + project access), not just UI.
- Docs markdown sanitized (XSS).
- Import file size cap (e.g. 5MB) + JSON validation; request count cap per import.
- Grants only by `manage` level actor; staff cross-company 404; portal actor only own client members.
- AuditLog on all mutations (extension) + explicit for execute history.

## Phases / Plan

- **A1 Schema + ACL resolver** (`api-access.service.ts`: level inheritance, defaults, actor resolve) + migration + unit tests (tree inheritance, main client manage, member none default, staff manager manage, cross-company 404).
- **A2 Collections/folders/requests CRUD** + tree endpoint (access-filtered) + tests.
- **A3 Environments** (secret encrypt/mask) + tests.
- **A4 Execution engine** (SSRF guard reuse, variable substitution, timeout/size/rate limit, history write sanitized) + tests (private host blocked, redirect blocked, secrets not echoed, timeout, size cap, permission denied).
- **A5 Docs** CRUD + markdown render/sanitize + tests.
- **A6 Access grant APIs** + tests (only manage can grant, member grant works, revoke).
- **A7 Postman import/export** + parser tests (folders, auth, body modes, invalid skip).
- **A8 Frontend workspace UI** (tree, editor, response, history, docs, environments) + portal UI + access matrix + import/export.
- **A9 QA gates, docs (okf modules + test-cases TC-API-*), preflight.**

Estimate: **L** (9 tasks, ~3-5 dev waves). Har phase ke baad QA gate + full gate.

## Success Criteria

- Postman collection import hota hai aur requests humare UI se chal sakti hain (response dikhe).
- Client team member sirf granted folders/collections dekh/chala sakta hai; bina grant kuch nahi.
- Secrets DB me encrypted aur responses me masked.
- SSRF blocked (private/metadata/redirect), timeout/size limit tests pass.
- Docs per collection/folder/request + standalone pages CRUD/render.
- Koi Postman dependency nahi (no external calls to Postman).
