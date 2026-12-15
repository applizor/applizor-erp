import axios from 'axios';
import prisma from '@/prisma/client';
import {
    disconnectSlack,
    getIntegrations,
    getSlackConnectUrl,
    handleSlackCallback,
} from '@/controllers/settings.controller';
import settingsRoutes from '@/routes/settings.routes';
import { signOAuthState, verifyOAuthState } from '@/utils/oauth-state';
import { decryptPII, encryptPII } from '@/utils/crypto.util';

// Wave 4B (Slack): per-tenant OAuth install. Bot token Company.integrationsConfig.slack
// me encryptPII se encrypted rehta hai; Microsoft entry merge me preserve hoti hai.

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

const ENV_KEYS = ['SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET', 'BACKEND_URL'] as const;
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

describe('GET /api/settings/integrations/slack/connect', () => {
    it('signed state (provider slack) + bot scopes ke saath authUrl deta hai', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: { slack: { clientId: 'slack-client-id', clientSecret: encrypt('slack-client-secret') } },
        });
        mockedSignState.mockReturnValue('signed-state');
        const res = mockRes();

        await getSlackConnectUrl({ user: { companyId: 'company-1' } } as any, res);

        expect(mockedSignState).toHaveBeenCalledWith({ companyId: 'company-1', provider: 'slack' });
        const { authUrl } = res.json.mock.calls[0][0];
        const url = new URL(authUrl);
        expect(url.origin + url.pathname).toBe('https://slack.com/oauth/v2/authorize');
        expect(url.searchParams.get('client_id')).toBe('slack-client-id');
        expect(url.searchParams.get('state')).toBe('signed-state');
        expect(url.searchParams.get('redirect_uri')).toBe(
            'http://localhost:5000/api/settings/integrations/slack/callback'
        );
        const scopes = (url.searchParams.get('scope') || '').split(',');
        expect(scopes).toEqual(
            expect.arrayContaining(['chat:write', 'channels:read', 'channels:history', 'files:write', 'users:read'])
        );
    });

    it('clientId configured na ho to 400, state sign nahi hota', async () => {
        companyFindUnique.mockResolvedValue({ ssoConfig: null });
        const res = mockRes();

        await getSlackConnectUrl({ user: { companyId: 'company-1' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockedSignState).not.toHaveBeenCalled();
    });
});

