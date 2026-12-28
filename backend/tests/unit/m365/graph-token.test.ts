import axios from 'axios';
import prisma from '@/prisma/client';
import { getMicrosoftGraphToken } from '@/services/graph-token.service';
import {
    disconnectMicrosoftGraph,
    getIntegrations,
    getMicrosoftGraphConnectUrl,
    handleMicrosoftGraphCallback,
} from '@/controllers/settings.controller';
import settingsRoutes from '@/routes/settings.routes';
import { signOAuthState, verifyOAuthState } from '@/utils/oauth-state';
import { decryptPII, encryptPII } from '@/utils/crypto.util';

// Wave 2 (Microsoft 365): shared Graph token service + per-tenant connect flow.
// Tokens Company.integrationsConfig.microsoft me encryptPII se encrypted rehte hain.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { company: { findUnique: jest.fn(), update: jest.fn() } },
}));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('@/utils/oauth-state', () => ({ signOAuthState: jest.fn(), verifyOAuthState: jest.fn() }));
jest.mock('@/utils/crypto.util', () => ({ encryptPII: jest.fn(), decryptPII: jest.fn() }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/email.service', () => ({ sendEmailDirect: jest.fn(), resolveEmailConfig: jest.fn() }));
jest.mock('@/middleware/enforcePlanLimit', () => ({
    getPlanFeatures: jest.fn(),
    requireFeature: jest.fn(() => (_req: any, _res: any, next: any) => next()),
}));
jest.mock('@/middleware/auth', () => ({
    authenticate: Object.assign((_req: any, _res: any, next: any) => next(), { __isAuth: true }),
    checkPermission: jest.fn((module: string, action: string) => {
        const middleware: any = (_req: any, _res: any, next: any) => next();
        middleware.permission = `${module}:${action}`;
        return middleware;
    }),
}));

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

const ENV_KEYS = ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MICROSOFT_TENANT_ID', 'BACKEND_URL'] as const;
const envBackup: Record<string, string | undefined> = {};

beforeEach(() => {
    for (const key of ENV_KEYS) {
        envBackup[key] = process.env[key];
        delete process.env[key];
    }
    // resetMocks: true wipes factory implementations; re-register them here.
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

describe('getMicrosoftGraphToken', () => {
    it('not connected: clear error, koi token endpoint call nahi', async () => {
        companyFindUnique.mockResolvedValue({ integrationsConfig: { slack: { accessToken: 'x' } }, ssoConfig: null });

        await expect(getMicrosoftGraphToken('company-1')).rejects.toThrow(
            'Microsoft 365 is not connected for this company'
        );
        expect(mockedAxiosPost).not.toHaveBeenCalled();
        expect(companyUpdate).not.toHaveBeenCalled();
    });

    it('valid access token decrypt hokar return hota hai (60s se zyada expiry), refresh nahi', async () => {
        companyFindUnique.mockResolvedValue({
            integrationsConfig: {
                microsoft: {
                    accessToken: encrypt('access-valid'),
                    refreshToken: encrypt('refresh-1'),
                    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
                    scopes: ['https://graph.microsoft.com/User.Read'],
                },
            },
            ssoConfig: null,
        });

        await expect(getMicrosoftGraphToken('company-1')).resolves.toBe('access-valid');
        expect(mockedAxiosPost).not.toHaveBeenCalled();
        expect(companyUpdate).not.toHaveBeenCalled();
    });

    it('60s margin ke andar expiring token refresh hota hai; rotated refresh token encrypted persist', async () => {
        const storedConfig = {
            microsoft: {
                accessToken: encrypt('old-access'),
                refreshToken: encrypt('old-refresh'),
                expiresAt: new Date(Date.now() + 30 * 1000).toISOString(),
                scopes: ['https://graph.microsoft.com/User.Read'],
                connectedAt: '2026-12-15T00:00:00.000Z',
            },
            slack: { accessToken: 'slack-keep' },
        };
        companyFindUnique.mockResolvedValue({
            integrationsConfig: storedConfig,
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: encrypt('client-secret'), tenantId: 'tenant-1' } },
        });
        mockedAxiosPost.mockResolvedValue({
            data: {
                access_token: 'new-access',
                refresh_token: 'rotated-refresh',
                expires_in: 3600,
                scope: 'https://graph.microsoft.com/User.Read',
            },
        });

        await expect(getMicrosoftGraphToken('company-1')).resolves.toBe('new-access');

        const [url, params] = mockedAxiosPost.mock.calls[0];
        expect(String(url)).toBe('https://login.microsoftonline.com/tenant-1/oauth2/v2.0/token');
        expect((params as URLSearchParams).get('client_id')).toBe('cid');
        expect((params as URLSearchParams).get('client_secret')).toBe('client-secret');
        expect((params as URLSearchParams).get('refresh_token')).toBe('old-refresh');
        expect((params as URLSearchParams).get('grant_type')).toBe('refresh_token');

        const updateArg = companyUpdate.mock.calls[0][0];
        expect(updateArg.where).toEqual({ id: 'company-1' });
        // JSON merge: slack entry untouched, microsoft entry rotated + encrypted.
        expect(updateArg.data.integrationsConfig.slack).toEqual({ accessToken: 'slack-keep' });
        expect(updateArg.data.integrationsConfig.microsoft.accessToken).toBe(encrypt('new-access'));
        expect(updateArg.data.integrationsConfig.microsoft.refreshToken).toBe(encrypt('rotated-refresh'));
        expect(updateArg.data.integrationsConfig.microsoft.accessToken).not.toContain('new-access');
        expect(updateArg.data.integrationsConfig.microsoft.connectedAt).toBe('2026-12-15T00:00:00.000Z');
        expect(Date.parse(updateArg.data.integrationsConfig.microsoft.expiresAt)).toBeGreaterThan(Date.now());
    });

    it('client credentials SSO config me na hon to env fallback use hota hai', async () => {
        process.env.MICROSOFT_CLIENT_ID = 'env-client';
        process.env.MICROSOFT_CLIENT_SECRET = 'env-secret';
        process.env.MICROSOFT_TENANT_ID = 'env-tenant';
        companyFindUnique.mockResolvedValue({
            integrationsConfig: {
                microsoft: {
                    accessToken: encrypt('old-access'),
                    refreshToken: encrypt('old-refresh'),
                    expiresAt: new Date(Date.now() - 1000).toISOString(),
                    scopes: [],
                },
            },
            ssoConfig: null,
        });
        mockedAxiosPost.mockResolvedValue({ data: { access_token: 'env-access', expires_in: 3600 } });

        await expect(getMicrosoftGraphToken('company-1')).resolves.toBe('env-access');

        const [url, params] = mockedAxiosPost.mock.calls[0];
        expect(String(url)).toBe('https://login.microsoftonline.com/env-tenant/oauth2/v2.0/token');
        expect((params as URLSearchParams).get('client_id')).toBe('env-client');
        expect((params as URLSearchParams).get('client_secret')).toBe('env-secret');
        // No rotation in response: purana refresh token hi rehta hai.
        expect(companyUpdate.mock.calls[0][0].data.integrationsConfig.microsoft.refreshToken).toBe(
            encrypt('old-refresh')
        );
    });

    it('refresh failure par clear error (gateway code), koi token leak nahi', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        companyFindUnique.mockResolvedValue({
            integrationsConfig: {
                microsoft: {
                    accessToken: encrypt('old-access'),
                    refreshToken: encrypt('old-refresh'),
                    expiresAt: new Date(Date.now() - 1000).toISOString(),
                    scopes: [],
                },
            },
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: encrypt('secret') } },
        });
        mockedAxiosPost.mockRejectedValue({
            response: { data: { error: 'invalid_grant', error_description: 'detail-SHOULD-NOT-LEAK' } },
        });

        await expect(getMicrosoftGraphToken('company-1')).rejects.toThrow(
            /Microsoft 365 token refresh failed: invalid_grant/
        );
        expect(companyUpdate).not.toHaveBeenCalled();
        errSpy.mockRestore();
    });

    it('single-flight: ek company ke concurrent calls ek hi refresh call share karte hain', async () => {
        companyFindUnique.mockResolvedValue({
            integrationsConfig: {
                microsoft: {
                    accessToken: encrypt('old-access'),
                    refreshToken: encrypt('old-refresh'),
                    expiresAt: new Date(Date.now() - 1000).toISOString(),
                    scopes: [],
                },
            },
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: encrypt('secret') } },
        });
        let releaseToken: (value: any) => void = () => undefined;
        const tokenResponse = new Promise((resolve) => {
            releaseToken = resolve;
        });
        mockedAxiosPost.mockReturnValue(tokenResponse as any);

        const first = getMicrosoftGraphToken('company-single-flight');
        const second = getMicrosoftGraphToken('company-single-flight');
        releaseToken({ data: { access_token: 'shared-access', expires_in: 3600 } });
        await expect(Promise.all([first, second])).resolves.toEqual(['shared-access', 'shared-access']);

        expect(mockedAxiosPost).toHaveBeenCalledTimes(1);
    });
});

