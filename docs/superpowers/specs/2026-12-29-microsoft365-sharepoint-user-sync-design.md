# Design: Microsoft 365 Project SharePoint Sync & Employee Personal Workspace

Date: 2026-12-29 · Scope: Enterprise Wave 5 extension on top of [2026-12-15-microsoft365-slack-integration-design.md](./2026-12-15-microsoft365-slack-integration-design.md).

## 1. Intent & Goals

Extend Applizor ERP's existing Microsoft 365 integration from a single company-admin connection into two strictly isolated capabilities:

1. **Project-Wise SharePoint Folder Sync (Strict Folder Lock):**
   - Nothing from SharePoint appears on a project until an admin/PM explicitly configures a **Site + Document Library + Folder Path** (or pastes a SharePoint folder link / creates a dedicated project folder) in **Project Settings**.
   - Once configured, `/projects/[id]/files` only browses, uploads, downloads, deletes, and delta-syncs items **strictly inside that configured root folder and its subfolders**. Parent traversal (`..`) or out-of-root `itemId` access is rejected (`403 Forbidden`).
   - All synced SharePoint references default to **staff-only** (`clientVisible = false`) so internal SharePoint files never leak to Client Portal users (`/portal/projects/[id]/documents`).

2. **Employee-Wise Personal Microsoft 365 Hub (Hybrid Email Detection + Privacy Split):**
   - Every logged-in employee gets a dedicated **`My Microsoft 365`** workspace (`/my-microsoft`) and a **`My Profile`** connection card (`/profile`) strictly bound to their own ERP identity (`req.user.id` and `req.user.email`).
   - **Hybrid Resolution:**
     - **Priority 1 (Per-User Delegated Token):** If the employee connects their own Microsoft account (via 1-click consent in `/profile` or auto-linked during Microsoft SSO login), backend enforces `microsoftEmail === req.user.email` and uses `/me/...` so real SharePoint ACLs, personal OneDrive, Outlook Calendar, Outlook Inbox, Teams Channels, and 1:1 Teams Chats all work.
     - **Priority 2 (Org App-Only Auto-Detect by Email):** If the tenant admin enables App-Only Mode (`client_credentials` + Azure Admin Consent) in `/settings/integrations`, backend resolves `/users/{req.user.email}/...` automatically with zero employee clicks for **work data only** (Outlook Calendar events, joined Teams Channels, OneDrive files, authorized SharePoint).
   - **Privacy Guardrail:** Under App-Only mode, private **Outlook Inbox (`Mail.Read`)** and **1:1 Teams Chats (`Chat.Read`)** are disabled/withheld until the employee grants personal delegated consent (`mode: 'delegated'`), protecting employee privacy.

3. **Ecosystem Polish:**
   - Guided **Teams Team → Channel** picker in Project Settings (upgrading raw channel ID input).
   - Optional **Unified Email Fallback** allowing `Settings → Email` (`provider: 'microsoft'`) to reuse the unified `Company.integrationsConfig.microsoft` `Mail.Send` token so tenants do not need two separate Microsoft OAuth consents.
   - Fix existing Project Files download handler (`doc.fileUrl` vs `doc.filePath`) via a unified backend download endpoint returning signed/streamed URLs.

## 2. Architecture & Data Model

### 2.1 New Prisma Models (`backend/prisma/schema.prisma`)

Every new model carries `companyId` so Applizor's dynamic `tenantModels` Prisma extension (`backend/src/prisma/client.ts`) enforces company isolation automatically.

1. **`ProjectSharePointConfig`**:
   - `id String @id @default(uuid())`
   - `companyId String`
   - `projectId String @unique`
   - `siteId String`
   - `siteName String?`
   - `driveId String`
   - `driveName String?`
   - `rootItemId String`
   - `rootFolderPath String` (canonical normalized relative path inside the drive, no leading/trailing `/`, e.g. `Clients/ITLabSpeed`)
   - `webUrl String?`
   - `accessMode String @default("company")` — `'company' | 'user_delegated'`
   - `syncMode String @default("live")` — `'live' | 'metadata_sync'`
   - `deltaLink String?` — sanitized relative Graph path for incremental delta queries
   - `lastSyncedAt DateTime?`
   - `configuredById String?`
   - `createdAt DateTime @default(now())`
   - `updatedAt DateTime @updatedAt`

2. **`ProjectSharePointItem`**:
   - Lightweight metadata cache for fast browsing, change tracking via Graph delta, and optional search without duplicating file binaries.
   - `id String @id @default(uuid())`
   - `companyId String`
   - `projectId String`
   - `driveId String`
   - `itemId String`
   - `parentItemId String`
   - `name String`
   - `relativePath String`
   - `isFolder Boolean @default(false)`
   - `size Int?`
   - `mimeType String?`
   - `eTag String?`
   - `webUrl String?`
   - `lastModifiedAt DateTime?`
   - `lastModifiedBy String?`
   - `clientVisible Boolean @default(false)`
   - `createdAt DateTime @default(now())`
   - `updatedAt DateTime @updatedAt`
   - Constraints: `@@unique([projectId, itemId])`, indexes on `[companyId, projectId]` and `[projectId, parentItemId]`.

