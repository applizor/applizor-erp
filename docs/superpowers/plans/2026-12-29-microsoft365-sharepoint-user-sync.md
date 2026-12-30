# Microsoft 365 Project SharePoint Sync & Employee Personal Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement strict folder-locked SharePoint sync per Project plus a Hybrid email-aware Employee Personal Microsoft 365 workspace (`/my-microsoft`), SSO auto-link, unified email fallback, and guided Teams picker.

**Architecture:** Extends Applizor ERP's existing Microsoft 365 tenant integration (`Company.integrationsConfig.microsoft`, `graph.client.ts`, `graph-token.service.ts`) with three tenant-scoped Prisma models (`ProjectSharePointConfig`, `ProjectSharePointItem`, `UserMicrosoftConnection`), a Hybrid token resolver (`User Delegated -> Org App-Only by req.user.email`), strict Graph relative-path/item-ancestry sandboxing, and Fresh Light UI pages/panels.

**Tech Stack:** Express 4 + TypeScript, Prisma 5.22 + PostgreSQL, Axios via `graph.client.ts`, AES-256-GCM (`encryptPII`/`decryptPII`), Next.js 14 App Router + React 18 + Tailwind CSS (`ent-card`/`btn-primary`/`CustomSelect`/`Dialog`/`PageHeader`), Jest (targeted per-file runs).

**Spec:** [2026-12-29-microsoft365-sharepoint-user-sync-design.md](../specs/2026-12-29-microsoft365-sharepoint-user-sync-design.md)

## Global Constraints

