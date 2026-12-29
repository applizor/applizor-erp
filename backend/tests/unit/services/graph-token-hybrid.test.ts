import axios from 'axios';
import prisma from '@/prisma/client';
import { decryptPII, encryptPII } from '@/utils/crypto.util';
import {
    getAppOnlyMicrosoftGraphToken,
    getUserMicrosoftGraphToken,
    invalidateAppOnlyTokenCache,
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
    decryptPII: jest.fn(),
    encryptPII: jest.fn(),
}));
jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const companyFindUnique = prisma.company.findUnique as jest.Mock;
const userConnFindUnique = (prisma as any).userMicrosoftConnection.findUnique as jest.Mock;
const userConnUpdate = (prisma as any).userMicrosoftConnection.update as jest.Mock;
const mockedDecrypt = decryptPII as jest.Mock;
const mockedEncrypt = encryptPII as jest.Mock;

describe('Hybrid Graph Token Resolver', () => {
    beforeEach(() => {
        invalidateAppOnlyTokenCache('c1');
        mockedDecrypt.mockImplementation((v: string) => (v?.startsWith('enc:') ? v.slice(4) : v));
        mockedEncrypt.mockImplementation((v: string) => `enc:${v}`);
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