3. **`UserMicrosoftConnection`**:
   - `id String @id @default(uuid())`
   - `companyId String`
   - `userId String @unique`
   - `microsoftUserId String?`
   - `microsoftEmail String` (normalized lowercase; verified `=== User.email.toLowerCase()` on callback)
   - `accessToken String` (encrypted with `encryptPII`)
   - `refreshToken String` (encrypted with `encryptPII`)
   - `expiresAt DateTime?`
   - `scopes String[]`
   - `personalFolderPath String?` (optional OneDrive base folder lock for the employee)
   - `syncOutlookTasks Boolean @default(false)`
   - `connectedAt DateTime @default(now())`
   - `updatedAt DateTime @updatedAt`

4. **`Company.integrationsConfig.microsoft` additions (JSON, backward compatible):**
   - `appOnlyEnabled?: boolean` (admin opt-in for email-based `client_credentials` lookup)
   - `defaultSharePointSiteId?: string` / `defaultSharePointDriveId?: string` / `defaultSharePointBaseFolder?: string` (for 1-click "Create Folder `Projects/<Name>` & Link")
   - `captureSsoTokens?: boolean` (when true, Microsoft SSO login requests Graph personal scopes + `offline_access` and updates `UserMicrosoftConnection`)

5. **`Company.emailConfig.default.useUnifiedMicrosoftIntegration?: boolean`:**
   - Allows `email.service.ts` to read the decrypted refresh token from `Company.integrationsConfig.microsoft` when email is configured with `provider === 'microsoft'`.

### 2.2 Security & Isolation Contracts

- **Zero Arbitrary URL SSRF:** Every Microsoft Graph request uses `graph.client.ts` (`https://graph.microsoft.com/v1.0` fixed base). When following `@odata.nextLink` / `@odata.deltaLink`, code validates prefix `https://graph.microsoft.com/v1.0/` and extracts ONLY the relative path + query string before calling `graphGet`.
- **SharePoint Path Sandbox:**
  - `normalizeRelativePath(input)` strips whitespace and leading/trailing `/`, rejects empty, NUL bytes, backslash-escape tricks, `.`, and `..` segments.
  - Every item read/browse/upload/delete verifies the target folder/item resolves inside `config.rootItemId` OR has `parentReference.driveId === config.driveId` AND `parentReference.path` begins strictly with `/drive/root:/${config.rootFolderPath}` (exact segment boundary `/...` or exact match). Root folder deletion is permanently blocked (`403`).
- **Per-User Identity Lock:** `/api/my-microsoft/*` NEVER accepts `userId` or `email` query/body arguments — always derives from verified `req.user.id` + `req.user.email`.
- **OAuth State & Email Verification:** Personal connect callback `/api/my-microsoft/callback` verifies signed HMAC state `{ userId, companyId, provider: 'microsoft_user' }` and rejects with HTML `403` if `/me` `mail || userPrincipalName` differs from `User.email`.
- **AuditLog Safety:** `UserMicrosoftConnection` fields `accessToken` and `refreshToken` match `backend/src/prisma/client.ts` redaction pattern `/password|token|secret|.../i`. `getIntegrations` / `/api/my-microsoft/status` never return raw tokens or `clientSecret`.
- **Large Uploads (> 4 MB):** Files `<= 4 MB` use `PUT /items/{parentId}:/{filename}:/content`; files `> 4 MB` (up to existing `10 MB` limit) use `POST /items/{parentId}:/{filename}:/createUploadSession` and upload chunks cleanly without hitting Microsoft's 4 MB simple-upload limit.
- **In-App Document & Office Suite Preview (Zero VPS Gotenberg Load):** Office & productivity files — Word (`.doc/.docx/.dot/.dotx/.dotm/.rtf/.odt`), PowerPoint (`.ppt/.pptx/.pps/.ppsx/.pot/.potx`), Excel (`.xls/.xlsx/.xlsm/.ods`) — preview via Microsoft Graph cloud (`GET .../content?format=pdf` streamed as same-origin Blob + `POST .../preview` interactive Office Online iframe tab + `webUrl` button to open/edit in Word/PowerPoint/Excel/OneNote Online) without touching `applizor-gotenberg` CPU. PDF, Images (`png/jpg/jpeg/webp/gif/bmp`), CSV tables, and Text/Code (`txt/md/json/xml/log`) render inline through the ancestry-checked proxy.
- **Per-User Outlook Task Sync Idempotency:** Pushes tasks assigned to `req.user` (`assigneeId` or `TaskAssignee`) to the user's Outlook calendar with `transactionId: "applizor-user-task-${task.id}"` and `categories: ['Applizor My Tasks']`, querying existing events by extended/subject or `transactionId` filter — so personal calendar sync never clobbers the project-wide admin `Task.outlookEventId`.

