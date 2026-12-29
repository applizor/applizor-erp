import axios from 'axios';
import prisma from '@/prisma/client';
import { getMicrosoftGraphToken, invalidateAppOnlyTokenCache, resolveUserGraphContext } from '@/services/graph-token.service';
import { graphGet } from '@/services/graph.client';
import { invalidate } from '@/utils/config-cache';
import * as spController from '@/controllers/sharepoint.controller';
import * as myMsController from '@/controllers/my-microsoft.controller';
import * as settingsController from '@/controllers/settings.controller';
import { getMyTeamChannelMessages, getMyTeamsOverview } from '@/services/my-microsoft.service';
import { resolveEmailConfig, sendEmailDirect } from '@/services/email.service';
import * as spService from '@/services/sharepoint.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn(), update: jest.fn() },
        employee: { findUnique: jest.fn(), findFirst: jest.fn() },
        project: { findFirst: jest.fn() },
        projectMember: { findFirst: jest.fn() },
        userMicrosoftConnection: { findUnique: jest.fn(), update: jest.fn() },
    },
}));
jest.mock('@/services/graph-token.service', () => {
    const actual = jest.requireActual('@/services/graph-token.service');
    return {
        ...actual,
        getMicrosoftGraphToken: jest.fn(),
        resolveUserGraphContext: jest.fn(),
        getSharePointGraphToken: jest.fn(),
        invalidateAppOnlyTokenCache: jest.fn(),
    };
});
jest.mock('@/services/graph.client', () => ({
    GRAPH_API_BASE: 'https://graph.microsoft.com/v1.0',
    graphGet: jest.fn(),
    graphPost: jest.fn(),
    graphPatch: jest.fn(),
    graphPut: jest.fn(),
    graphDelete: jest.fn(),
    graphGetBinary: jest.fn(),
}));
jest.mock('@/utils/config-cache', () => ({
    TTL: { EMAIL_CONFIG: 60000, S3_CONFIG: 60000 },
    getOrSet: jest.fn(async (_k: string, _t: number, loader: () => Promise<any>) => loader()),
    invalidate: jest.fn(),
}));
jest.mock('@/utils/crypto.util', () => ({
    decryptPII: jest.fn(),
    encryptPII: jest.fn(),
}));
jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedGet = graphGet as jest.Mock;
const mockedCompanyToken = getMicrosoftGraphToken as jest.Mock;
const mockedResolveCtx = resolveUserGraphContext as jest.Mock;
const mockedInvalidate = invalidate as jest.Mock;
const mockedInvalidateAppOnly = invalidateAppOnlyTokenCache as jest.Mock;

const companyFindUnique = prisma.company.findUnique as jest.Mock;
const companyUpdate = prisma.company.update as jest.Mock;
const empFindUnique = prisma.employee.findUnique as jest.Mock;
const projectMemberFindFirst = prisma.projectMember.findFirst as jest.Mock;

