import axios from 'axios';
import prisma from '@/prisma/client';
import { decryptPII, encryptPII } from '@/utils/crypto.util';
import { signOAuthState } from '@/utils/oauth-state';
import { getMyConnectUrl, handleMyCallback } from '@/controllers/my-microsoft.controller';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        user: { findUnique: jest.fn() },
        company: { findUnique: jest.fn() },
        userMicrosoftConnection: { findUnique: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
    },
}));
jest.mock('@/utils/crypto.util', () => ({
    decryptPII: jest.fn(),
    encryptPII: jest.fn(),
}));
jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const userFindUnique = prisma.user.findUnique as jest.Mock;
const companyFindUnique = prisma.company.findUnique as jest.Mock;
const connUpsert = (prisma as any).userMicrosoftConnection.upsert as jest.Mock;
const mockedDecrypt = decryptPII as jest.Mock;
const mockedEncrypt = encryptPII as jest.Mock;

const mockRes = () => {
    const res: any = { status: jest.fn(), json: jest.fn(), send: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
};

describe('Per-User Microsoft OAuth Controller', () => {
    beforeEach(() => {
        mockedDecrypt.mockImplementation((v: string) => (v?.startsWith('enc:') ? v.slice(4) : v));
        mockedEncrypt.mockImplementation((v: string) => `enc:${v}`);
    });

    it('rejects callback with 403 when Microsoft email does not match ERP user email', async () => {
        const state = signOAuthState({ userId: 'u1', companyId: 'c1', provider: 'microsoft_user' });
        userFindUnique.mockResolvedValue({ id: 'u1', companyId: 'c1', email: 'arun@applizor.com' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:sec', tenantId: 'tid' } },
        });
        (mockedAxios.post as jest.Mock).mockResolvedValue({
            data: { access_token: 'tok', refresh_token: 'ref', expires_in: 3600 },
        });
        (mockedAxios.get as jest.Mock).mockResolvedValue({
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
        (mockedAxios.post as jest.Mock).mockResolvedValue({
            data: { access_token: 'tok-1', refresh_token: 'ref-1', expires_in: 3600, scope: 'User.Read Chat.Read' },
        });
        (mockedAxios.get as jest.Mock).mockResolvedValue({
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

    it('builds user-scoped authUrl from company tenant OAuth config with prompt=select_account by default', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: 'enc:sec', tenantId: 'tid' } },
        });
        const res = mockRes();
        await getMyConnectUrl({ user: { id: 'u1', companyId: 'c1' }, query: {} } as any, res);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                authUrl: expect.stringContaining('/oauth2/v2.0/authorize'),
            })
        );
        const defaultUrl = (res.json as jest.Mock).mock.calls[0][0].authUrl as string;
        expect(defaultUrl).toContain('prompt=select_account');
        expect(defaultUrl).not.toContain('prompt=consent');

        const resReconsent = mockRes();
        await getMyConnectUrl({ user: { id: 'u1', companyId: 'c1' }, query: { reconsent: '1' } } as any, resReconsent);
        const reconsentUrl = (resReconsent.json as jest.Mock).mock.calls[0][0].authUrl as string;
        expect(reconsentUrl).toContain('prompt=consent');
    });
});