describe('GET /api/settings/integrations', () => {
    it('connected status + scopes deta hai, koi token nahi', async () => {
        companyFindUnique.mockResolvedValue({
            integrationsConfig: {
                microsoft: {
                    accessToken: encrypt('access-secret'),
                    refreshToken: encrypt('refresh-secret'),
                    expiresAt: '2026-12-15T01:00:00.000Z',
                    scopes: ['User.Read', 'ChannelMessage.Send'],
                    connectedAt: '2026-12-15T00:00:00.000Z',
                },
            },
        });
        const res = mockRes();

        await getIntegrations({ user: { companyId: 'company-1' } } as any, res);

        const body = res.json.mock.calls[0][0];
        expect(body.microsoft.connected).toBe(true);
        expect(body.microsoft.scopes).toHaveLength(2);
        expect(body.microsoft.connectedAt).toBe('2026-12-15T00:00:00.000Z');
        expect(body.microsoft.accessToken).toBeUndefined();
        expect(body.microsoft.refreshToken).toBeUndefined();
        expect(JSON.stringify(body)).not.toContain(encrypt('access-secret'));
        expect(JSON.stringify(body)).not.toContain(encrypt('refresh-secret'));
    });

    it('not connected par connected false + empty scopes', async () => {
        companyFindUnique.mockResolvedValue({ integrationsConfig: null });
        const res = mockRes();

        await getIntegrations({ user: { companyId: 'company-1' } } as any, res);

        expect(res.json).toHaveBeenCalledWith({
            microsoft: { connected: false, scopes: [] },
            slack: { connected: false },
        });
    });
});

