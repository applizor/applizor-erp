import axios from 'axios';
import prisma from '@/prisma/client';
import { getAuthUrl, handleCallback } from '@/controllers/microsoft-auth.controller';
import { resolveEmailConfig, sendEmailDirect } from '@/services/email.service';
import { signOAuthState, verifyOAuthState } from '@/utils/oauth-state';
import { decryptPII, encryptPII } from '@/utils/crypto.util';
import { invalidate } from '@/utils/config-cache';

// Wave 1 (Microsoft 365 email): per-tenant refresh token stored encrypted on
// Company.emailConfig, rotated on refresh, single-flight refresh per company.
// oauth-state is the shared signed-state helper (parallel deliverable) — mocked here.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { company: { findUnique: jest.fn(), update: jest.fn() } },
}));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('@/utils/oauth-state', () => ({ signOAuthState: jest.fn(), verifyOAuthState: jest.fn() }));
jest.mock('@/utils/crypto.util', () => ({ encryptPII: jest.fn(), decryptPII: jest.fn() }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockedAxiosPost = axios.post as jest.Mock;
const companyFindUnique = prisma.company.findUnique as jest.Mock;
const companyUpdate = prisma.company.update as jest.Mock;
const mockedSignState = signOAuthState as jest.Mock;
const mockedVerifyState = verifyOAuthState as jest.Mock;
const mockedEncrypt = encryptPII as jest.Mock;
const mockedDecrypt = decryptPII as jest.Mock;

const encrypt = (value: string) => `enc:${Buffer.from(value).toString('hex')}`;
const decrypt = (value: any) =>
    typeof value === 'string' && value.startsWith('enc:')
        ? Buffer.from(value.slice(4), 'hex').toString('utf8')
        : value;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const ENV_KEYS = ['MICROSOFT_REFRESH_TOKEN', 'MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MICROSOFT_TENANT_ID', 'BACKEND_URL', 'MICROSOFT_REDIRECT_URI'] as const;
const envBackup: Record<string, string | undefined> = {};

beforeEach(() => {
    // resolveEmailConfig 60s TTL memo use karta hai: har test fresh config dekhe.
    invalidate('email-config:');
    for (const key of ENV_KEYS) {
        envBackup[key] = process.env[key];
        delete process.env[key];
    }
    // resetMocks: true wipes the factory implementations, so re-register them here.
    mockedEncrypt.mockImplementation((value: any) => (value ? encrypt(String(value)) : value));
    mockedDecrypt.mockImplementation(decrypt);
    companyUpdate.mockResolvedValue({});
});

afterEach(() => {
    for (const key of ENV_KEYS) {
        if (envBackup[key] === undefined) delete process.env[key];
        else process.env[key] = envBackup[key];
    }
});

describe('GET /api/automation/microsoft/auth-url', () => {
    it('without an authenticated company returns 401 and never signs a state', async () => {
        const res = mockRes();
        await getAuthUrl({ user: undefined } as any, res);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(mockedSignState).not.toHaveBeenCalled();
    });

    it('signs the state with companyId + provider and builds the tenant-specific authorize URL', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'company-client-id', tenantId: 'company-tenant' } },
        });
        mockedSignState.mockReturnValue('signed-state');
        const res = mockRes();

        await getAuthUrl({ user: { companyId: 'company-1' } } as any, res);

        expect(mockedSignState).toHaveBeenCalledWith({ companyId: 'company-1', provider: 'microsoft_email' });
        const { authUrl } = res.json.mock.calls[0][0];
        expect(authUrl).toContain('https://login.microsoftonline.com/company-tenant/oauth2/v2.0/authorize');
        expect(authUrl).toContain('client_id=company-client-id');
        expect(authUrl).toContain('state=signed-state');
        expect(authUrl).toContain(encodeURIComponent('Mail.Send'));
        expect(authUrl).toContain('offline_access');
        expect(authUrl).toContain('prompt=consent');
    });

    it('prefers Company.emailConfig.default credentials over ssoConfig and strips trailing slash from BACKEND_URL', async () => {
        process.env.BACKEND_URL = 'https://api.iam.applizor.com/';
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'sso-cid', tenantId: 'sso-tenant' } },
            emailConfig: { default: { microsoftClientId: 'email-cid', microsoftTenantId: 'email-tenant' } },
        });
        mockedSignState.mockReturnValue('signed-state');
        const res = mockRes();

        await getAuthUrl({ user: { companyId: 'company-1' } } as any, res);

        const { authUrl, redirectUri } = res.json.mock.calls[0][0];
        expect(redirectUri).toBe('https://api.iam.applizor.com/api/automation/microsoft/callback');
        expect(redirectUri).not.toContain('//api/');
        expect(authUrl).toContain('https://login.microsoftonline.com/email-tenant/oauth2/v2.0/authorize');
        expect(authUrl).toContain('client_id=email-cid');
    });

    it('missing clientId returns 400 with actionable setup message', async () => {
        companyFindUnique.mockResolvedValue({ ssoConfig: null, emailConfig: null });
        const res = mockRes();

        await getAuthUrl({ user: { companyId: 'company-1' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json.mock.calls[0][0].error).toContain('Save All');
    });
});

