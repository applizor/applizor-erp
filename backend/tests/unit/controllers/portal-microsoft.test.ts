import axios from 'axios';
import prisma from '@/prisma/client';
import {
    extractVerifiedMicrosoftEmails,
    getPortalMicrosoftConnectUrl,
    handlePortalMicrosoftCallback,
} from '@/controllers/portal-microsoft.controller';
import {
    createPortalSharePointFile,
    listPortalProjectSharePointItems,
    uploadPortalSharePointFile,
} from '@/services/portal-microsoft.service';
import { getMicrosoftAdminConsentUrl } from '@/controllers/settings.controller';
import { getPortalMicrosoftGraphToken } from '@/services/graph-token.service';
import { graphGet, graphPost } from '@/services/graph.client';
import { getProjectAccess } from '@/utils/portal-access';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn() },
        client: { findFirst: jest.fn() },
        clientTeamMember: { findFirst: jest.fn() },
        portalMicrosoftConnection: {
            findUnique: jest.fn(),
            upsert: jest.fn(),
            deleteMany: jest.fn(),
        },
        projectSharePointConfig: { findUnique: jest.fn() },
    },
}));

jest.mock('@/utils/oauth-state', () => ({
    getOAuthStateSecret: jest.fn(() => 'test-secret'),
    signOAuthState: jest.fn((payload: any) => Buffer.from(JSON.stringify(payload)).toString('base64url')),
    verifyOAuthState: jest.fn((token: string) => {
        if (token === 'invalid') throw new Error('Invalid');
        return JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    }),
}));

jest.mock('@/utils/crypto.util', () => ({
    encryptPII: jest.fn((v: string) => `enc:${v}`),
    decryptPII: jest.fn((v: string) => (v.startsWith('enc:') ? v.slice(4) : v)),
}));

jest.mock('@/utils/backend-url', () => ({
    getBackendBaseUrl: jest.fn(() => 'https://api.iam.applizor.com'),
    isMissingEncryptionKeyError: jest.fn(() => false),
    MISSING_ENCRYPTION_KEY_MESSAGE: 'Missing key',
}));

jest.mock('@/services/graph-token.service', () => {
    const actual = jest.requireActual('@/services/graph-token.service');
    return {
        ...actual,
        getPortalMicrosoftGraphToken: jest.fn(),
    };
});

jest.mock('@/services/graph.client', () => ({
    GRAPH_API_BASE: 'https://graph.microsoft.com/v1.0',
    graphGet: jest.fn(),
    graphPost: jest.fn(),
    graphPut: jest.fn(),
    graphGetBinary: jest.fn(),
}));

jest.mock('@/utils/portal-access', () => ({
    getProjectAccess: jest.fn(),
}));

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const companyFindUnique = prisma.company.findUnique as jest.Mock;
const clientFindFirst = prisma.client.findFirst as jest.Mock;
const memberFindFirst = prisma.clientTeamMember.findFirst as jest.Mock;
const portalConnFindUnique = (prisma as any).portalMicrosoftConnection.findUnique as jest.Mock;
const portalConnUpsert = (prisma as any).portalMicrosoftConnection.upsert as jest.Mock;
const spConfigFindUnique = (prisma as any).projectSharePointConfig.findUnique as jest.Mock;
const mockedGetPortalToken = getPortalMicrosoftGraphToken as jest.Mock;
const mockedGraphGet = graphGet as jest.Mock;
const mockedGraphPost = graphPost as jest.Mock;
const mockedGetProjectAccess = getProjectAccess as jest.Mock;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