## 3. Backend API Contracts

### 3.1 Admin / Shared Discovery (`/api/settings/integrations/...`)
- `PUT /api/settings/integrations/microsoft/app-only` (`Company.update`): toggle `{ appOnlyEnabled, captureSsoTokens, defaultSharePointSiteId, defaultSharePointDriveId, defaultSharePointBaseFolder }`.
- `POST /api/settings/integrations/microsoft/app-only/test` (`Company.update`): acquire `client_credentials` token + `GET /organization` + probe `/users/{req.user.email}` to verify Azure Admin Consent.
- `GET /api/settings/integrations/microsoft/sharepoint/sites?q=` (`Project.read`): search SharePoint sites (`GET /sites?search=...`).
- `GET /api/settings/integrations/microsoft/sharepoint/sites/:siteId/drives` (`Project.read`): list document libraries.
- `GET /api/settings/integrations/microsoft/sharepoint/drives/:driveId/browse?itemId=` (`Project.read`): browse folders for the Project Settings picker modal.
- `GET /api/settings/integrations/microsoft/teams` (`Project.read`): list joined teams (`GET /me/joinedTeams` or `/teams`) & channels (`GET /teams/:teamId/channels`) for the Project Settings Teams dropdown.

### 3.2 Project SharePoint Endpoints (`/api/projects/:id/sharepoint/...`, `Project` module permissions)
- `GET /api/projects/:id/sharepoint/config` (`Project.read`) -> `{ configured: boolean, config?: ProjectSharePointConfigDto }`
- `PUT /api/projects/:id/sharepoint/config` (`Project.update`) -> body `{ mode: 'picker' | 'link' | 'create', siteId?, driveId?, itemId?, folderUrl?, newFolderName?, accessMode?, syncMode? }` -> validates folder exists (or creates subfolder if `mode === 'create'`), resolves canonical `rootItemId` + `rootFolderPath`, persists `ProjectSharePointConfig`.
- `DELETE /api/projects/:id/sharepoint/config` (`Project.update`) -> removes config + cached `ProjectSharePointItem` rows for this project.
- `GET /api/projects/:id/sharepoint/items?folderId=` (`Project.read`) -> if unconfigured returns `{ configured: false, items: [], breadcrumbs: [] }` with zero Graph calls; otherwise lists folder children locked inside `rootFolderPath`.
- `POST /api/projects/:id/sharepoint/sync` (`Project.update`) -> runs incremental Graph delta sync into `ProjectSharePointItem` and updates `lastSyncedAt`.
- `POST /api/projects/:id/sharepoint/folders` (`Project.update`) -> creates a subfolder inside `parentItemId` (ancestry verified).
- `POST /api/projects/:id/sharepoint/upload` (`Project.update`, `documentUpload.single('file')`) -> uploads file inside configured project folder.
- `GET /api/projects/:id/sharepoint/items/:itemId/content` (`Project.read`) -> ancestry verified, streams binary with safe `Content-Disposition`.
- `POST /api/projects/:id/sharepoint/items/:itemId/preview` (`Project.read`) -> ancestry verified, returns `{ previewKind: 'office' | 'pdf' | 'image' | 'text' | 'download', embedUrl?, supportsPdfConversion, name, mimeType, extension, webUrl? }` using Graph `POST /drives/{driveId}/items/{itemId}/preview` for Office/PDF docs.
- `GET /api/projects/:id/sharepoint/items/:itemId/preview-pdf` (`Project.read`) -> ancestry verified, validates extension is in Microsoft Graph convertible Office set (`doc, docx, dot, dotx, dotm, rtf, xls, xlsx, xlsm, ppt, pptx, pps, ppsx, pot, potx`), streams `GET /drives/{driveId}/items/{itemId}/content?format=pdf`.
- `DELETE /api/projects/:id/sharepoint/items/:itemId` (`Project.update`) -> ancestry verified (never root folder), deletes from SharePoint + `ProjectSharePointItem` cache.
- Plus fix `GET /api/projects/:id/documents/:docId/download` (`Project.read`): resolves `StorageService.getSignedFileUrl(doc.filePath)` or streams `microsoft://` key cleanly (`?inline=1` supported for PDF/Images/Text preview).