describe('GET /api/automation/microsoft/callback', () => {
    it('exchanges the code and stores the refresh token encrypted (JSON merge, no token in HTML)', async () => {
        const REFRESH_TOKEN = 'M.C5-refresh-TOKEN-SHOULD-NOT-LEAK';
        const ACCESS_TOKEN = 'access-TOKEN-SHOULD-NOT-LEAK';
        const CLIENT_SECRET = 'client-secret-SHOULD-NOT-LEAK';

        mockedVerifyState.mockReturnValue({ companyId: 'company-1', provider: 'microsoft_email' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: encrypt(CLIENT_SECRET), tenantId: 'tenant-1' } },
            emailConfig: {
                default: { provider: 'microsoft', defaultFrom: 'erp@example.com' },
                departments: { hr: { provider: 'smtp' } },
            },
        });
        mockedAxiosPost.mockResolvedValue({ data: { refresh_token: REFRESH_TOKEN, access_token: ACCESS_TOKEN } });
        const res = mockRes();

        await handleCallback({ query: { code: 'code-1', state: 'signed-state' } } as any, res);

        expect(mockedVerifyState).toHaveBeenCalledWith('signed-state');
        const tokenCall = mockedAxiosPost.mock.calls[0];
        expect(String(tokenCall[0])).toContain('login.microsoftonline.com/tenant-1/oauth2/v2.0/token');
        expect((tokenCall[1] as URLSearchParams).get('client_secret')).toBe(CLIENT_SECRET);
        expect((tokenCall[1] as URLSearchParams).get('code')).toBe('code-1');

        const updateArg = companyUpdate.mock.calls[0][0];
        expect(updateArg.where).toEqual({ id: 'company-1' });
        // Existing config preserved, only the refresh token replaced.
        expect(updateArg.data.emailConfig.departments).toEqual({ hr: { provider: 'smtp' } });
        expect(updateArg.data.emailConfig.default.provider).toBe('microsoft');
        expect(updateArg.data.emailConfig.default.defaultFrom).toBe('erp@example.com');
        expect(updateArg.data.emailConfig.default.microsoftRefreshToken).toBe(encrypt(REFRESH_TOKEN));
        expect(updateArg.data.emailConfig.default.microsoftRefreshToken).not.toContain(REFRESH_TOKEN);

        const html = res.send.mock.calls[0][0] as string;
        expect(html).toContain('Microsoft 365 connected. You can close this window.');
        expect(html).not.toContain(REFRESH_TOKEN);
        expect(html).not.toContain(ACCESS_TOKEN);
        expect(html).not.toContain(CLIENT_SECRET);
    });

    it('invalid state: generic HTML error, no token exchange, state never echoed', async () => {
        mockedVerifyState.mockImplementation(() => {
            throw new Error('bad signature');
        });
        const res = mockRes();

        await handleCallback({ query: { code: 'code-1', state: 'forged-state' } } as any, res);

        expect(mockedAxiosPost).not.toHaveBeenCalled();
        expect(companyFindUnique).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        const html = res.send.mock.calls[0][0] as string;
        expect(html).toContain('could not be connected');
        expect(html).not.toContain('forged-state');
    });

    it('state signed for another provider is rejected', async () => {
        mockedVerifyState.mockReturnValue({ companyId: 'company-1', provider: 'slack' });
        const res = mockRes();

        await handleCallback({ query: { code: 'code-1', state: 'slack-state' } } as any, res);

        expect(mockedAxiosPost).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('refresh token save ke baad email-config cache invalidate hoti hai (next resolve DB se)', async () => {
        const companyId = 'company-cache-invalidate';
        mockedVerifyState.mockReturnValue({ companyId, provider: 'microsoft_email' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid' } },
            emailConfig: { default: { provider: 'microsoft', defaultFrom: 'erp@example.com' } },
        });
        mockedAxiosPost.mockResolvedValue({ data: { refresh_token: 'rt-1', access_token: 'at-1' } });
        companyUpdate.mockResolvedValue({});

        // Cache prime: do resolve, ek hi DB read.
        await resolveEmailConfig(companyId);
        await resolveEmailConfig(companyId);
        expect(companyFindUnique).toHaveBeenCalledTimes(1);

        const res = mockRes();
        await handleCallback({ query: { code: 'code-1', state: 'signed-state' } } as any, res);

        // Callback ne company read ki (#2) aur token write ke baad invalidate kiya.
        expect(companyFindUnique).toHaveBeenCalledTimes(2);

        // Invalidate ke baad agla resolve cache miss → fresh DB read (#3).
        await resolveEmailConfig(companyId);
        expect(companyFindUnique).toHaveBeenCalledTimes(3);
    });

    it('surfaces clear 503 error when ENCRYPTION_KEY is missing in production', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        mockedVerifyState.mockReturnValue({ companyId: 'company-1', provider: 'microsoft_email' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: null,
            emailConfig: { default: { microsoftClientId: 'email-cid', microsoftTenantId: 'email-tenant' } },
        });
        mockedAxiosPost.mockResolvedValue({ data: { refresh_token: 'rt-1', access_token: 'at-1' } });
        mockedEncrypt.mockImplementation(() => {
            throw new Error('ENCRYPTION_KEY is required to encrypt PII in production');
        });
        const res = mockRes();

        await handleCallback({ query: { code: 'code-1', state: 'signed-state' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(503);
        const html = res.send.mock.calls[0][0] as string;
        expect(html).toContain('ENCRYPTION_KEY');
        expect(companyUpdate).not.toHaveBeenCalled();
        errSpy.mockRestore();
    });
});

describe('email.service Microsoft config resolution', () => {
    it('prefers the stored (decrypted) refresh token over the env fallback', async () => {
        process.env.MICROSOFT_REFRESH_TOKEN = 'env-token';
        companyFindUnique.mockResolvedValue({
            emailConfig: {
                default: { provider: 'microsoft', defaultFrom: 'erp@example.com', microsoftRefreshToken: encrypt('stored-token') },
            },
            ssoConfig: {
                microsoft: { clientId: 'sso-client', clientSecret: encrypt('sso-secret'), tenantId: 'sso-tenant' },
            },
        });

        const config = await resolveEmailConfig('company-1');

        expect(config.microsoftRefreshToken).toBe('stored-token');
        expect(config.microsoftClientId).toBe('sso-client');
        expect(config.microsoftClientSecret).toBe('sso-secret');
        expect(config.microsoftTenantId).toBe('sso-tenant');
        expect(config.companyId).toBe('company-1');
    });

    it('falls back to MICROSOFT_REFRESH_TOKEN for old tenants without a stored token', async () => {
        process.env.MICROSOFT_REFRESH_TOKEN = 'env-token';
        companyFindUnique.mockResolvedValue({
            emailConfig: { default: { provider: 'microsoft' } },
            ssoConfig: null,
        });

        const config = await resolveEmailConfig('company-1');

        expect(config.microsoftRefreshToken).toBe('env-token');
    });
});

describe('email.service Microsoft token refresh', () => {
    const microsoftConfig = (overrides: Record<string, any> = {}) => ({
        provider: 'microsoft',
        microsoftClientId: 'cid',
        microsoftClientSecret: 'secret',
        microsoftRefreshToken: 'old-refresh',
        microsoftTenantId: 'common',
        defaultFrom: 'from@example.com',
        ...overrides,
    });

    it('persists a rotated refresh token encrypted, preserving the rest of emailConfig', async () => {
        companyFindUnique.mockResolvedValue({
            emailConfig: { default: { provider: 'microsoft', defaultFrom: 'old@example.com' } },
        });
        mockedAxiosPost.mockImplementation(async (url: string) => {
            if (String(url).includes('login.microsoftonline.com')) {
                return { data: { access_token: 'access-1', refresh_token: 'rotated-refresh' } };
            }
            return { data: {} };
        });

        await sendEmailDirect('to@example.com', 'Subject', '<p>Hi</p>', microsoftConfig({ companyId: 'company-rotate' }));

        expect(companyUpdate).toHaveBeenCalledWith({
            where: { id: 'company-rotate' },
            data: {
                emailConfig: {
                    default: {
                        provider: 'microsoft',
                        defaultFrom: 'old@example.com',
                        microsoftRefreshToken: encrypt('rotated-refresh'),
                    },
                },
            },
        });
        const saved = (companyUpdate.mock.calls[0][0] as any).data.emailConfig.default.microsoftRefreshToken as string;
        expect(saved).not.toContain('rotated-refresh');
    });

    it('refresh failure surfaces a clear error instead of failing silently', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        mockedAxiosPost.mockRejectedValue({
            message: 'Request failed',
            response: { data: { error: 'invalid_grant', error_description: 'detail-SHOULD-NOT-LEAK' } },
        });

        await expect(
            sendEmailDirect('to@example.com', 'Subject', '<p>Hi</p>', microsoftConfig({ companyId: 'company-fail' }))
        ).rejects.toThrow(/Microsoft token refresh failed: invalid_grant/);

        // Only the token endpoint was called; no sendMail attempt without a token.
        expect(mockedAxiosPost).toHaveBeenCalledTimes(1);
        errSpy.mockRestore();
    });

    it('single-flight: concurrent sends for one company share one refresh call', async () => {
        companyFindUnique.mockResolvedValue({ emailConfig: { default: {} } });
        let releaseToken: (value: any) => void = () => undefined;
        const tokenResponse = new Promise((resolve) => {
            releaseToken = resolve;
        });
        mockedAxiosPost.mockImplementation((url: string) => {
            if (String(url).includes('login.microsoftonline.com')) return tokenResponse as any;
            return Promise.resolve({ data: {} }) as any;
        });

        const config = microsoftConfig({ companyId: 'company-single-flight' });
        const first = sendEmailDirect('a@example.com', 'One', '<p>1</p>', config);
        const second = sendEmailDirect('b@example.com', 'Two', '<p>2</p>', config);
        releaseToken({ data: { access_token: 'shared-access-token' } });
        await Promise.all([first, second]);

        const tokenCalls = mockedAxiosPost.mock.calls.filter((call) =>
            String(call[0]).includes('login.microsoftonline.com')
        );
        expect(tokenCalls).toHaveLength(1);
    });

    it('uses delegated Mail.Send offline_access User.Read scopes on token refresh', async () => {
        mockedAxiosPost.mockImplementation(async (url: string) => {
            if (String(url).includes('login.microsoftonline.com')) {
                return { data: { access_token: 'access-1' } };
            }
            return { data: {} };
        });

        await sendEmailDirect('to@example.com', 'Subject', '<p>Hi</p>', microsoftConfig({ companyId: 'company-scope' }));

        const params = mockedAxiosPost.mock.calls[0][1] as URLSearchParams;
        expect(params.get('scope')).toBe('https://graph.microsoft.com/Mail.Send offline_access User.Read');
    });
});
