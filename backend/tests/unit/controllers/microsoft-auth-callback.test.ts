import axios from 'axios';
import prisma from '@/prisma/client';
import { handleCallback } from '@/controllers/microsoft-auth.controller';
import { verifyOAuthState } from '@/utils/oauth-state';
import { encryptPII } from '@/utils/crypto.util';

// B1a-2: Microsoft OAuth callback response me client secret / refresh token / raw gateway JSON
// kabhi print na ho; error text HTML-escaped ho.
// Wave 1: callback ab signed state verify karke Company.emailConfig me token save karta hai.
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { company: { findUnique: jest.fn(), update: jest.fn() } },
}));
jest.mock('@/utils/oauth-state', () => ({ signOAuthState: jest.fn(), verifyOAuthState: jest.fn() }));
jest.mock('@/utils/crypto.util', () => ({ encryptPII: jest.fn(), decryptPII: jest.fn() }));

const CLIENT_SECRET = 'client-secret-SHOULD-NOT-LEAK';
const REFRESH_TOKEN = 'M.C5_BAY.0.U.-refresh-token-SHOULD-NOT-LEAK';
const ACCESS_TOKEN = 'access-token-SHOULD-NOT-LEAK';

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    return res;
};
const mockReq = (query: any) => ({ query } as any);

describe('B1a-2 Microsoft OAuth callback response hardening', () => {
    const envBackup = {
        MICROSOFT_CLIENT_ID: process.env.MICROSOFT_CLIENT_ID,
        MICROSOFT_CLIENT_SECRET: process.env.MICROSOFT_CLIENT_SECRET,
    };

    beforeEach(() => {
        process.env.MICROSOFT_CLIENT_ID = 'client-id';
        process.env.MICROSOFT_CLIENT_SECRET = CLIENT_SECRET;
        (encryptPII as jest.Mock).mockImplementation((value: any) =>
            value ? `enc:${Buffer.from(String(value)).toString('hex')}` : value
        );
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ ssoConfig: null, emailConfig: null });
        (prisma.company.update as jest.Mock).mockResolvedValue({});
        (verifyOAuthState as jest.Mock).mockReturnValue({ companyId: 'company-1', provider: 'microsoft_email' });
        (axios.post as jest.Mock).mockResolvedValue({
            data: { refresh_token: REFRESH_TOKEN, access_token: ACCESS_TOKEN },
        });
    });

    afterEach(() => {
        if (envBackup.MICROSOFT_CLIENT_ID === undefined) delete process.env.MICROSOFT_CLIENT_ID;
        else process.env.MICROSOFT_CLIENT_ID = envBackup.MICROSOFT_CLIENT_ID;
        if (envBackup.MICROSOFT_CLIENT_SECRET === undefined) delete process.env.MICROSOFT_CLIENT_SECRET;
        else process.env.MICROSOFT_CLIENT_SECRET = envBackup.MICROSOFT_CLIENT_SECRET;
    });

    it('success HTML me refresh/access token ya client secret kabhi print nahi hota', async () => {
        const res = mockRes();
        await handleCallback(mockReq({ code: 'code-1', state: 'signed-state' }), res);

        const html = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(html).not.toContain(REFRESH_TOKEN);
        expect(html).not.toContain(ACCESS_TOKEN);
        expect(html).not.toContain(CLIENT_SECRET);
        expect(html).not.toContain('MICROSOFT_REFRESH_TOKEN=');
        expect(html).toContain('Microsoft 365 connected. You can close this window.');
    });

    it('error query param HTML-escaped (<script> inject nahi hota)', async () => {
        const res = mockRes();
        await handleCallback(
            mockReq({ error: '<script>alert(1)</script>', error_description: '<img src=x onerror=alert(1)>' }),
            res
        );

        const html = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(html).not.toContain('<script>');
        expect(html).not.toContain('<img');
        expect(html).toContain('&lt;script&gt;');
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('token endpoint failure: raw gateway JSON dump nahi, error text escaped', async () => {
        (axios.post as jest.Mock).mockRejectedValue({
            message: 'Request failed',
            response: {
                data: {
                    error: 'invalid_grant',
                    error_description: '<script>evil()</script>',
                    trace: 'internal-trace-id',
                },
            },
        });

        const res = mockRes();
        await handleCallback(mockReq({ code: 'code-1', state: 'signed-state' }), res);

        const html = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(html).not.toContain('<script>');
        expect(html).not.toContain('internal-trace-id');
        expect(html).toContain('&lt;script&gt;');
        expect(res.status).toHaveBeenCalledWith(500);
    });
});