describe('GET /api/settings/integrations/slack/callback (public)', () => {
    it('code exchange karke bot token encrypted store karta hai; microsoft merge preserve; HTML me token nahi', async () => {
        const BOT_TOKEN = 'xoxb-BOT-TOKEN-SHOULD-NOT-LEAK';
        const CLIENT_SECRET = 'slack-client-secret-SHOULD-NOT-LEAK';

        mockedVerifyState.mockReturnValue({ companyId: 'company-1', provider: 'slack' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { slack: { clientId: 'slack-client-id', clientSecret: encrypt(CLIENT_SECRET) } },
            integrationsConfig: { microsoft: { accessToken: 'ms-keep', refreshToken: 'ms-refresh-keep' } },
        });
        mockedAxiosPost.mockResolvedValue({
            data: {
                ok: true,
                access_token: BOT_TOKEN,
                bot_user_id: 'BOT-USER-1',
                team: { id: 'T-TEAM-1', name: 'Acme Workspace' },
                scope: 'chat:write,channels:read,channels:history,files:write,users:read',
            },
        });
        const res = mockRes();

        await handleSlackCallback({ query: { code: 'code-1', state: 'signed-state' } } as any, res);

        expect(mockedVerifyState).toHaveBeenCalledWith('signed-state');
        const tokenCall = mockedAxiosPost.mock.calls[0];
        expect(String(tokenCall[0])).toBe('https://slack.com/api/oauth.v2.access');
        expect((tokenCall[1] as URLSearchParams).get('client_id')).toBe('slack-client-id');
        expect((tokenCall[1] as URLSearchParams).get('client_secret')).toBe(CLIENT_SECRET);
        expect((tokenCall[1] as URLSearchParams).get('code')).toBe('code-1');
        expect((tokenCall[1] as URLSearchParams).get('redirect_uri')).toBe(
            'http://localhost:5000/api/settings/integrations/slack/callback'
        );

        const updateArg = companyUpdate.mock.calls[0][0];
        expect(updateArg.where).toEqual({ id: 'company-1' });
        // JSON merge: microsoft entry untouched.
        expect(updateArg.data.integrationsConfig.microsoft).toEqual({
            accessToken: 'ms-keep',
            refreshToken: 'ms-refresh-keep',
        });
        const slack = updateArg.data.integrationsConfig.slack;
        expect(slack.accessToken).toBe(encrypt(BOT_TOKEN));
        expect(slack.accessToken).not.toContain(BOT_TOKEN);
        expect(slack.teamId).toBe('T-TEAM-1');
        expect(slack.teamName).toBe('Acme Workspace');
        expect(slack.botUserId).toBe('BOT-USER-1');
        expect(slack.scopes).toEqual(
            expect.arrayContaining(['chat:write', 'channels:read', 'channels:history', 'files:write', 'users:read'])
        );
        expect(slack.installedAt).toBeTruthy();

        const html = res.send.mock.calls[0][0] as string;
        expect(html).toContain('Slack connected');
        expect(html).not.toContain(BOT_TOKEN);
        expect(html).not.toContain(CLIENT_SECRET);
        expect(html).not.toContain(encrypt(BOT_TOKEN));
    });

    it('invalid state: generic HTML error, koi token exchange nahi', async () => {
        mockedVerifyState.mockReturnValue(null);
        const res = mockRes();

        await handleSlackCallback({ query: { code: 'code-1', state: 'forged' } } as any, res);

        expect(mockedAxiosPost).not.toHaveBeenCalled();
        expect(companyFindUnique).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        const html = res.send.mock.calls[0][0] as string;
        expect(html).toContain('could not be connected');
        expect(html).not.toContain('forged');
    });

    it('dusre provider ka state reject hota hai', async () => {
        mockedVerifyState.mockReturnValue({ companyId: 'company-1', provider: 'microsoft_graph' });
        const res = mockRes();

        await handleSlackCallback({ query: { code: 'code-1', state: 'state' } } as any, res);

        expect(mockedAxiosPost).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('Slack ok:false return kare to error HTML aur koi DB update nahi', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        mockedVerifyState.mockReturnValue({ companyId: 'company-1', provider: 'slack' });
        companyFindUnique.mockResolvedValue({
            ssoConfig: { slack: { clientId: 'cid', clientSecret: encrypt('secret') } },
            integrationsConfig: null,
        });
        mockedAxiosPost.mockResolvedValue({ data: { ok: false, error: 'invalid_code' } });
        const res = mockRes();

        await handleSlackCallback({ query: { code: 'bad-code', state: 'signed-state' } } as any, res);

        expect(companyUpdate).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(500);
        const html = res.send.mock.calls[0][0] as string;
        expect(html).toContain('could not be connected');
        expect(html).not.toContain('bad-code');
        expect(errSpy).not.toHaveBeenCalledWith(expect.stringContaining('xoxb'));
        errSpy.mockRestore();
    });
});

describe('DELETE /api/settings/integrations/slack', () => {
    it('slack entry clear karta hai, microsoft JSON preserve', async () => {
        companyFindUnique.mockResolvedValue({
            integrationsConfig: {
                slack: { accessToken: encrypt('xoxb-bot'), teamId: 'T1', teamName: 'Acme' },
                microsoft: { accessToken: 'ms-keep', refreshToken: 'ms-refresh-keep' },
            },
        });
        const res = mockRes();

        await disconnectSlack({ user: { companyId: 'company-1' } } as any, res);

        const updateArg = companyUpdate.mock.calls[0][0];
        expect(updateArg.where).toEqual({ id: 'company-1' });
        expect(updateArg.data.integrationsConfig).toEqual({
            microsoft: { accessToken: 'ms-keep', refreshToken: 'ms-refresh-keep' },
        });
        expect('slack' in updateArg.data.integrationsConfig).toBe(false);
        expect(res.json).toHaveBeenCalledWith({ success: true });
    });
});

describe('GET /api/settings/integrations (slack status)', () => {
    it('connected slack status deta hai, koi token nahi', async () => {
        companyFindUnique.mockResolvedValue({
            integrationsConfig: {
                slack: {
                    accessToken: encrypt('xoxb-secret'),
                    teamId: 'T1',
                    teamName: 'Acme Workspace',
                    scopes: ['chat:write', 'channels:read'],
                    installedAt: '2026-12-15T00:00:00.000Z',
                },
            },
        });
        const res = mockRes();

        await getIntegrations({ user: { companyId: 'company-1' } } as any, res);

        const body = res.json.mock.calls[0][0];
        expect(body.slack).toEqual({
            connected: true,
            teamName: 'Acme Workspace',
            scopes: ['chat:write', 'channels:read'],
            installedAt: '2026-12-15T00:00:00.000Z',
        });
        expect(body.slack.accessToken).toBeUndefined();
        expect(JSON.stringify(body)).not.toContain(encrypt('xoxb-secret'));
    });

    it('not connected par slack.connected false', async () => {
        companyFindUnique.mockResolvedValue({ integrationsConfig: null });
        const res = mockRes();

        await getIntegrations({ user: { companyId: 'company-1' } } as any, res);

        const body = res.json.mock.calls[0][0];
        expect(body.slack).toEqual({ connected: false });
        expect(body.microsoft).toEqual({ connected: false, scopes: [] });
    });
});

describe('settings slack routes', () => {
    const routeLayer = (path: string, method: 'get' | 'delete') =>
        (settingsRoutes as any).stack.find(
            (layer: any) => layer.route?.path === path && layer.route.methods[method]
        );

    const permissionsOf = (path: string, method: 'get' | 'delete') =>
        routeLayer(path, method)
            .route.stack.map((entry: any) => entry.handle?.permission)
            .filter(Boolean);

    it('connect/delete Company update permission ke saath', () => {
        expect(permissionsOf('/integrations/slack/connect', 'get')).toContain('Company:update');
        expect(permissionsOf('/integrations/slack', 'delete')).toContain('Company:update');
    });

    it('slack callback route public hai (authenticate se pehle define)', () => {
        const stack = (settingsRoutes as any).stack;
        const callbackIndex = stack.findIndex(
            (layer: any) =>
                layer.route?.path === '/integrations/slack/callback' && layer.route.methods.get
        );
        const authIndex = stack.findIndex((layer: any) => !layer.route && layer.handle?.__isAuth);
        expect(callbackIndex).toBeGreaterThanOrEqual(0);
        expect(authIndex).toBeGreaterThan(callbackIndex);
    });
});