describe('GET /api/settings/integrations/microsoft/connect', () => {
    it('signed state (provider microsoft_graph) + Graph scopes ke saath authUrl deta hai', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'company-client-id', tenantId: 'company-tenant' } },
        });
        mockedSignState.mockReturnValue('signed-state');
        const res = mockRes();

        await getMicrosoftGraphConnectUrl({ user: { companyId: 'company-1' } } as any, res);

        expect(mockedSignState).toHaveBeenCalledWith({ companyId: 'company-1', provider: 'microsoft_graph' });
        const { authUrl } = res.json.mock.calls[0][0];
        const url = new URL(authUrl);
        expect(url.origin + url.pathname).toBe(
            'https://login.microsoftonline.com/company-tenant/oauth2/v2.0/authorize'
        );
        expect(url.searchParams.get('client_id')).toBe('company-client-id');
        expect(url.searchParams.get('state')).toBe('signed-state');
        expect(url.searchParams.get('response_type')).toBe('code');
        expect(url.searchParams.get('redirect_uri')).toBe(
            'http://localhost:5000/api/settings/integrations/microsoft/callback'
        );
        const scopes = (url.searchParams.get('scope') || '').split(' ');
        expect(scopes).toContain('offline_access');
        expect(scopes).toContain('https://graph.microsoft.com/ChannelMessage.Send');
        expect(scopes).toContain('https://graph.microsoft.com/ChannelMessage.Read.All');
        expect(scopes).toContain('https://graph.microsoft.com/Calendars.ReadWrite');
        expect(scopes).toContain('https://graph.microsoft.com/Files.ReadWrite.All');
        expect(scopes).toContain('https://graph.microsoft.com/User.Read.All');
        expect(scopes).toContain('https://graph.microsoft.com/Mail.Send');
    });

    it('clientId configured na ho to 400', async () => {
        companyFindUnique.mockResolvedValue({ ssoConfig: null });
        const res = mockRes();

        await getMicrosoftGraphConnectUrl({ user: { companyId: 'company-1' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockedSignState).not.toHaveBeenCalled();
    });

    it('BACKEND_URL me trailing slash ho to double-slash redirect_uri nahi banta', async () => {
        const prev = process.env.BACKEND_URL;
        process.env.BACKEND_URL = 'https://api.iam.applizor.com/';
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'company-client-id', tenantId: 'company-tenant' } },
        });
        mockedSignState.mockReturnValue('signed-state');
        const res = mockRes();

        await getMicrosoftGraphConnectUrl({ user: { companyId: 'company-1' } } as any, res);

        const url = new URL(res.json.mock.calls[0][0].authUrl);
        expect(url.searchParams.get('redirect_uri')).toBe(
            'https://api.iam.applizor.com/api/settings/integrations/microsoft/callback'
        );
        if (prev === undefined) delete process.env.BACKEND_URL;
        else process.env.BACKEND_URL = prev;
    });
});