- Multi-tenancy: every DB model includes `companyId` so `backend/src/prisma/client.ts` auto-scopes queries; every controller enforces `req.user.companyId`.
- Secrets at rest: all OAuth tokens (`accessToken`, `refreshToken`) encrypted via `encryptPII`; never returned in API JSON or OAuth HTML responses or logged.
- Graph SSRF protection: all Graph HTTP requests must flow through `backend/src/services/graph.client.ts` (`GRAPH_API_BASE = 'https://graph.microsoft.com/v1.0'`) using relative paths only.
- Zero leakage defaults: Project SharePoint renders empty with zero Graph calls until `rootFolderPath` is configured; SharePoint items default `clientVisible = false` and never leak to Client Portal `/api/portal/*`; `/api/my-microsoft/*` derives identity strictly from `req.user.id` + `req.user.email`.
- Privacy split: `Mail.Read` (Outlook Inbox) and `Chat.Read` (1:1 Teams Chats) are strictly gated to `mode === 'delegated'` (user's own OAuth consent); `app_only` mode serves Calendar, Teams Channels, OneDrive, and SharePoint only.
- UI design system: Fresh Light theme classes (`ent-card`, `ent-badge`, `btn-primary`, `btn-secondary`, `CustomSelect`, `Dialog`, `PageHeader`, `MicrosoftLogo`); zero `backdrop-blur`, `blur-2xl`, `blur-3xl`, `font-black`, `gray-*`, or `bg-primary-600`; responsive mobile + desktop views.
- Verification discipline: run targeted Jest suites (`npx jest <single-test-file>`) rather than full-suite Jest to keep local/CI CPU lightweight; run backend `npm run build` and frontend `npm run lint && npx tsc --noEmit --pretty false && npm run build`.

## Review Focus

- **Unconfigured project triggers zero Graph traffic:** `listProjectSharePointItems` on a project lacking `ProjectSharePointConfig` (or having blank `rootFolderPath`) must return `{ configured: false, items: [], breadcrumbs: [] }` without invoking `getMicrosoftGraphToken` or `graphGet` -> pinned in Task 2 test `sharepoint-path-sandbox.test.ts`.
- **Sibling prefix bypass (`Clients/ITLabSpeed-2` vs `Clients/ITLabSpeed`):** `assertItemInsideProjectRoot` must enforce exact folder equality or `/` path segment boundary, rejecting sibling folders starting with the same substring -> pinned in Task 2 test `sharepoint-path-sandbox.test.ts`.
- **Malicious `@odata.deltaLink` / `@odata.nextLink` host injection:** `extractGraphRelativePath` must reject non-`https://graph.microsoft.com/v1.0/` URLs so Graph sync cannot be redirected to an arbitrary host -> pinned in Task 3 test `sharepoint-project-ops.test.ts`.
- **Uploads > 4 MB to SharePoint/OneDrive:** Files larger than `4 * 1024 * 1024` bytes must use Graph `createUploadSession` chunked upload instead of single `PUT :/content` -> pinned in Task 3 test `sharepoint-project-ops.test.ts`.
- **Email mismatch & privacy block on employee endpoints:** Connecting a Microsoft account whose email does not match `req.user.email` rejects with `403`, and requesting Outlook Inbox (`getMyOutlookMessages`) or private Chats (`getMyTeamsOverview` chats) under `app_only` mode returns `{ available: false, reason: 'personal_connect_required' }` with zero Graph inbox/chat request -> pinned in Task 4 (`my-microsoft-auth.test.ts`) and Task 5 (`my-microsoft-privacy.test.ts`).

---

### Task 1: Schema, Additive Migration, Scopes & Hybrid Graph Token Resolver

**Files:**
- Modify: `backend/prisma/schema.prisma` (`Company`, `Project`, `User` relations + add `ProjectSharePointConfig`, `ProjectSharePointItem`, `UserMicrosoftConnection`)
- Create: `backend/prisma/migrations/20261229220000_m365_sharepoint_user_sync/migration.sql`
- Modify: `backend/src/services/graph-token.service.ts`
- Modify: `backend/src/controllers/settings.controller.ts`
- Modify: `backend/src/routes/settings.routes.ts`
- Test: `backend/tests/unit/services/graph-token-hybrid.test.ts`

**Interfaces:**
- Produces in `backend/src/services/graph-token.service.ts`:
  - `export type UserGraphMode = 'delegated' | 'app_only';`
  - `export interface ResolvedUserGraphContext { mode: UserGraphMode; accessToken: string; userPrefix: string; microsoftEmail: string; }`
  - `export const getUserMicrosoftGraphToken: (userId: string, companyId: string) => Promise<string>`
  - `export const getAppOnlyMicrosoftGraphToken: (companyId: string) => Promise<string>`
  - `export const resolveUserGraphContext: (user: { id: string; companyId: string; email: string }) => Promise<ResolvedUserGraphContext | null>`
  - `export const getSharePointGraphToken: (companyId: string, userId: string, accessMode: string) => Promise<string>`
  - `export const MICROSOFT_USER_GRAPH_SCOPES: string[]`

- [ ] **Step 1: Write failing unit tests for Hybrid Graph Token Resolver**

Create `backend/tests/unit/services/graph-token-hybrid.test.ts`:
```ts
import axios from 'axios';
import prisma from '@/prisma/client';
import {
    getAppOnlyMicrosoftGraphToken,
    getUserMicrosoftGraphToken,
    resolveUserGraphContext,
    getSharePointGraphToken,
} from '@/services/graph-token.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn() },
        userMicrosoftConnection: { findUnique: jest.fn(), update: jest.fn() },
    },
}));
jest.mock('@/utils/crypto.util', () => ({
    decryptPII: jest.fn((v: string) => (v?.startsWith('enc:') ? v.slice(4) : v)),
    encryptPII: jest.fn((v: string) => `enc:${v}`),
}));
jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const companyFindUnique = prisma.company.findUnique as jest.Mock;
const userConnFindUnique = (prisma as any).userMicrosoftConnection.findUnique as jest.Mock;
const userConnUpdate = (prisma as any).userMicrosoftConnection.update as jest.Mock;

describe('Hybrid Graph Token Resolver', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('uses valid non-expired delegated token for user without calling Microsoft', async () => {
        userConnFindUnique.mockResolvedValue({
            userId: 'u1',
            companyId: 'c1',
            microsoftEmail: 'arun@applizor.com',
            accessToken: 'enc:user-access-1',
            refreshToken: 'enc:user-refresh-1',
            expiresAt: new Date(Date.now() + 20 * 60 * 1000),
            scopes: ['User.Read', 'Calendars.ReadWrite'],
        });

        const ctx = await resolveUserGraphContext({
            id: 'u1',
            companyId: 'c1',
            email: 'arun@applizor.com',
        });

        expect(ctx).toEqual({
            mode: 'delegated',
            accessToken: 'user-access-1',
            userPrefix: '/me',
            microsoftEmail: 'arun@applizor.com',
        });
        expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it('refreshes expired user delegated token and persists rotated refresh token', async () => {
        userConnFindUnique.mockResolvedValue({
            userId: 'u1',
            companyId: 'c1',
            microsoftEmail: 'arun@applizor.com',
            accessToken: 'enc:stale-token',
            refreshToken: 'enc:old-refresh',
            expiresAt: new Date(Date.now() - 60_000),
            scopes: ['User.Read'],
        });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:csec', tenantId: 'tid' } },
        });
        mockedAxios.post.mockResolvedValue({
            data: {
                access_token: 'fresh-access',
                refresh_token: 'rotated-refresh',
                expires_in: 3600,
                scope: 'User.Read Calendars.ReadWrite',
            },
        });

        const token = await getUserMicrosoftGraphToken('u1', 'c1');
        expect(token).toBe('fresh-access');
        expect(userConnUpdate).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { userId: 'u1' },
                data: expect.objectContaining({
                    accessToken: 'enc:fresh-access',
                    refreshToken: 'enc:rotated-refresh',
                }),
            })
        );
    });

    it('falls back to app_only scoped strictly to req.user.email when enabled', async () => {
        userConnFindUnique.mockResolvedValue(null);
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:csec', tenantId: 'tid' } },
            integrationsConfig: { microsoft: { appOnlyEnabled: true } },
        });
        mockedAxios.post.mockResolvedValue({
            data: { access_token: 'app-only-token', expires_in: 3600 },
        });

        const ctx = await resolveUserGraphContext({
            id: 'u2',
            companyId: 'c1',
            email: 'yogesh@applizor.com',
        });

        expect(ctx).toEqual({
            mode: 'app_only',
            accessToken: 'app-only-token',
            userPrefix: '/users/yogesh%40applizor.com',
            microsoftEmail: 'yogesh@applizor.com',
        });
    });

    it('returns null when neither user connection nor appOnlyEnabled exists', async () => {
        userConnFindUnique.mockResolvedValue(null);
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:csec', tenantId: 'tid' } },
            integrationsConfig: { microsoft: { appOnlyEnabled: false } },
        });

        await expect(
            resolveUserGraphContext({ id: 'u2', companyId: 'c1', email: 'yogesh@applizor.com' })
        ).resolves.toBeNull();
    });

    it('uses company token for company accessMode and user token for user_delegated accessMode', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:csec', tenantId: 'tid' } },
            integrationsConfig: {
                microsoft: {
                    accessToken: 'enc:company-tok',
                    refreshToken: 'enc:company-ref',
                    expiresAt: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
                },
            },
        });
        userConnFindUnique.mockResolvedValue({
            userId: 'u1',
            companyId: 'c1',
            microsoftEmail: 'arun@applizor.com',
            accessToken: 'enc:user-tok',
            refreshToken: 'enc:user-ref',
            expiresAt: new Date(Date.now() + 20 * 60 * 1000),
            scopes: ['Sites.ReadWrite.All'],
        });

        await expect(getSharePointGraphToken('c1', 'u1', 'company')).resolves.toBe('company-tok');
        await expect(getSharePointGraphToken('c1', 'u1', 'user_delegated')).resolves.toBe('user-tok');
    });

    it('rejects app-only token request when tenantId is common', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:csec', tenantId: 'common' } },
            integrationsConfig: { microsoft: { appOnlyEnabled: true } },
        });

        await expect(getAppOnlyMicrosoftGraphToken('c1')).rejects.toThrow(/tenant/i);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/unit/services/graph-token-hybrid.test.ts`
Expected: FAIL (`resolveUserGraphContext` / `getUserMicrosoftGraphToken` / `getAppOnlyMicrosoftGraphToken` not exported).

- [ ] **Step 3: Add schema models & migration SQL**

1. Edit `backend/prisma/schema.prisma`:
   - On `model Company` add:
     ```prisma
     projectSharePointConfigs ProjectSharePointConfig[]
     projectSharePointItems   ProjectSharePointItem[]
     userMicrosoftConnections UserMicrosoftConnection[]
     ```
   - On `model User` add:
     ```prisma
     microsoftConnection UserMicrosoftConnection?
     ```
   - On `model Project` add:
     ```prisma
     sharePointConfig ProjectSharePointConfig?
     sharePointItems  ProjectSharePointItem[]
     ```
   - Append models:
     ```prisma
     model ProjectSharePointConfig {
       id             String    @id @default(uuid())
       companyId      String
       projectId      String    @unique
       siteId         String
       siteName       String?
       driveId        String
       driveName      String?
       rootItemId     String
       rootFolderPath String
       webUrl         String?
       accessMode     String    @default("company")
       syncMode       String    @default("live")
       deltaLink      String?
       lastSyncedAt   DateTime?
       configuredById String?
       createdAt      DateTime  @default(now())
       updatedAt      DateTime  @updatedAt
       company        Company   @relation(fields: [companyId], references: [id], onDelete: Cascade)
       project        Project   @relation(fields: [projectId], references: [id], onDelete: Cascade)

       @@index([companyId])
     }

     model ProjectSharePointItem {
       id             String    @id @default(uuid())
       companyId      String
       projectId      String
       driveId        String
       itemId         String
       parentItemId   String
       name           String
       relativePath   String
       isFolder       Boolean   @default(false)
       size           Int?
       mimeType       String?
       eTag           String?
       webUrl         String?
       lastModifiedAt DateTime?
       lastModifiedBy String?
       clientVisible  Boolean   @default(false)
       createdAt      DateTime  @default(now())
       updatedAt      DateTime  @updatedAt
       company        Company   @relation(fields: [companyId], references: [id], onDelete: Cascade)
       project        Project   @relation(fields: [projectId], references: [id], onDelete: Cascade)

       @@unique([projectId, itemId])
       @@index([companyId, projectId])
       @@index([projectId, parentItemId])
     }

     model UserMicrosoftConnection {
       id                 String    @id @default(uuid())
       companyId          String
       userId             String    @unique
       microsoftUserId    String?
       microsoftEmail     String
       accessToken        String
       refreshToken       String
       expiresAt          DateTime?
       scopes             String[]
       personalFolderPath String?
       syncOutlookTasks   Boolean   @default(false)
       connectedAt        DateTime  @default(now())
       updatedAt          DateTime  @updatedAt
       company            Company   @relation(fields: [companyId], references: [id], onDelete: Cascade)
       user               User      @relation(fields: [userId], references: [id], onDelete: Cascade)

       @@index([companyId])
       @@index([microsoftEmail])
     }
     ```
2. Create `backend/prisma/migrations/20261229220000_m365_sharepoint_user_sync/migration.sql` matching exact DDL (`CREATE TABLE IF NOT EXISTS ...`, foreign keys, indexes, unique indexes).
3. Run `cd backend && npx prisma generate && npx prisma validate`.

- [ ] **Step 4: Implement Hybrid token functions & App-Only admin config**

1. Update `backend/src/services/graph-token.service.ts`:
   - Export `MICROSOFT_USER_GRAPH_SCOPES` (`offline_access`, `User.Read`, `Calendars.ReadWrite`, `Mail.Read`, `Mail.Send`, `Files.ReadWrite.All`, `Sites.ReadWrite.All`, `Team.ReadBasic.All`, `Channel.ReadBasic.All`, `ChannelMessage.Read.All`, `Chat.Read`).
   - Add single-flight maps `userTokenInFlight` (keyed by `userId`) and `appTokenCache` (keyed by `companyId`, storing `{ token, expiresAt }`).
   - Implement `getUserMicrosoftGraphToken(userId, companyId)` (throws explicit `User Microsoft 365 account is not connected` if missing/corrupt; refreshes using `resolveMicrosoftOAuthApp(company.ssoConfig)` and rotates encrypted tokens back onto `UserMicrosoftConnection`).
   - Implement `getAppOnlyMicrosoftGraphToken(companyId)` (checks `integrationsConfig.microsoft.appOnlyEnabled === true`; rejects `tenantId === 'common'` or empty tenant with `'Azure Tenant ID (not common) is required for App-Only access'`; POSTs `grant_type=client_credentials` + `scope=https://graph.microsoft.com/.default`).
   - Implement `resolveUserGraphContext({ id, companyId, email })`: Priority 1 user delegated token (`/me`), Priority 2 app-only (`/users/${encodeURIComponent(normalizedEmail)}`), else `null`.
   - Implement `getSharePointGraphToken(companyId, userId, accessMode)`: if `accessMode === 'user_delegated'` calls `getUserMicrosoftGraphToken(userId, companyId)`, else calls `getMicrosoftGraphToken(companyId)`.
2. Update `backend/src/controllers/settings.controller.ts` + `backend/src/routes/settings.routes.ts`:
   - Add `'https://graph.microsoft.com/Sites.ReadWrite.All'` to `MICROSOFT_GRAPH_SCOPES`.
   - Include `appOnlyEnabled`, `captureSsoTokens`, `defaultSharePointSiteId`, `defaultSharePointDriveId`, `defaultSharePointDriveName`, `defaultSharePointBaseFolder` in `getIntegrations` (`microsoft` payload, non-secret fields only).
   - Add `saveMicrosoftAppOnlySettings` (`PUT /api/settings/integrations/microsoft/app-only`) and `testMicrosoftAppOnlyConnection` (`POST /api/settings/integrations/microsoft/app-only/test`).

- [ ] **Step 5: Run tests & commit Task 1**

Run: `cd backend && npx prisma validate && npx jest tests/unit/services/graph-token-hybrid.test.ts`
Expected: PASS (`6 passed`).

```bash
git add backend/prisma/schema.prisma backend/prisma/migrations/20261229220000_m365_sharepoint_user_sync/migration.sql backend/src/services/graph-token.service.ts backend/src/controllers/settings.controller.ts backend/src/routes/settings.routes.ts backend/tests/unit/services/graph-token-hybrid.test.ts
git commit -m "feat(m365): add SharePoint/user sync schema and hybrid Graph token resolver"
```

---

### Task 2: SharePoint Path Sandbox, Site/Drive Discovery & Project Folder Config

**Files:**
- Create: `backend/src/services/sharepoint.service.ts`
- Create: `backend/src/controllers/sharepoint.controller.ts`
- Modify: `backend/src/routes/project.routes.ts`
- Modify: `backend/src/routes/settings.routes.ts`
- Test: `backend/tests/unit/services/sharepoint-path-sandbox.test.ts`

**Interfaces:**
- Produces in `backend/src/services/sharepoint.service.ts`:
  - `export const normalizeSharePointPath: (raw: string) => string`
  - `export const encodeSharingUrlToGraphPath: (sharingUrl: string) => string`
  - `export const assertItemInsideProjectRoot: (item: any, config: { driveId: string; rootItemId: string; rootFolderPath: string }) => string`
  - `export const getProjectSharePointConfig: (companyId: string, projectId: string) => Promise<any>`
  - `export const saveProjectSharePointConfig: (...) => Promise<any>`
  - `export const unlinkProjectSharePointConfig: (companyId: string, projectId: string) => Promise<void>`
  - `export const listSharePointSites: (companyId: string, q?: string) => Promise<any[]>`
  - `export const listSharePointDrives: (companyId: string, siteId: string) => Promise<any[]>`
  - `export const browseDriveFolders: (companyId: string, driveId: string, itemId?: string) => Promise<any[]>`
  - `export const listCompanyTeamsAndChannels: (companyId: string, teamId?: string) => Promise<any>`

- [ ] **Step 1: Write failing unit tests for Path Sandbox, URL Encoding & Unconfigured Guard**

Create `backend/tests/unit/services/sharepoint-path-sandbox.test.ts`:
```ts
import prisma from '@/prisma/client';
import { getMicrosoftGraphToken } from '@/services/graph-token.service';
import {
    assertItemInsideProjectRoot,
    encodeSharingUrlToGraphPath,
    listProjectSharePointItems,
    normalizeSharePointPath,
} from '@/services/sharepoint.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        project: { findFirst: jest.fn() },
        projectSharePointConfig: { findUnique: jest.fn() },
        projectSharePointItem: { findMany: jest.fn() },
    },
}));
jest.mock('@/services/graph-token.service', () => ({
    getMicrosoftGraphToken: jest.fn(),
    getSharePointGraphToken: jest.fn(),
}));
jest.mock('@/services/graph.client', () => ({
    graphGet: jest.fn(),
    graphPost: jest.fn(),
    graphPut: jest.fn(),
    graphDelete: jest.fn(),
    graphGetBinary: jest.fn(),
}));

const { graphGet } = jest.requireMock('@/services/graph.client');
const projectFindFirst = prisma.project.findFirst as jest.Mock;
const spConfigFindUnique = (prisma as any).projectSharePointConfig.findUnique as jest.Mock;

describe('SharePoint Path Sandbox & Config Guard', () => {
    beforeEach(() => jest.clearAllMocks());

    it('normalizes valid paths and rejects traversal/empty/null-byte paths', () => {
        expect(normalizeSharePointPath('/Clients/ITLabSpeed/')).toBe('Clients/ITLabSpeed');
        expect(() => normalizeSharePointPath('')).toThrow();
        expect(() => normalizeSharePointPath('../Secrets')).toThrow();
        expect(() => normalizeSharePointPath('Clients/../../Other')).toThrow();
        expect(() => normalizeSharePointPath('Clients/foo\0bar')).toThrow();
    });

    it('encodes SharePoint sharing URLs into Graph /shares/u!... format', () => {
        const url = 'https://contoso.sharepoint.com/:f:/s/Eng/EqTestFolder';
        const graphPath = encodeSharingUrlToGraphPath(url);
        expect(graphPath.startsWith('/shares/u!')).toBe(true);
        expect(graphPath.endsWith('/driveItem')).toBe(true);
        const tokenPart = graphPath.slice('/shares/u!'.length, -'/driveItem'.length);
        expect(tokenPart).not.toMatch(/[+/=]/);
    });

    it('allows rootItemId and descendants under rootFolderPath', () => {
        const config = {
            driveId: 'drv-1',
            rootItemId: 'root-item',
            rootFolderPath: 'Clients/ITLabSpeed',
        };
        expect(assertItemInsideProjectRoot({ id: 'root-item', parentReference: { driveId: 'drv-1', path: '/drive/root:/Clients' } }, config)).toBe('');
        expect(
            assertItemInsideProjectRoot(
                { id: 'child-1', name: 'Specs.pdf', parentReference: { driveId: 'drv-1', path: '/drive/root:/Clients/ITLabSpeed' } },
                config
            )
        ).toBe('Specs.pdf');
        expect(
            assertItemInsideProjectRoot(
                { id: 'nested-1', name: 'v1.png', parentReference: { driveId: 'drv-1', path: '/drive/root:/Clients/ITLabSpeed/Designs' } },
                config
            )
        ).toBe('Designs/v1.png');
    });

    it('blocks sibling prefix bypasses (Clients/ITLabSpeed-2) and other drives', () => {
        const config = {
            driveId: 'drv-1',
            rootItemId: 'root-item',
            rootFolderPath: 'Clients/ITLabSpeed',
        };
        expect(() =>
            assertItemInsideProjectRoot(
                { id: 'evil-1', name: 'Secret.docx', parentReference: { driveId: 'drv-1', path: '/drive/root:/Clients/ITLabSpeed-2' } },
                config
            )
        ).toThrow(/outside project folder/i);

        expect(() =>
            assertItemInsideProjectRoot(
                { id: 'evil-2', name: 'X.docx', parentReference: { driveId: 'drv-OTHER', path: '/drive/root:/Clients/ITLabSpeed' } },
                config
            )
        ).toThrow(/outside project folder/i);
    });

    it('makes zero Graph calls when project has no SharePoint config (empty-by-default guard)', async () => {
        projectFindFirst.mockResolvedValue({ id: 'p1', companyId: 'c1', name: 'ITLabSpeed' });
        spConfigFindUnique.mockResolvedValue(null);

        const result = await listProjectSharePointItems('c1', 'p1', 'u1');
        expect(result).toEqual({ configured: false, items: [], breadcrumbs: [] });
        expect(getMicrosoftGraphToken).not.toHaveBeenCalled();
        expect(graphGet).not.toHaveBeenCalled();
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/unit/services/sharepoint-path-sandbox.test.ts`
Expected: FAIL (`Cannot find module '@/services/sharepoint.service'`).

- [ ] **Step 3: Implement SharePoint Path Sandbox, Discovery, Config Save/Unlink & Teams Discovery**

1. In `backend/src/services/sharepoint.service.ts`:
   - `normalizeSharePointPath(raw)`: strips whitespace and leading/trailing slashes; rejects empty, `\0`, `\`, `.`, and `..` segments.
   - `encodeSharingUrlToGraphPath(url)`: validates `https://` URL, base64url encodes without trailing `=`, returns `/shares/u!${encoded}/driveItem`.
   - `resolveDriveItemRelativePath(item)`: strips `/drive/root:` or `/drives/${id}/root:` prefix from `item.parentReference?.path` and joins `item.name`.
   - `assertItemInsideProjectRoot(item, config)`: if `item.id === config.rootItemId` returns `''`. Verifies `item.parentReference?.driveId === config.driveId`; strips `/drive/root:` prefix from `parentPath` cleanly; ensures `parentPath === config.rootFolderPath` OR `parentPath.startsWith(config.rootFolderPath + '/')`; otherwise throws HTTP `403` `'Requested item is outside project folder scope'`.
   - `saveProjectSharePointConfig`: verifies project in company; resolves folder via `mode === 'link'` (`/shares/u!.../driveItem`, checking `folder` facet exists), `mode === 'picker'` (`GET /drives/${driveId}/items/${itemId}` checking `folder` facet), or `mode === 'create'` (`POST /drives/${driveId}/root:/${encodePath(baseFolder)}:/children` or under root creating folder `${sanitizeFolderName(newFolderName)}`, handling `nameAlreadyExists` cleanly by fetching existing folder). Saves `ProjectSharePointConfig` (`upsert` by `projectId`) and clears stale `ProjectSharePointItem` cache for `projectId`.
   - `listSharePointSites(companyId, q)`: `GET /sites` (`search: q || '*'`, `$select: 'id,displayName,name,webUrl'`).
   - `listSharePointDrives(companyId, siteId)`: `GET /sites/${encodeURIComponent(siteId)}/drives` (`$select: 'id,name,driveType,webUrl'`).
   - `browseDriveFolders(companyId, driveId, itemId)`: `GET /drives/${encodeURIComponent(driveId)}/${itemId ? `items/${encodeURIComponent(itemId)}` : 'root'}/children?$select=id,name,folder,parentReference,webUrl` filtered to `item.folder` folders.
   - `listCompanyTeamsAndChannels(companyId, teamId)`: lists `/me/joinedTeams` (or `/groups?$filter=resourceProvisioningOptions/Any(x:x eq 'Team')`) and `/teams/${encodeURIComponent(teamId)}/channels` for the guided Teams picker in Project Settings.
   - Export `listProjectSharePointItems(companyId, projectId, userId, folderId?)` returning `{ configured: false, items: [], breadcrumbs: [] }` immediately before any token/Graph call if no config exists.
2. Create `backend/src/controllers/sharepoint.controller.ts` wrapping discovery + project SharePoint endpoints cleanly; wire discovery routes in `settings.routes.ts` (readable by `Project.read` + `Company.read`) and project routes in `project.routes.ts`.

- [ ] **Step 4: Run tests & commit Task 2**

Run: `cd backend && npx jest tests/unit/services/sharepoint-path-sandbox.test.ts`
Expected: PASS (`5 passed`).

```bash
git add backend/src/services/sharepoint.service.ts backend/src/controllers/sharepoint.controller.ts backend/src/routes/project.routes.ts backend/src/routes/settings.routes.ts backend/tests/unit/services/sharepoint-path-sandbox.test.ts
git commit -m "feat(sharepoint): add project folder lock config, discovery and path sandbox"
```

---

### Task 3: SharePoint Live Browse, Delta Metadata Sync, >4MB Upload Session, Stream & Portal Guard

**Files:**
- Modify: `backend/src/services/sharepoint.service.ts`
- Modify: `backend/src/controllers/sharepoint.controller.ts`
- Modify: `backend/src/controllers/project.controller.ts` (add `downloadProjectDocument` signed/stream proxy endpoint)
- Modify: `backend/src/routes/project.routes.ts`
- Test: `backend/tests/unit/services/sharepoint-project-ops.test.ts`

**Interfaces:**
- Produces in `backend/src/services/sharepoint.service.ts`:
  - `export const extractGraphRelativePath: (nextOrDeltaUrl: string) => string`
  - `export const GRAPH_PDF_CONVERTIBLE_EXTENSIONS: ReadonlySet<string>` (`doc, docx, dot, dotx, dotm, rtf, odt, xls, xlsx, xlsm, ods, ppt, pptx, pps, ppsx, pot, potx`)
  - `export const classifyPreviewKind: (name: string, mimeType?: string) => 'office' | 'pdf' | 'image' | 'text' | 'download'`
  - `export const uploadProjectSharePointFile: (...) => Promise<any>`
  - `export const createProjectSharePointFolder: (...) => Promise<any>`
  - `export const deleteProjectSharePointItem: (...) => Promise<void>`
  - `export const streamProjectSharePointItem: (...) => Promise<{ stream: Readable; name: string; mimeType: string; size?: number }>`
  - `export const getProjectSharePointItemPreview: (...) => Promise<{ previewKind: string; embedUrl?: string; supportsPdfConversion: boolean; name: string; mimeType: string; extension: string; webUrl?: string }>`
  - `export const streamProjectSharePointItemPdf: (...) => Promise<{ stream: Readable; name: string }>`
  - `export const syncProjectSharePointDelta: (...) => Promise<{ synced: number; removed: number; lastSyncedAt: string }>`

- [ ] **Step 1: Write failing unit tests for delta SSRF check, >4MB upload session, root deletion block & Portal boundary**

Create `backend/tests/unit/services/sharepoint-project-ops.test.ts`:
```ts
import axios from 'axios';
import prisma from '@/prisma/client';
import { getSharePointGraphToken } from '@/services/graph-token.service';
import {
    deleteProjectSharePointItem,
    extractGraphRelativePath,
    syncProjectSharePointDelta,
    uploadProjectSharePointFile,
} from '@/services/sharepoint.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        project: { findFirst: jest.fn() },
        projectSharePointConfig: { findUnique: jest.fn(), update: jest.fn() },
        projectSharePointItem: { upsert: jest.fn(), deleteMany: jest.fn(), findMany: jest.fn() },
    },
}));
jest.mock('@/services/graph-token.service', () => ({
    getMicrosoftGraphToken: jest.fn(),
    getSharePointGraphToken: jest.fn().mockResolvedValue('sp-token'),
}));
jest.mock('@/services/graph.client', () => ({
    GRAPH_API_BASE: 'https://graph.microsoft.com/v1.0',
    graphGet: jest.fn(),
    graphPost: jest.fn(),
    graphPut: jest.fn(),
    graphDelete: jest.fn(),
    graphGetBinary: jest.fn(),
}));
jest.mock('axios');

const { graphGet, graphPost, graphPut } = jest.requireMock('@/services/graph.client');
const mockedAxios = axios as jest.Mocked<typeof axios>;
const spConfigFindUnique = (prisma as any).projectSharePointConfig.findUnique as jest.Mock;
const spConfigUpdate = (prisma as any).projectSharePointConfig.update as jest.Mock;
const spItemUpsert = (prisma as any).projectSharePointItem.upsert as jest.Mock;
const projectFindFirst = prisma.project.findFirst as jest.Mock;

describe('SharePoint Project Ops & Delta Sync', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        projectFindFirst.mockResolvedValue({ id: 'p1', companyId: 'c1' });
        spConfigFindUnique.mockResolvedValue({
            id: 'cfg1',
            companyId: 'c1',
            projectId: 'p1',
            driveId: 'drv1',
            rootItemId: 'root1',
            rootFolderPath: 'Clients/ITLabSpeed',
            accessMode: 'company',
            deltaLink: null,
        });
    });

    it('rejects malicious non-Graph delta/next links (SSRF guard)', () => {
        expect(extractGraphRelativePath('https://graph.microsoft.com/v1.0/drives/d1/items/r1/delta?token=abc')).toBe(
            '/drives/d1/items/r1/delta?token=abc'
        );
        expect(() => extractGraphRelativePath('https://evil.example.com/v1.0/steal')).toThrow(/invalid microsoft graph link/i);
        expect(() => extractGraphRelativePath('http://169.254.169.254/latest/meta-data')).toThrow(/invalid microsoft graph link/i);
    });

    it('uses createUploadSession for files larger than 4 MB and chunks PUTs', async () => {
        const fiveMb = Buffer.alloc(5 * 1024 * 1024, 65);
        graphGet.mockResolvedValue({ id: 'root1', parentReference: { driveId: 'drv1', path: '/drive/root:/Clients' } });
        graphPost.mockResolvedValue({ uploadUrl: 'https://sn3302.up.1drv.com/upload-session-xyz' });
        mockedAxios.put.mockResolvedValue({ data: { id: 'new-item-5mb', name: 'large.pdf' } });

        const uploaded = await uploadProjectSharePointFile('c1', 'p1', 'u1', undefined, {
            buffer: fiveMb,
            originalname: 'large.pdf',
            mimetype: 'application/pdf',
            size: fiveMb.length,
        });

        expect(graphPut).not.toHaveBeenCalled();
        expect(graphPost).toHaveBeenCalledWith(
            '/drives/drv1/items/root1:/large.pdf:/createUploadSession',
            'sp-token',
            expect.any(Object)
        );
        expect(mockedAxios.put).toHaveBeenCalled();
        expect(uploaded.id).toBe('new-item-5mb');
    });

    it('forbids deleting the configured project root folder itself', async () => {
        await expect(deleteProjectSharePointItem('c1', 'p1', 'u1', 'root1')).rejects.toThrow(/root folder/i);
    });

    it('runs delta sync keeping clientVisible strictly false and stores sanitized deltaLink', async () => {
        graphGet.mockResolvedValue({
            value: [
                {
                    id: 'file-1',
                    name: 'Spec.docx',
                    size: 1024,
                    file: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
                    parentReference: { driveId: 'drv1', id: 'root1', path: '/drive/root:/Clients/ITLabSpeed' },
                    webUrl: 'https://contoso.sharepoint.com/spec',
                    lastModifiedDateTime: '2026-12-29T10:00:00Z',
                },
            ],
            '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/drives/drv1/items/root1/delta?token=next123',
        });

        const res = await syncProjectSharePointDelta('c1', 'p1', 'u1');
        expect(res.synced).toBe(1);
        expect(spItemUpsert).toHaveBeenCalledWith(
            expect.objectContaining({
                create: expect.objectContaining({ clientVisible: false }),
            })
        );
        expect(spConfigUpdate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ deltaLink: '/drives/drv1/items/root1/delta?token=next123' }),
            })
        );
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/unit/services/sharepoint-project-ops.test.ts`
Expected: FAIL (`extractGraphRelativePath`, `uploadProjectSharePointFile`, etc. missing).

- [ ] **Step 3: Implement Project SharePoint Operations & Document Signed Download Proxy**

1. Complete `backend/src/services/sharepoint.service.ts`:
   - `extractGraphRelativePath(url)`: validates `url.startsWith(`${GRAPH_API_BASE}/`)`, returns `/${url.slice(GRAPH_API_BASE.length + 1)}`.
   - `listProjectSharePointItems`: fetches `ProjectSharePointConfig`, validates optional `folderId` via `assertItemInsideProjectRoot`, builds `breadcrumbs` array strictly rooted at `config.rootFolderPath`, lists Graph `/children` (sorting folders first, upserting current folder cache into `ProjectSharePointItem`).
   - `syncProjectSharePointDelta`: uses saved `deltaLink` (after passing `extractGraphRelativePath`) or `/drives/${driveId}/items/${rootItemId}/delta`; paginates `@odata.nextLink` capped cleanly; skips items outside `rootFolderPath`; handles `item.deleted` via `deleteMany`; enforces `clientVisible: false` on every synced item; stores sanitized `@odata.deltaLink`.
   - `uploadProjectSharePointFile`: verifies target folder ancestry; sanitizes filename (`safeName`); for `size <= 4 * 1024 * 1024` uses `graphPut`, else `createUploadSession` and chunks via `axios.put` in 3.2 MB (`10 * 320 * 1024`) multiples matching Microsoft Graph range alignment rules (`Content-Range: bytes start-end/total`), rejecting non-Graph upload session URLs (`https://`).
   - `createProjectSharePointFolder`, `streamProjectSharePointItem` (`Content-Disposition` via `buildContentDisposition`), `getProjectSharePointItemPreview` (ancestry check + `POST /drives/{driveId}/items/{itemId}/preview` returning `getUrl` for Word/PPT/Excel/PDF + `classifyPreviewKind` for Word/PPT/Excel/PDF/Images/Text/CSV), `streamProjectSharePointItemPdf` (ancestry check + `GRAPH_PDF_CONVERTIBLE_EXTENSIONS` guard + `graphGetBinary('/drives/.../content?format=pdf', token, 'stream')`), `deleteProjectSharePointItem` (explicitly blocks `itemId === config.rootItemId` with `403`).
2. Add `GET /api/projects/:id/documents/:docId/download` in `backend/src/controllers/project.controller.ts` & `backend/src/routes/project.routes.ts` calling `StorageService.getFileStream` / `getSignedFileUrl` so ERP-uploaded files (`filePath`) download & preview consistently (`?inline=1`).
3. Expose SharePoint endpoints including `/items/:itemId/preview` and `/items/:itemId/preview-pdf` in `backend/src/controllers/sharepoint.controller.ts` & `backend/src/routes/project.routes.ts` using `documentUpload.single('file')`.
4. Add unit assertions in `sharepoint-project-ops.test.ts` verifying `.docx` and `.pptx` map to `previewKind === 'office'` (`supportsPdfConversion: true`), non-Office binary extensions like `.zip` reject `streamProjectSharePointItemPdf` with `400`, and `POST .../preview` / `GET .../preview-pdf` reject out-of-root items with `403`.

- [ ] **Step 4: Run tests & commit Task 3**

Run: `cd backend && npx jest tests/unit/services/sharepoint-project-ops.test.ts tests/unit/services/storage-provider.test.ts`
Expected: PASS.

```bash
git add backend/src/services/sharepoint.service.ts backend/src/controllers/sharepoint.controller.ts backend/src/controllers/project.controller.ts backend/src/routes/project.routes.ts backend/tests/unit/services/sharepoint-project-ops.test.ts
git commit -m "feat(sharepoint): add project SharePoint browse, delta sync, >4MB upload and download"
```

---

### Task 4: Per-Employee Microsoft OAuth Connection, Email Match Guard & SSO Auto-Link

**Files:**
- Create: `backend/src/controllers/my-microsoft.controller.ts`
- Create: `backend/src/routes/my-microsoft.routes.ts`
- Modify: `backend/src/controllers/sso.controller.ts`
- Modify: `backend/src/server.ts` (mount `/api/my-microsoft`)
- Test: `backend/tests/unit/controllers/my-microsoft-auth.test.ts`

**Interfaces:**
- Produces `/api/my-microsoft/*` routes (`authenticate` on all except public `/callback` which checks HMAC signed state).
- Produces in `backend/src/controllers/sso.controller.ts`: optional capture of `accessToken` + `refreshToken` into `UserMicrosoftConnection` when company `integrationsConfig.microsoft.captureSsoTokens === true`.

- [ ] **Step 1: Write failing unit tests for per-user OAuth email verification & state protection**

Create `backend/tests/unit/controllers/my-microsoft-auth.test.ts`:
```ts
import axios from 'axios';
import prisma from '@/prisma/client';
import { signOAuthState } from '@/utils/oauth-state';
import { getMyConnectUrl, handleMyCallback } from '@/controllers/my-microsoft.controller';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        user: { findUnique: jest.fn() },
        company: { findUnique: jest.fn() },
        userMicrosoftConnection: { findUnique: jest.fn(), upsert: jest.fn() },
    },
}));
jest.mock('@/utils/crypto.util', () => ({
    decryptPII: jest.fn((v: string) => (v?.startsWith('enc:') ? v.slice(4) : v)),
    encryptPII: jest.fn((v: string) => `enc:${v}`),
}));
jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const userFindUnique = prisma.user.findUnique as jest.Mock;
const companyFindUnique = prisma.company.findUnique as jest.Mock;
const connUpsert = (prisma as any).userMicrosoftConnection.upsert as jest.Mock;

const mockRes = () => {
    const res: any = { status: jest.fn(), json: jest.fn(), send: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
};

describe('Per-User Microsoft OAuth Controller', () => {
    beforeEach(() => jest.clearAllMocks());

    it('rejects callback with 403 when Microsoft email does not match ERP user email', async () => {
        const state = signOAuthState({ userId: 'u1', companyId: 'c1', provider: 'microsoft_user' });
        userFindUnique.mockResolvedValue({ id: 'u1', companyId: 'c1', email: 'arun@applizor.com' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:sec', tenantId: 'tid' } },
        });
        mockedAxios.post.mockResolvedValue({
            data: { access_token: 'tok', refresh_token: 'ref', expires_in: 3600 },
        });
        mockedAxios.get.mockResolvedValue({
            data: { id: 'ms-uid-2', mail: 'other.person@applizor.com' },
        });

        const res = mockRes();
        await handleMyCallback({ query: { code: 'auth-code', state } } as any, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(connUpsert).not.toHaveBeenCalled();
    });

    it('encrypts and saves UserMicrosoftConnection when email matches ERP user email', async () => {
        const state = signOAuthState({ userId: 'u1', companyId: 'c1', provider: 'microsoft_user' });
        userFindUnique.mockResolvedValue({ id: 'u1', companyId: 'c1', email: 'Arun@Applizor.com' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:sec', tenantId: 'tid' } },
        });
        mockedAxios.post.mockResolvedValue({
            data: { access_token: 'tok-1', refresh_token: 'ref-1', expires_in: 3600, scope: 'User.Read Chat.Read' },
        });
        mockedAxios.get.mockResolvedValue({
            data: { id: 'ms-uid-1', userPrincipalName: 'arun@applizor.com' },
        });

        const res = mockRes();
        await handleMyCallback({ query: { code: 'auth-code', state } } as any, res);

        expect(connUpsert).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { userId: 'u1' },
                create: expect.objectContaining({
                    microsoftEmail: 'arun@applizor.com',
                    accessToken: 'enc:tok-1',
                    refreshToken: 'enc:ref-1',
                }),
            })
        );
        expect(res.send).toHaveBeenCalledWith(expect.stringContaining('connected'));
    });

    it('rejects tampered state in callback', async () => {
        const res = mockRes();
        await handleMyCallback({ query: { code: 'c', state: 'bad-state' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('builds user-scoped authUrl from company tenant OAuth config', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:sec', tenantId: 'tid' } },
        });
        const res = mockRes();
        await getMyConnectUrl({ user: { id: 'u1', companyId: 'c1' } } as any, res);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                authUrl: expect.stringContaining('/oauth2/v2.0/authorize'),
            })
        );
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/unit/controllers/my-microsoft-auth.test.ts`
Expected: FAIL (`Cannot find module '@/controllers/my-microsoft.controller'`).

- [ ] **Step 3: Implement `my-microsoft.controller.ts`, `my-microsoft.routes.ts`, server mount & SSO auto-link**

1. Create `backend/src/controllers/my-microsoft.controller.ts`:
   - `getMyStatus`, `getMyConnectUrl`, `handleMyCallback` (enforces `microsoftEmail === user.email.trim().toLowerCase()`, returns clean `403` HTML if mismatched, encrypts tokens, never logs or renders tokens), `updateMyPreferences` (`personalFolderPath` normalized or empty to clear; `syncOutlookTasks` boolean), `disconnectMyConnection`.
2. Create `backend/src/routes/my-microsoft.routes.ts` & mount in `backend/src/server.ts` BEFORE `errorHandler`: `app.use('/api/my-microsoft', myMicrosoftRoutes);` (making sure `/callback` precedes `router.use(authenticate)`).
3. Enhance `backend/src/controllers/sso.controller.ts`: in `startMicrosoftLogin` and `handleMicrosoftCallback`, read `company?.integrationsConfig?.microsoft?.captureSsoTokens`; if enabled, request `MICROSOFT_USER_GRAPH_SCOPES` and on callback upsert `UserMicrosoftConnection` cleanly for `user.id` when `refresh_token` is present (wrapped in try/catch so encryption/token quirks never block login!).

- [ ] **Step 4: Run tests & commit Task 4**

Run: `cd backend && npx jest tests/unit/controllers/my-microsoft-auth.test.ts`
Expected: PASS (`4 passed`).

```bash
git add backend/src/controllers/my-microsoft.controller.ts backend/src/routes/my-microsoft.routes.ts backend/src/controllers/sso.controller.ts backend/src/server.ts backend/tests/unit/controllers/my-microsoft-auth.test.ts
git commit -m "feat(m365): add per-user Microsoft OAuth connection, email match guard and SSO auto-link"
```

---

### Task 5: Employee Personal Workspace Service (OneDrive, Outlook, Teams, Privacy Lock) & Unified Email Fallback

**Files:**
- Create: `backend/src/services/my-microsoft.service.ts`
- Modify: `backend/src/controllers/my-microsoft.controller.ts`
- Modify: `backend/src/routes/my-microsoft.routes.ts`
- Modify: `backend/src/services/email.service.ts` (support `useUnifiedMicrosoftIntegration`)
- Modify: `backend/src/controllers/settings.controller.ts` (`getEmailConfig`/`saveEmailConfig` expose `useUnifiedMicrosoftIntegration`)
- Test: `backend/tests/unit/services/my-microsoft-privacy.test.ts`

**Interfaces:**
- Produces in `backend/src/services/my-microsoft.service.ts`:
  - `export const listMyOneDriveAndProjectFolders: (reqUser, folderId?) => Promise<...>`
  - `export const uploadMyOneDriveFile: (reqUser, folderId, file) => Promise<...>`
  - `export const streamMyOneDriveFile: (reqUser, itemId) => Promise<...>`
  - `export const getMyOneDriveItemPreview: (reqUser, itemId) => Promise<...>`
  - `export const streamMyOneDriveItemPdf: (reqUser, itemId) => Promise<...>`
  - `export const sendMyOutlookEmail: (reqUser, input: { to: string; subject: string; bodyHtml: string }) => Promise<void>`
  - `export const getMyOutlookEvents: (reqUser, startIso, endIso) => Promise<...>`
  - `export const syncMyTasksToOutlook: (reqUser) => Promise<{ synced: number; updated: number; failed: number }>`
  - `export const getMyOutlookMessages: (reqUser) => Promise<{ available: boolean; reason?: string; messages: any[] }>`
  - `export const getMyTeamsOverview: (reqUser) => Promise<{ teams: any[]; chats: any[]; canReadChats: boolean }>`

- [ ] **Step 1: Write failing unit tests for Privacy Split, Personal Path Lock & Email Unification**

Create `backend/tests/unit/services/my-microsoft-privacy.test.ts`:
```ts
import prisma from '@/prisma/client';
import { resolveUserGraphContext } from '@/services/graph-token.service';
import {
    getMyOutlookEvents,
    getMyOutlookMessages,
    getMyTeamsOverview,
    listMyOneDriveAndProjectFolders,
} from '@/services/my-microsoft.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        userMicrosoftConnection: { findUnique: jest.fn() },
        employee: { findFirst: jest.fn() },
        projectMember: { findMany: jest.fn() },
        task: { findMany: jest.fn() },
    },
}));
jest.mock('@/services/graph-token.service', () => ({
    resolveUserGraphContext: jest.fn(),
}));
jest.mock('@/services/graph.client', () => ({
    graphGet: jest.fn(),
    graphPost: jest.fn(),
    graphPatch: jest.fn(),
    graphPut: jest.fn(),
    graphGetBinary: jest.fn(),
}));

const { graphGet } = jest.requireMock('@/services/graph.client');
const mockedResolveCtx = resolveUserGraphContext as jest.Mock;
const connFindUnique = (prisma as any).userMicrosoftConnection.findUnique as jest.Mock;
const empFindFirst = prisma.employee.findFirst as jest.Mock;

describe('My Microsoft Privacy & Isolation', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        empFindFirst.mockResolvedValue(null);
    });

    it('blocks personal Outlook inbox messages in app_only mode without calling Graph', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'app_only',
            accessToken: 'app-tok',
            userPrefix: '/users/emp%40applizor.com',
            microsoftEmail: 'emp@applizor.com',
        });

        const res = await getMyOutlookMessages({ id: 'u1', companyId: 'c1', email: 'emp@applizor.com' });
        expect(res).toEqual({ available: false, reason: 'personal_connect_required', messages: [] });
        expect(graphGet).not.toHaveBeenCalled();
    });

    it('withholds private 1:1 chats in app_only mode while returning joinedTeams', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'app_only',
            accessToken: 'app-tok',
            userPrefix: '/users/emp%40applizor.com',
            microsoftEmail: 'emp@applizor.com',
        });
        graphGet.mockResolvedValueOnce({ value: [{ id: 't1', displayName: 'Engineering' }] });
        graphGet.mockResolvedValueOnce({ value: [{ id: 'ch1', displayName: 'General' }] });

        const res = await getMyTeamsOverview({ id: 'u1', companyId: 'c1', email: 'emp@applizor.com' });
        expect(res.canReadChats).toBe(false);
        expect(res.chats).toEqual([]);
        expect(res.teams).toHaveLength(1);
        expect(graphGet).not.toHaveBeenCalledWith(expect.stringContaining('/chats'), expect.anything(), expect.anything());
    });

    it('allows delegated user to read own inbox & chats via /me', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'delegated',
            accessToken: 'user-tok',
            userPrefix: '/me',
            microsoftEmail: 'emp@applizor.com',
        });
        graphGet.mockResolvedValue({ value: [{ id: 'msg1', subject: 'Sprint' }] });

        const inbox = await getMyOutlookMessages({ id: 'u1', companyId: 'c1', email: 'emp@applizor.com' });
        expect(inbox.available).toBe(true);
        expect(graphGet).toHaveBeenCalledWith('/me/messages', 'user-tok', expect.any(Object));
    });

    it('queries /users/{jwtEmail}/calendarView for calendar in app_only mode', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'app_only',
            accessToken: 'app-tok',
            userPrefix: '/users/emp%40applizor.com',
            microsoftEmail: 'emp@applizor.com',
        });
        graphGet.mockResolvedValue({ value: [] });

        await getMyOutlookEvents(
            { id: 'u1', companyId: 'c1', email: 'emp@applizor.com' },
            '2026-12-28T00:00:00Z',
            '2027-01-04T00:00:00Z'
        );
        expect(graphGet).toHaveBeenCalledWith(
            '/users/emp%40applizor.com/calendarView',
            'app-tok',
            expect.any(Object)
        );
    });

    it('rejects escaping personalFolderPath with outside folderId in OneDrive', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'delegated',
            accessToken: 'user-tok',
            userPrefix: '/me',
            microsoftEmail: 'emp@applizor.com',
        });
        connFindUnique.mockResolvedValue({ personalFolderPath: 'WorkDocs' });
        graphGet.mockResolvedValue({
            id: 'other-folder',
            parentReference: { path: '/drive/root:/PrivateVault' },
        });

        await expect(
            listMyOneDriveAndProjectFolders(
                { id: 'u1', companyId: 'c1', email: 'emp@applizor.com' },
                'other-folder'
            )
        ).rejects.toThrow(/outside personal folder/i);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/unit/services/my-microsoft-privacy.test.ts`
Expected: FAIL (`Cannot find module '@/services/my-microsoft.service'`).

- [ ] **Step 3: Implement `my-microsoft.service.ts`, complete endpoints & unify Email fallback**

1. Create `backend/src/services/my-microsoft.service.ts`:
   - Uses `resolveUserGraphContext` strictly from JWT `reqUser`.
   - Implements Drive listing + upload (`<=4MB` `PUT` / `>4MB` `createUploadSession`) + stream download + Word/PPT/Excel/PDF/Image/Text preview (`getMyOneDriveItemPreview`, `streamMyOneDriveItemPdf` using Graph `/preview` and `/content?format=pdf`) locked inside `personalFolderPath` when configured, plus lists only `ProjectSharePointConfig` entries for projects where user's `Employee` is in `ProjectMember`.
   - Implements `getMyOutlookEvents` (`/calendarView` including `onlineMeeting.joinUrl`) and `syncMyTasksToOutlook` (pushes user's assigned non-done tasks with `dueDate`, up to 100, using `transactionId: "applizor-user-task-${task.id}"` and checking existing category `'Applizor My Tasks'` events so updates remain idempotent).
   - Implements `getMyOutlookMessages` and `sendMyOutlookEmail` (both strictly require `ctx.mode === 'delegated'` — returns `{ available: false, reason: 'personal_connect_required', messages: [] }` if not delegated).
   - Implements `getMyTeamsOverview` (lists `joinedTeams` + channels + channel recent posts + `webUrl`; fetches `/me/chats` ONLY when `ctx.mode === 'delegated'`, else `{ canReadChats: false, chats: [] }`).
2. Wire new handlers in `my-microsoft.controller.ts` & `my-microsoft.routes.ts`.
3. Update `backend/src/services/email.service.ts` (`resolveMicrosoftEmailConfig` / `sendViaMicrosoftGraphDirect`) & `settings.controller.ts`: if `useUnifiedMicrosoftIntegration === true` and `emailConfig` has no explicit `microsoftRefreshToken`, resolve decrypted token via `getMicrosoftGraphToken(companyId)` cleanly.

- [ ] **Step 4: Run tests & commit Task 5**

Run: `cd backend && npx jest tests/unit/services/my-microsoft-privacy.test.ts`
Expected: PASS (`5 passed`).

```bash
git add backend/src/services/my-microsoft.service.ts backend/src/controllers/my-microsoft.controller.ts backend/src/routes/my-microsoft.routes.ts backend/src/services/email.service.ts backend/src/controllers/settings.controller.ts backend/tests/unit/services/my-microsoft-privacy.test.ts
git commit -m "feat(m365): add employee personal workspace endpoints, privacy guards and email unification"
```

---

### Task 6: Frontend — Project Settings SharePoint Picker, Guided Teams Picker & Project Files SharePoint Panel

**Files:**
- Create: `frontend/lib/api/microsoft-workspace.ts`
- Create: `frontend/components/files/MicrosoftFilePreviewDialog.tsx`
- Create: `frontend/components/projects/SharePointFolderPickerDialog.tsx`
- Create: `frontend/components/projects/ProjectSharePointPanel.tsx`
- Modify: `frontend/app/(main)/projects/[id]/settings/page.tsx`
- Modify: `frontend/app/(main)/projects/[id]/files/page.tsx`

**Interfaces:**
- Consumes Project SharePoint + Admin Discovery endpoints from Tasks 2 & 3.
- `SharePointFolderPickerDialog({ isOpen, onClose, onSelect })` emits `{ siteId, siteName, driveId, driveName, itemId, folderPath }`.
- `MicrosoftFilePreviewDialog({ isOpen, onClose, file, source })` renders inline preview for Word (`.doc/.docx/.rtf/.odt`), PowerPoint (`.ppt/.pptx/.pps/.ppsx`), Excel (`.xls/.xlsx/.xlsm/.ods/.csv`), PDF, Images, and Text/Code (`Document PDF View` + `Interactive Microsoft 365 Viewer` toggle + `Open in Word/PowerPoint/Excel Online` + `Download`).

- [ ] **Step 1: Write `frontend/lib/api/microsoft-workspace.ts` typed API client**

Include strongly typed helpers for:
- `discoveryApi` (`listSites`, `listSiteDrives`, `browseFolders`, `listTeams`, `listChannels`)
- `projectSharePointApi` (`getConfig`, `saveConfig`, `unlinkConfig`, `listItems`, `syncDelta`, `createFolder`, `uploadFile`, `deleteItem`, `getPreview`, `fetchPreviewPdfBlob`, `downloadItemBlob`)
- `myMicrosoftApi` (`getStatus`, `getConnectUrl`, `updatePreferences`, `disconnect`, `getDriveItems`, `uploadDriveFile`, `downloadDriveItemBlob`, `getDrivePreview`, `fetchDrivePreviewPdfBlob`, `getOutlookEvents`, `syncMyTasks`, `getOutlookMessages`, `sendMyEmail`, `getTeams`)

- [ ] **Step 2: Build `SharePointFolderPickerDialog.tsx` & update `projects/[id]/settings/page.tsx`**

1. Create `frontend/components/projects/SharePointFolderPickerDialog.tsx` using Fresh Light UI (`Dialog`, `CustomSelect`, folder breadcrumbs, search filter, `Select this folder` action — responsive, zero `backdrop-blur`/`gray-*`).
2. Update `frontend/app/(main)/projects/[id]/settings/page.tsx`:
   - Add **`SharePoint folder sync`** card (`ent-card`) supporting 3 explicit modes:
     - **Browse & Pick Folder** (opens `SharePointFolderPickerDialog`)
     - **Paste SharePoint Folder Link** (`mode: 'link'`)
     - **Create Folder `Projects/<Name>` & Link** (`mode: 'create'`)
     - Access mode `CustomSelect` (`company` vs `user_delegated`), Save / Unlink buttons, status pill (`Linked: Clients/ITLabSpeed` or `Not configured — nothing shown in Project Files`).
   - Upgrade **Microsoft Teams** block to load Teams & Channels dropdowns (`CustomSelect`) when M365 is connected, storing both `settings.teamId` + `externalChannelId` via `/projects/${id}/integrations` (preserving manual input toggle as fallback).

- [ ] **Step 3: Build `MicrosoftFilePreviewDialog.tsx`, `ProjectSharePointPanel.tsx` & update `projects/[id]/files/page.tsx`**

1. Create `frontend/components/files/MicrosoftFilePreviewDialog.tsx` (`Dialog maxWidth="7xl"`):
   - Auto-detects file type (`.doc/.docx/.rtf/.odt`, `.ppt/.pptx/.pps/.ppsx`, `.xls/.xlsx/.xlsm/.ods/.csv`, `.pdf`, images `.png/.jpg/.jpeg/.webp/.gif/.bmp`, text `.txt/.md/.json/.xml/.log`).
   - For Word/PPT/Excel in SharePoint/OneDrive: renders crisp same-origin Blob PDF via `/preview-pdf` (Microsoft Graph `/content?format=pdf` — zero `applizor-gotenberg` CPU impact!), plus an **"Interactive Viewer"** tab (`POST .../preview` `getUrl` iframe), **`Open in Office Online`** button (`webUrl`), and **`Download`** button.
   - For PDF/Images/Text/CSV: loads blob cleanly via `/content` proxy with object-URL cleanup on unmount/close.
2. Create `frontend/components/projects/ProjectSharePointPanel.tsx`:
   - When `configured === false` → clean empty card stating no SharePoint folder path is linked for this project yet + CTA link to Project Settings (no background Graph calls triggered).
   - When `configured === true` → breadcrumbs locked inside configured folder (`rootFolderPath` root), `Upload`, `New folder`, `Sync` button (`lastSyncedAt` timestamp), responsive table (`< md` cards + desktop `ent-table`), clicking any file name or **Preview** button opens `MicrosoftFilePreviewDialog`, plus download, external SharePoint link, and delete gated by `canUpload` / `canDelete`.
3. Update `frontend/app/(main)/projects/[id]/files/page.tsx`:
   - Clean tab bar switching between **`ERP Uploaded Files`** and **`SharePoint Folder`**.
   - Fix `handleDownload` & add **Preview** button for ERP files via `/api/projects/${params.id}/documents/${doc.id}/download` safely instead of undefined `doc.fileUrl`.

- [ ] **Step 4: Verify frontend compile & commit Task 6**

Run: `cd frontend && npx tsc --noEmit --pretty false && npm run lint`
Expected: Exit `0` with zero new errors.

```bash
git add frontend/lib/api/microsoft-workspace.ts frontend/components/files/MicrosoftFilePreviewDialog.tsx frontend/components/projects/SharePointFolderPickerDialog.tsx frontend/components/projects/ProjectSharePointPanel.tsx frontend/app/\(main\)/projects/\[id\]/settings/page.tsx frontend/app/\(main\)/projects/\[id\]/files/page.tsx
git commit -m "feat(frontend): add Project SharePoint folder lock picker, Word/PPT/Excel previewer and SharePoint files panel"
```

---

### Task 7: Frontend — Employee `My Microsoft 365` Hub, Profile Connect Card & Admin Hybrid Controls

**Files:**
- Create: `frontend/app/(main)/my-microsoft/page.tsx`
- Modify: `frontend/app/(main)/profile/page.tsx`
- Modify: `frontend/components/Sidebar.tsx`
- Modify: `frontend/components/ui/CommandPalette.tsx`
- Modify: `frontend/app/(main)/settings/integrations/page.tsx`
- Modify: `frontend/app/(main)/settings/email/page.tsx`

- [ ] **Step 1: Add `Microsoft 365` personal connection card to `/profile`**

Update `frontend/app/(main)/profile/page.tsx` to display `myMicrosoftApi.getStatus()`:
- Shows badge (`Personal account connected`, `Email auto-detect active`, or `Not connected`), Microsoft email, Base OneDrive folder path filter input, `Connect / Reconnect / Disconnect My Microsoft 365` button, and **`Open My Microsoft 365`** link.

- [ ] **Step 2: Create `/my-microsoft` Personal Workspace Hub & wire Sidebar / CommandPalette**

1. Create `frontend/app/(main)/my-microsoft/page.tsx` (`PageHeader` + 3-tab Fresh Light interface):
   - **Tab 1: OneDrive & My Project Folders:** Optional personal `Base Folder Path` lock input + Save button, breadcrumbs locked if base folder set, **inline Preview (`MicrosoftFilePreviewDialog` for Word/PPT/Excel/PDF/Images/Text/CSV)**, upload/download, and **"Assigned Project SharePoint Folders"** list linking directly into projects where user is a member and SharePoint is configured.
   - **Tab 2: Outlook Calendar & Inbox:** Upcoming Outlook events timeline (with 1-click **"Join Teams Meeting"** link when present), **"Sync My Assigned Tasks to My Outlook"** button (`synced/updated` summary pill), plus Personal Inbox list + Compose/Reply (`delegated` connected) OR clean privacy notice banner with **"Connect personal Microsoft 365 to view & send mail"** button (`app_only` mode).
   - **Tab 3: Microsoft Teams:** Joined Teams & Channels + latest Channel posts + **"Open in Teams"** link + Private 1:1 / Group Chats section (available when `canReadChats === true`, otherwise privacy prompt to connect personal account).
2. Add `{ name: 'My Microsoft 365', href: '/my-microsoft', icon: Cloud, category: 'Operations' }` (using Lucide `Cloud` icon imported alongside existing Lucide icons — no module restriction so every employee can open their own workspace) in `frontend/components/Sidebar.tsx` and `frontend/components/ui/CommandPalette.tsx`.

- [ ] **Step 3: Upgrade Admin `/settings/integrations` & `/settings/email`**

1. In `frontend/app/(main)/settings/integrations/page.tsx`:
   - Add **"Employee Email Auto-Detection (Azure App-Only)"** card (`appOnlyEnabled` switch, `captureSsoTokens` switch, default SharePoint site/library inputs for 1-click folder creation, User Connect Redirect URI copy box `/api/my-microsoft/callback`, required Azure Application permissions checklist, and **"Test App-Only Mode"** button).
2. In `frontend/app/(main)/settings/email/page.tsx`:
   - Under `provider === 'microsoft'` default config, add optional toggle **"Reuse Microsoft 365 Integrations connection (`Mail.Send`)"** (`useUnifiedMicrosoftIntegration`) so admins only connect Azure once if preferred.

- [ ] **Step 4: Verify frontend compile & commit Task 7**

Run: `cd frontend && npm run lint && npx tsc --noEmit --pretty false && npm run build`
Expected: Exit `0`.

```bash
git add frontend/app/\(main\)/my-microsoft/page.tsx frontend/app/\(main\)/profile/page.tsx frontend/components/Sidebar.tsx frontend/components/ui/CommandPalette.tsx frontend/app/\(main\)/settings/integrations/page.tsx frontend/app/\(main\)/settings/email/page.tsx
git commit -m "feat(frontend): add My Microsoft 365 personal hub, profile OAuth link and admin app-only setup"
```

---

### Task 8: End-to-End Integration Verification & OKF Docs Update

**Files:**
- Modify: `okf/modules/platform-services.md`
- Modify: `okf/modules/projects-tasks.md`

- [ ] **Step 1: Run targeted backend unit tests + TypeScript build**

```bash
cd backend && \
npx prisma validate && \
npx jest tests/unit/services/graph-token-hybrid.test.ts \
  tests/unit/services/sharepoint-path-sandbox.test.ts \
  tests/unit/services/sharepoint-project-ops.test.ts \
  tests/unit/services/my-microsoft-privacy.test.ts \
  tests/unit/controllers/my-microsoft-auth.test.ts \
  tests/unit/services/storage-provider.test.ts && \
npm run build
```
Expected: All 6 targeted suites PASS, `tsc` build exits `0`.

- [ ] **Step 2: Run full frontend lint, typecheck & Next build + secret scan + UI hygiene check**

```bash
cd frontend && npm run lint && npx tsc --noEmit --pretty false && npm run build && \
cd .. && bash scripts/check-secrets.sh
```
Verify zero banned tokens (`backdrop-blur`, `blur-2xl`, `blur-3xl`, `font-black`, `bg-primary-600`) in newly added/edited frontend files.

- [ ] **Step 3: Update OKF docs & commit**

Update [okf/modules/platform-services.md](../../../okf/modules/platform-services.md) and [okf/modules/projects-tasks.md](../../../okf/modules/projects-tasks.md) with new models (`ProjectSharePointConfig`, `ProjectSharePointItem`, `UserMicrosoftConnection`), `/api/my-microsoft/*`, `/api/projects/:id/sharepoint/*`, and `/my-microsoft` UI route, then verify `bash scripts/check-secrets.sh` cleanly.

```bash
git add okf/modules/platform-services.md okf/modules/projects-tasks.md
git commit -m "docs(okf): document Microsoft 365 SharePoint folder sync and personal user hub"
```
