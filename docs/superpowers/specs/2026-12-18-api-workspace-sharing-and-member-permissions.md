# API Workspace Advanced Sharing & Member Permissions

Date: 2026-12-18 · Request (user): har API doc/endpoint ko team members aur client portal side share karne ka option; client portal ke members bhi permission ke hisaab se create/update kar sakein; project settings me client aur organization dono manage kar sakein ki member ko kitna dikhe (invoices etc. sensitive data ki wajah se granular visibility).

## Current state (verified in code)
- ACL already exists: `ApiCollectionAccess` / `ApiFolderAccess` with `userId? | clientTeamMemberId?` and levels `view < execute < edit < manage`; resolver `backend/src/services/api-access.service.ts` (staff default: role-based manage → Employee+ProjectMember fallback; main client manage; client member none unless granted).
- Staff workspace UI: `frontend/app/(main)/projects/[id]/api/page.tsx` with `AccessPanel`, tree, editor, docs, history.
- Portal UI: `frontend/app/portal/projects/[id]/api/page.tsx` is read/execute-only; grants only by main client (`requireClientAdmin`).
- `ApiDoc` has NO access model (project-level doc tree).
- `ApiEnvironment.variables` may hold secrets (server-side decrypted only).

## Scope of this change

### 1. Doc sharing (ApiDocAccess)
- New model `ApiDocAccess`: `id, docId FK Cascade, userId?, clientTeamMemberId?, level String @default("view"), grantedById?, timestamps, @@unique([docId, userId]), @@unique([docId, clientTeamMemberId])`.
- Doc visibility resolution mirrors collection ACL: explicit doc grant > defaults.
  - Defaults: staff with full project control → manage; staff project member → view; main client → manage; client team member → none unless granted.
- Endpoints (staff + portal read; manage-level to grant):
  - `GET/PUT/DELETE /api/api-workspace/docs/:docId/access`
  - Portal twin under `/api/portal/projects/:id/api/docs/:docId/access` (main client grants; member sees own level).
- Tree/docs listing must filter docs by effective level (no 404 leak: inaccessible = hidden).
- Doc mutation (PUT/DELETE) requires `edit` (content) / `manage` (delete + grants).

### 2. Portal member write surface
Portal router (`/api/portal/projects/:id/api`) gets mutations mirroring staff handlers, each gated by ACL:
- `edit`: create/update folder (granted scope), create/update request, create/update doc.
- `manage`: create/update/delete collection, delete folder/request/doc, collection-level grants.
- `view`: read only. `execute`: run requests. Main client keeps `requireClientAdmin` for grant management unless granted manage explicitly.
- Every mutation re-checks project access (`getProjectAccess`) + ACL server-side; never trust UI.

### 3. Access matrix UI (both sides)
- Staff: project settings → "API Access" tab (`/projects/[id]/settings` area): members (company users + client team members) × collections/folders/docs rows with level select, bulk apply, inheritance shown; manage-level only editable.
- Portal: project settings (`/portal/projects/[id]/settings` area) → same matrix for main client over own team; member sees read-only own grants.
- Share control on doc viewer and request/collection node ("Share" → member picker + level).

### 4. Visibility / sensitive-content gating
- All API workspace reads (tree, requests, docs, environments, history) filtered by effective level; environment secret values never serialized to clients.
- Client member ko sirf granted nodes + docs dikhein; history self-scoped (already).

## Non-goals
- Public anonymous share links (token URLs) — later change.
- Cross-project sharing.

## Verification
- Unit tests: resolver inheritance for docs, portal mutation gate per level, grant manage-only, cross-company 404, member cannot escalate.
- Integration test (real Postgres): doc grant visibility + portal member edit allowed/manage denied paths.
- Live: admin + client portal round-trip via running backend.
- Full gate: backend Jest + build, frontend lint + build.