describe('Client Portal Microsoft 365 & Teams integration + Org Admin Consent', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        companyFindUnique.mockResolvedValue({
            ssoConfig: {
                microsoft: {
                    clientId: 'app-client-id',
                    clientSecret: 'enc:app-secret',
                    tenantId: 'common',
                },
            },
        });
    });

    it('extractVerifiedMicrosoftEmails decodes standard and B2B #EXT# guest UPN forms', () => {
        const direct = extractVerifiedMicrosoftEmails({
            mail: 'Ajay@ITLabSpeed.com',
            userPrincipalName: 'ajay@itlabspeed.com',
        });
        expect(direct).toContain('ajay@itlabspeed.com');

        const guest = extractVerifiedMicrosoftEmails({
            mail: '',
            userPrincipalName: 'ajay_kumar_itlabspeed.com#EXT#@applizorsoftech.onmicrosoft.com',
            otherMails: ['alt@itlabspeed.com'],
        });
        expect(guest).toContain('ajay_kumar@itlabspeed.com');
        expect(guest).toContain('alt@itlabspeed.com');
    });

    it('builds portal Microsoft authUrl with /api/portal/microsoft/callback and select_account default prompt', async () => {
        const res = mockRes();
        await getPortalMicrosoftConnectUrl(
            {
                portalActor: {
                    companyId: 'c1',
                    actorType: 'client',
                    clientId: 'cl1',
                    memberId: null,
                },
                client: { email: 'ajay@itlabspeed.com' },
                query: {},
            } as any,
            res
        );

        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                redirectUri: 'https://api.iam.applizor.com/api/portal/microsoft/callback',
                authUrl: expect.stringContaining('/oauth2/v2.0/authorize'),
            })
        );
        const url = res.json.mock.calls[0][0].authUrl as string;
        expect(url).toContain('prompt=select_account');
        expect(url).toContain('login_hint=ajay%40itlabspeed.com');
    });

    it('rejects portal callback with 403 when Microsoft account email does not match portal actor', async () => {
        clientFindFirst.mockResolvedValue({ email: 'ajay@itlabspeed.com' });
        mockedAxios.post.mockResolvedValueOnce({
            data: { access_token: 'ms-acc', refresh_token: 'ms-ref', expires_in: 3600 },
        });
        mockedAxios.get.mockResolvedValueOnce({
            data: {
                id: 'oid-other',
                mail: 'intruder@other.com',
                userPrincipalName: 'intruder@other.com',
            },
        });

        const state = Buffer.from(
            JSON.stringify({
                provider: 'microsoft_portal',
                companyId: 'c1',
                actorType: 'client',
                clientId: 'cl1',
                memberId: null,
            })
        ).toString('base64url');

        const res = mockRes();
        await handlePortalMicrosoftCallback({ query: { code: 'auth-code', state } } as any, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(portalConnUpsert).not.toHaveBeenCalled();
    });

    it('saves encrypted PortalMicrosoftConnection when client_member matches B2B #EXT# guest email', async () => {
        memberFindFirst.mockResolvedValue({ email: 'priya@itlabspeed.com' });
        mockedAxios.post.mockResolvedValueOnce({
            data: {
                access_token: 'portal-acc',
                refresh_token: 'portal-ref',
                expires_in: 3600,
                scope: 'User.Read Files.ReadWrite.All',
            },
        });
        mockedAxios.get.mockResolvedValueOnce({
            data: {
                id: 'oid-priya',
                mail: null,
                userPrincipalName: 'priya_itlabspeed.com#EXT#@applizorsoftech.onmicrosoft.com',
            },
        });

        const state = Buffer.from(
            JSON.stringify({
                provider: 'microsoft_portal',
                companyId: 'c1',
                actorType: 'client_member',
                clientId: 'cl1',
                memberId: 'mem1',
            })
        ).toString('base64url');

        const res = mockRes();
        await handlePortalMicrosoftCallback({ query: { code: 'auth-code', state } } as any, res);

        expect(portalConnUpsert).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { clientTeamMemberId: 'mem1' },
                create: expect.objectContaining({
                    companyId: 'c1',
                    clientTeamMemberId: 'mem1',
                    microsoftEmail: 'priya@itlabspeed.com',
                    accessToken: 'enc:portal-acc',
                    refreshToken: 'enc:portal-ref',
                }),
            })
        );
        expect(res.send).toHaveBeenCalledWith(expect.stringContaining('Microsoft 365 &amp; Teams connected'));
    });

    it('returns connected:false with zero leaked files when portal user has not linked Microsoft', async () => {
        const actor = { companyId: 'c1', actorType: 'client' as const, clientId: 'cl1' };
        mockedGetProjectAccess.mockResolvedValue({ isMainClient: true, project: { id: 'p1' } });
        spConfigFindUnique.mockResolvedValue({
            projectId: 'p1',
            driveId: 'drv1',
            rootItemId: 'root1',
            rootFolderPath: 'Clients/ITLabSpeed',
            driveName: 'Documents',
        });
        portalConnFindUnique.mockResolvedValue(null);

        const res = await listPortalProjectSharePointItems(actor, 'p1');
        expect(res).toMatchObject({ configured: true, connected: false, items: [] });
        expect(mockedGetPortalToken).not.toHaveBeenCalled();
        expect(mockedGraphGet).not.toHaveBeenCalled();
    });

    it('falls back to /me/drive/sharedWithMe scoped strictly inside project folder when root returns 403', async () => {
        const actor = { companyId: 'c1', actorType: 'client' as const, clientId: 'cl1' };
        mockedGetProjectAccess.mockResolvedValue({ isMainClient: true, project: { id: 'p1' } });
        spConfigFindUnique.mockResolvedValue({
            projectId: 'p1',
            driveId: 'drv1',
            rootItemId: 'root1',
            rootFolderPath: 'Clients/ITLabSpeed',
            driveName: 'Documents',
        });
        portalConnFindUnique.mockResolvedValue({
            companyId: 'c1',
            clientId: 'cl1',
            microsoftEmail: 'ajay@itlabspeed.com',
        });
        mockedGetPortalToken.mockResolvedValue('portal-delegated-token');

        const forbiddenErr = Object.assign(new Error('Access denied'), { status: 403 });
        mockedGraphGet
            .mockRejectedValueOnce(forbiddenErr)
            .mockResolvedValueOnce({
                value: [
                    {
                        remoteItem: {
                            id: 'sub-allowed',
                            name: 'Deliverables',
                            folder: { childCount: 2 },
                            parentReference: {
                                driveId: 'drv1',
                                path: '/drive/root:/Clients/ITLabSpeed',
                            },
                        },
                    },
                    {
                        remoteItem: {
                            id: 'other-client-secret',
                            name: 'OtherClient.docx',
                            file: { mimeType: 'application/pdf' },
                            parentReference: {
                                driveId: 'drv1',
                                path: '/drive/root:/Clients/CompetitorCo',
                            },
                        },
                    },
                ],
            });

        const res = await listPortalProjectSharePointItems(actor, 'p1');
        expect(res.connected).toBe(true);
        expect(res.accessScope).toBe('shared_subitems');
        expect(res.items.map((i: any) => i.itemId)).toEqual(['sub-allowed']);
    });

    it('enforces canUploadDocuments for client_member when creating or uploading SharePoint files', async () => {
        const actor = {
            companyId: 'c1',
            actorType: 'client_member' as const,
            clientId: 'cl1',
            memberId: 'mem1',
        };
        spConfigFindUnique.mockResolvedValue({
            projectId: 'p1',
            driveId: 'drv1',
            rootItemId: 'root1',
            rootFolderPath: 'Clients/ITLabSpeed',
        });
        mockedGetPortalToken.mockResolvedValue('portal-token');
        mockedGetProjectAccess.mockResolvedValueOnce({
            isMainClient: false,
            project: { id: 'p1' },
            membership: { canUploadDocuments: false },
        });

        await expect(
            createPortalSharePointFile(actor, 'p1', undefined, { name: 'Notes', fileType: 'md', content: '# Hi' })
        ).rejects.toThrow(/permission/i);

        mockedGetProjectAccess.mockResolvedValueOnce({
            isMainClient: false,
            project: { id: 'p1' },
            membership: { canUploadDocuments: false },
        });

        await expect(
            uploadPortalSharePointFile(actor, 'p1', undefined, {
                buffer: Buffer.from('x'),
                originalname: 'x.txt',
                mimetype: 'text/plain',
            })
        ).rejects.toThrow(/permission/i);

        mockedGetProjectAccess.mockResolvedValueOnce({
            isMainClient: false,
            project: { id: 'p1' },
            membership: { canUploadDocuments: true },
        });
        mockedGraphGet.mockResolvedValueOnce({
            id: 'root1',
            name: 'ITLabSpeed',
            folder: {},
            parentReference: { driveId: 'drv1', path: '/drive/root:/Clients' },
        });
        mockedGraphPost.mockResolvedValueOnce({ uploadUrl: 'https://sn3302.up.1drv.com/upload-session' });
        (mockedAxios.put as jest.Mock).mockResolvedValueOnce({
            data: { id: 'created-docx-1', name: 'Summary.docx' },
        });

        const created = await createPortalSharePointFile(actor, 'p1', undefined, {
            name: 'Summary',
            fileType: 'docx',
            content: 'Sprint summary notes',
        });
        expect(created.itemId).toBe('created-docx-1');
    });

    it('generates Microsoft tenant /v2.0/adminconsent URL for one-click org approval', async () => {
        const res = mockRes();
        await getMicrosoftAdminConsentUrl({ user: { companyId: 'c1', id: 'u1' } } as any, res);
        expect(res.json).toHaveBeenCalledTimes(1);
        const payloadStr = JSON.stringify(res.json.mock.calls[0][0]);
        expect(payloadStr).toContain('/v2.0/adminconsent');
        expect(payloadStr).toContain('app-client-id');
        expect(payloadStr).toContain('scope=https%3A%2F%2Fgraph.microsoft.com%2F.default');
    });
});