const mockRes = () => {
    const res: any = { status: jest.fn(), json: jest.fn(), send: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
};

describe('Whole-Branch Code Review Fix Verification', () => {
    beforeEach(() => {
        (require('@/utils/config-cache').getOrSet as jest.Mock).mockImplementation(
            async (_k: string, _t: number, loader: () => Promise<any>) => loader()
        );
    });

    it('Critical #1: maps upstream Graph 401 to 502 (never ERP 401) and disconnected error to 400', async () => {
        jest.spyOn(spService, 'listProjectSharePointItems').mockRejectedValueOnce(
            Object.assign(new Error('InvalidAuthenticationToken'), { status: 401, isGraphError: true })
        );
        const adminUser = {
            id: 'admin-1',
            companyId: 'c1',
            email: 'admin@co.com',
            roles: [{ role: { name: 'Admin', permissions: [] } }],
        };
        const res1 = mockRes();
        await spController.listProjectSharePointItems(
            { user: adminUser, params: { id: 'p1' }, query: {} } as any,
            res1
        );
        expect(res1.status).toHaveBeenCalledWith(502);

        mockedResolveCtx.mockRejectedValueOnce(
            Object.assign(new Error('Graph unauthorized'), { status: 401, isGraphError: true })
        );
        const res2 = mockRes();
        await myMsController.listMyDriveItems({ user: adminUser, query: {} } as any, res2);
        expect(res2.status).toHaveBeenCalledWith(502);

        const actualTokenMod = jest.requireActual('@/services/graph-token.service');
        companyFindUnique.mockResolvedValueOnce({ integrationsConfig: {}, ssoConfig: {} });
        const realErr = await actualTokenMod.getMicrosoftGraphToken('c-unconnected').catch((e: any) => e);
        expect(realErr.status).toBe(400);
    });

    it('Critical #2: blocks unjoined teams, private channels in app_only mode, and traversal IDs', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'app_only',
            accessToken: 'app-tok',
            userPrefix: '/users/emp%40co.com',
            microsoftEmail: 'emp@co.com',
        });

        // Invalid path segment
        await expect(
            getMyTeamChannelMessages({ id: 'u1', companyId: 'c1', email: 'emp@co.com' }, '../other', 'ch1')
        ).rejects.toMatchObject({ status: 400 });

        // Unjoined team blocked
        mockedGet.mockResolvedValueOnce({ value: [{ id: 'team-1' }] });
        await expect(
            getMyTeamChannelMessages({ id: 'u1', companyId: 'c1', email: 'emp@co.com' }, 'team-secret', 'ch1')
        ).rejects.toMatchObject({ status: 403 });

        // Private channel inside joined team blocked
        mockedGet.mockResolvedValueOnce({ value: [{ id: 'team-1' }] });
        mockedGet.mockResolvedValueOnce({ id: 'ch-priv', membershipType: 'private' });
        await expect(
            getMyTeamChannelMessages({ id: 'u1', companyId: 'c1', email: 'emp@co.com' }, 'team-1', 'ch-priv')
        ).rejects.toMatchObject({ status: 403 });

        // Overview strips private/shared channels in app_only mode
        mockedGet.mockResolvedValueOnce({ value: [{ id: 'team-1', displayName: 'Eng' }] });
        mockedGet.mockResolvedValueOnce({
            value: [
                { id: 'c1', displayName: 'General', membershipType: 'standard' },
                { id: 'c2', displayName: 'Exec Only', membershipType: 'private' },
            ],
        });
        const overview = await getMyTeamsOverview({ id: 'u1', companyId: 'c1', email: 'emp@co.com' });
        expect(overview.teams[0].channels).toEqual([
            expect.objectContaining({ id: 'c1', name: 'General' }),
        ]);
    });

    it('Important #1: enforces callerCanModifyProject & project membership on SharePoint endpoints', async () => {
        const nonMemberUser = {
            id: 'u-other',
            companyId: 'c1',
            email: 'other@co.com',
            roles: [
                {
                    role: {
                        name: 'Developer',
                        permissions: [{ module: 'Project', readLevel: 'owned', updateLevel: 'owned' }],
                    },
                },
            ],
        };
        empFindUnique.mockResolvedValue({ id: 'emp-other' });
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p-secret', companyId: 'c1' });
        projectMemberFindFirst.mockResolvedValue(null);

        const resWrite = mockRes();
        await spController.saveProjectSharePointConfig(
            { user: nonMemberUser, params: { id: 'p-secret' }, body: { mode: 'link', folderUrl: 'https://x.sharepoint.com/f' } } as any,
            resWrite
        );
        expect(resWrite.status).toHaveBeenCalledWith(403);

        const resRead = mockRes();
        await spController.listProjectSharePointItems(
            { user: nonMemberUser, params: { id: 'p-secret' }, query: {} } as any,
            resRead
        );
        expect(resRead.status).toHaveBeenCalledWith(403);
    });

    it('Important #2: unified Microsoft email uses getMicrosoftGraphToken without writing emailConfig, and disconnect invalidates caches', async () => {
        companyFindUnique.mockResolvedValueOnce({
            emailConfig: {
                default: {
                    provider: 'microsoft',
                    defaultFrom: 'noreply@applizor.com',
                    useUnifiedMicrosoftIntegration: true,
                },
            },
            ssoConfig: {},
            integrationsConfig: { microsoft: { refreshToken: 'enc:company-ref' } },
        });

        const cfg = await resolveEmailConfig('c1');
        expect(cfg.useUnifiedMicrosoftIntegration).toBe(true);
        expect(cfg.microsoftRefreshToken).toBe('');

        mockedCompanyToken.mockResolvedValueOnce('unified-graph-access');
        (mockedAxios.post as jest.Mock).mockResolvedValueOnce({ status: 202, data: {} });

        await sendEmailDirect('to@example.com', 'Subj', '<p>Hi</p>', cfg);
        expect(mockedCompanyToken).toHaveBeenCalledWith('c1');
        expect(companyUpdate).not.toHaveBeenCalled();

        companyFindUnique.mockResolvedValueOnce({ integrationsConfig: { microsoft: { accessToken: 'a' } } });
        companyUpdate.mockResolvedValueOnce({});
        const resDisc = mockRes();
        await settingsController.disconnectMicrosoftGraph({ user: { companyId: 'c1' } } as any, resDisc);
        expect(mockedInvalidate).toHaveBeenCalledWith('email-config:c1');
        expect(mockedInvalidateAppOnly).toHaveBeenCalledWith('c1');
    });
});