describe('GET /api/settings/integrations/microsoft/callback (public)', () => {
    it('code exchange karke tokens encrypted store karta hai; HTML me koi token nahi', async () => {
        const ACCESS_TOKEN = 'access-TOKEN-SHOULD-NOT-LEAK';
        const REFRESH_TOKEN = 'refresh-TOKEN-SHOULD-NOT-LEAK';
        const CLIENT_SECRET = 'client-secret-SHOULD-NOT-LEAK';

        mockedVerifyState.mockReturnValue({ companyId: 'company-1', provider: 'microsoft_graph' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'cid', clientSecret: encrypt(CLIENT_SECRET), tenantId: 'tenant-1' } },
            integrationsConfig: { slack: { accessToken: 'slack-keep' } },
        });
        mockedAxiosPost.mockResolvedValue({
            data: {
                access_token: ACCESS_TOKEN,
                refresh_token: REFRESH_TOKEN,
                expires_in: 3600,
                scope: 'https://graph.microsoft.com/User.Read https://graph.microsoft.com/ChannelMessage.Send',
            },
        });
        const res = mockRes();

        await handleMicrosoftGraphCallback({ query: { code: 'code-1', state: 'signed-state' } } as any, res);

        expect(mockedVerifyState).toHaveBeenCalledWith('signed-state');
        const tokenCall = mockedAxiosPost.mock.calls[0];
        expect(String(tokenCall[0])).toContain('login.microsoftonline.com/tenant-1/oauth2/v2.0/token');
        expect((tokenCall[1] as URLSearchParams).get('client_secret')).toBe(CLIENT_SECRET);
        expect((tokenCall[1] as URLSearchParams).get('code')).toBe('code-1');

        const updateArg = companyUpdate.mock.calls[0][0];
        expect(updateArg.where).toEqual({ id: 'company-1' });
        expect(updateArg.data.integrationsConfig.slack).toEqual({ accessToken: 'slack-keep' });
        const microsoft = updateArg.data.integrationsConfig.microsoft;
        expect(microsoft.accessToken).toBe(encrypt(ACCESS_TOKEN));
        expect(microsoft.refreshToken).toBe(encrypt(REFRESH_TOKEN));
        expect(microsoft.accessToken).not.toContain(ACCESS_TOKEN);
        expect(Date.parse(microsoft.expiresAt)).toBeGreaterThan(Date.now());
        expect(microsoft.scopes).toContain('ChannelMessage.Send');
        expect(microsoft.connectedAt).toBeTruthy();

        const html = res.send.mock.calls[0][0] as string;
        expect(html).toContain('Microsoft 365 connected');
        expect(html).not.toContain(ACCESS_TOKEN);
        expect(html).not.toContain(REFRESH_TOKEN);
        expect(html).not.toContain(CLIENT_SECRET);
    });

    it('invalid state: generic HTML error, koi token exchange nahi', async () => {
        mockedVerifyState.mockReturnValue(null);
        const res = mockRes();

        await handleMicrosoftGraphCallback({ query: { code: 'code-1', state: 'forged' } } as any, res);

        expect(mockedAxiosPost).not.toHaveBeenCalled();
        expect(companyFindUnique).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        const html = res.send.mock.calls[0][0] as string;
        expect(html).toContain('could not be connected');
        expect(html).not.toContain('forged');
    });

    it('dusre provider ka state reject hota hai', async () => {
        mockedVerifyState.mockReturnValue({ companyId: 'company-1', provider: 'microsoft_email' });
        const res = mockRes();

        await handleMicrosoftGraphCallback({ query: { code: 'code-1', state: 'state' } } as any, res);

        expect(mockedAxiosPost).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
    });
});