### 3.3 Per-Employee Endpoints (`/api/my-microsoft/...`, `authenticate` only)
- `GET /api/my-microsoft/callback` (public OAuth callback; signed state required; HTML response never exposes tokens).
- `GET /api/my-microsoft/status` -> `{ connected, mode: 'delegated' | 'app_only' | 'none', canReadInbox, canReadChats, microsoftEmail, personalFolderPath, syncOutlookTasks, appOnlyEnabled, userConnectRedirectUri }`.
- `GET /api/my-microsoft/connect` -> `{ authUrl }` for personal delegated consent.
- `PUT /api/my-microsoft/preferences` -> `{ personalFolderPath?, syncOutlookTasks? }` (validates path).
- `DELETE /api/my-microsoft/connection` -> removes user's `UserMicrosoftConnection`.
- `GET /api/my-microsoft/drive/items?folderId=` -> user's OneDrive items strictly locked inside `personalFolderPath` (if set) + list of ERP projects where user is a member and `ProjectSharePointConfig` exists.
- `POST /api/my-microsoft/drive/upload` (`documentUpload.single('file')`) -> upload to user's OneDrive folder.
- `GET /api/my-microsoft/drive/items/:itemId/content` -> stream user's OneDrive file (path-contained).
- `POST /api/my-microsoft/drive/items/:itemId/preview` -> path-contained preview metadata + Graph `POST .../preview` embed URL for user's OneDrive Word/PPT/Excel/PDF files.
- `GET /api/my-microsoft/drive/items/:itemId/preview-pdf` -> path-contained Graph `/content?format=pdf` stream for user's OneDrive Word/PPT/Excel files.
- `GET /api/my-microsoft/outlook/events?start=&end=` -> user's Outlook calendar events (including `onlineMeeting.joinUrl` for 1-click Join Teams Meeting links).
- `POST /api/my-microsoft/outlook/sync-tasks` -> idempotent push of user's assigned active tasks with dueDates to their own Outlook calendar.
- `GET /api/my-microsoft/outlook/messages` -> returns `{ available: false, reason: 'personal_connect_required' }` unless `mode === 'delegated'`; otherwise latest 20 inbox messages (subject, sender, receivedDateTime, bodyPreview, `webLink`) + `POST /api/my-microsoft/outlook/send` (`mode === 'delegated'` only) to send/reply from the employee's own Outlook mailbox.
- `GET /api/my-microsoft/teams` -> user's joined Teams + Channels + latest channel posts (`webUrl`), plus recent 1:1/group chats when `mode === 'delegated'` (`canReadChats: true`).

## 4. Frontend UX & Fresh Light Theme Compliance

- All new UI adheres strictly to existing design tokens (`ent-card`, `ent-badge`, `btn-primary`, `btn-secondary`, `CustomSelect`, `Dialog`, `PageHeader`, `MicrosoftLogo`, Lucide icons) — zero `backdrop-blur`, zero `blur-2xl`/`blur-3xl`, zero `font-black`, zero `gray-*`, zero `bg-primary-600`, responsive mobile card/table views.
- **`/projects/[id]/settings`**:
  - New `SharePoint folder sync` card (status badge, Paste Link / Browse Picker / Create Folder modal, `accessMode`, `Unlink`).
  - Upgrade Teams channel input with searchable `Team` + `Channel` dropdowns when Microsoft 365 is connected (falling back to manual channel ID input cleanly).
- **`/projects/[id]/files`**:
  - Tabbed or dual-section layout: **`Uploaded Files`** (fixes download button via signed proxy endpoint + inline PDF/Image/Text preview) + **`SharePoint Folder`** (shows crisp empty prompt with link to Settings until configured; shows folder breadcrumbs locked to `rootFolderPath`, Upload, New Folder, Sync, **Preview Word/PPT/Excel/PDF/Images inline via `MicrosoftFilePreviewDialog`**, Download, Open in Word/PowerPoint/SharePoint, Delete once configured).
- **`/profile`**:
  - New `Microsoft 365 connection` card showing mode (`Personal account connected`, `Org email auto-detect active`, or `Not connected`) + Connect/Reconnect/Disconnect actions + link to `/my-microsoft`.
- **`/my-microsoft`** (`Sidebar` under `Operations` as **`My Microsoft 365`** + `CommandPalette`):
  - Clean 3-tab hub (`My OneDrive & SharePoint`, `Outlook Calendar & Mail`, `Microsoft Teams`) with Base Folder Path lock card and privacy status badges.
- **`/settings/integrations` & `/settings/email`**:
  - App-Only Email Auto-Detection toggle + Azure setup checklist + SSO auto-link toggle + User OAuth Redirect URI copy box; Email settings toggle to reuse Integrations Microsoft 365 connection.

## 5. Non-Goals (Out of Scope for This Wave)

- Task-drawer SharePoint attachment linking and Teams live Presence avatars (tracked cleanly for follow-up Wave 6).
- Automatic JIT creation of ERP user logins from Microsoft SSO (existing pre-registered email constraint stays intact).
- Client Portal access to browse arbitrary SharePoint folders.