describe('DELETE /api/settings/integrations/microsoft', () => {
    it('microsoft entry clear karta hai, baaki JSON keys preserve', async () => {
        companyFindUnique.mockResolvedValue({
            integrationsConfig: {
                microsoft: { accessToken: encrypt('a'), refreshToken: encrypt('r'), scopes: [] },
                slack: { accessToken: 'slack-keep' },
            },
        });
        const res = mockRes();

        await disconnectMicrosoftGraph({ user: { companyId: 'company-1' } } as any, res);

        const updateArg = companyUpdate.mock.calls[0][0];
        expect(updateArg.where).toEqual({ id: 'company-1' });
        expect(updateArg.data.integrationsConfig).toEqual({ slack: { accessToken: 'slack-keep' } });
        expect('microsoft' in updateArg.data.integrationsConfig).toBe(false);
        expect(res.json).toHaveBeenCalledWith({ success: true });
    });
});

describe('settings integration routes', () => {
    const routeLayer = (path: string, method: 'get' | 'delete') =>
        (settingsRoutes as any).stack.find(
            (layer: any) => layer.route?.path === path && layer.route.methods[method]
        );

    const permissionsOf = (path: string, method: 'get' | 'delete') =>
        routeLayer(path, method)
            .route.stack.map((entry: any) => entry.handle?.permission)
            .filter(Boolean);

    it('GET /integrations Company read, connect/delete Company update permission', () => {
        expect(permissionsOf('/integrations', 'get')).toContain('Company:read');
        expect(permissionsOf('/integrations/microsoft/connect', 'get')).toContain('Company:update');
        expect(permissionsOf('/integrations/microsoft', 'delete')).toContain('Company:update');
    });

    it('callback route public hai (authenticate se pehle define)', () => {
        const stack = (settingsRoutes as any).stack;
        const callbackIndex = stack.findIndex(
            (layer: any) =>
                layer.route?.path === '/integrations/microsoft/callback' && layer.route.methods.get
        );
        const authIndex = stack.findIndex((layer: any) => !layer.route && layer.handle?.__isAuth);
        expect(callbackIndex).toBeGreaterThanOrEqual(0);
        expect(authIndex).toBeGreaterThan(callbackIndex);
    });
});
