import prisma from '@/prisma/client';
import { getSlackConfig, saveSlackConfig } from '@/controllers/settings.controller';
import settingsRoutes from '@/routes/settings.routes';
import { encryptPII } from '@/utils/crypto.util';

// Slack app credentials settings API: Company.ssoConfig.slack se clientId/secret/
// signingSecret manage hote hain. Raw secrets (stored ya env fallback) kabhi
// response me nahi aate; POST merge-only hai aur secrets encryptPII se store hote hain.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { company: { findUnique: jest.fn(), update: jest.fn() } },
}));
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

const companyFindUnique = prisma.company.findUnique as jest.Mock;
const companyUpdate = prisma.company.update as jest.Mock;
const mockedEncrypt = encryptPII as jest.Mock;

const MASK = '************';
const encrypt = (value: string) => `enc:${Buffer.from(value).toString('hex')}`;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const ENV_KEYS = ['SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET', 'SLACK_SIGNING_SECRET'] as const;
const envBackup: Record<string, string | undefined> = {};

beforeEach(() => {
    for (const key of ENV_KEYS) {
        envBackup[key] = process.env[key];
        delete process.env[key];
    }
    // resetMocks: true wipes factory implementations; re-register them here.
    mockedEncrypt.mockImplementation((value: any) => (value ? encrypt(String(value)) : value));
    companyUpdate.mockResolvedValue({});
});

afterEach(() => {
    for (const key of ENV_KEYS) {
        if (envBackup[key] === undefined) delete process.env[key];
        else process.env[key] = envBackup[key];
    }
});

describe('GET /api/settings/integrations/slack/config', () => {
    it('stored credentials masked return karta hai; raw/ciphertext kabhi nahi', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: {
                slack: {
                    clientId: 'slack-client-id',
                    clientSecret: encrypt('stored-secret-RAW'),
                    signingSecret: encrypt('stored-signing-RAW'),
                },
                microsoft: { clientId: 'ms-keep' },
            },
        });
        const res = mockRes();

        await getSlackConfig({ user: { companyId: 'company-1' } } as any, res);

        expect(companyFindUnique).toHaveBeenCalledWith({
            where: { id: 'company-1' },
            select: { ssoConfig: true },
        });
        const body = res.json.mock.calls[0][0];
        expect(body).toEqual({ clientId: 'slack-client-id', clientSecret: MASK, signingSecret: MASK });
        const raw = JSON.stringify(body);
        expect(raw).not.toContain('stored-secret-RAW');
        expect(raw).not.toContain('stored-signing-RAW');
        expect(raw).not.toContain(encrypt('stored-secret-RAW'));
        expect(raw).not.toContain(encrypt('stored-signing-RAW'));
    });

    it('env fallback values bhi sirf masked dikhte hain', async () => {
        process.env.SLACK_CLIENT_ID = 'env-client-id';
        process.env.SLACK_CLIENT_SECRET = 'env-secret-RAW';
        process.env.SLACK_SIGNING_SECRET = 'env-signing-RAW';
        companyFindUnique.mockResolvedValue({ ssoConfig: null });
        const res = mockRes();

        await getSlackConfig({ user: { companyId: 'company-1' } } as any, res);

        const body = res.json.mock.calls[0][0];
        expect(body).toEqual({ clientId: 'env-client-id', clientSecret: MASK, signingSecret: MASK });
        const raw = JSON.stringify(body);
        expect(raw).not.toContain('env-secret-RAW');
        expect(raw).not.toContain('env-signing-RAW');
    });

    it('kuch configure na ho to empty strings (koi mask nahi)', async () => {
        companyFindUnique.mockResolvedValue({ ssoConfig: {} });
        const res = mockRes();

        await getSlackConfig({ user: { companyId: 'company-1' } } as any, res);

        expect(res.json).toHaveBeenCalledWith({ clientId: '', clientSecret: '', signingSecret: '' });
    });
});

describe('POST /api/settings/integrations/slack/config', () => {
    it('secrets encrypt karke save karta hai aur baaki SSO providers preserve', async () => {
        companyFindUnique.mockResolvedValue({
            ssoConfig: {
                google: { clientId: 'google-keep', clientSecret: 'google-secret-keep' },
                microsoft: { clientId: 'ms-keep', clientSecret: 'ms-secret-keep' },
                saml: { entryPoint: 'saml-keep' },
                restrictToDomains: ['acme.com'],
                slack: {
                    clientId: 'old-client',
                    clientSecret: encrypt('old-secret'),
                    signingSecret: encrypt('old-signing'),
                },
            },
        });
        const res = mockRes();

        await saveSlackConfig({
            user: { companyId: 'company-1' },
            body: {
                clientId: '  new-client  ',
                clientSecret: 'new-secret-RAW',
                signingSecret: 'new-signing-RAW',
            },
        } as any, res);

        expect(companyUpdate).toHaveBeenCalledTimes(1);
        const updateArg = companyUpdate.mock.calls[0][0];
        expect(updateArg.where).toEqual({ id: 'company-1' });
        const sso = updateArg.data.ssoConfig;
        // Merge-only: dusre providers bilkul untouched.
        expect(sso.google).toEqual({ clientId: 'google-keep', clientSecret: 'google-secret-keep' });
        expect(sso.microsoft).toEqual({ clientId: 'ms-keep', clientSecret: 'ms-secret-keep' });
        expect(sso.saml).toEqual({ entryPoint: 'saml-keep' });
        expect(sso.restrictToDomains).toEqual(['acme.com']);
        // clientId trim; secrets encrypted.
        expect(sso.slack.clientId).toBe('new-client');
        expect(sso.slack.clientSecret).toBe(encrypt('new-secret-RAW'));
        expect(sso.slack.signingSecret).toBe(encrypt('new-signing-RAW'));
        const raw = JSON.stringify(sso);
        expect(raw).not.toContain('new-secret-RAW');
        expect(raw).not.toContain('new-signing-RAW');
        expect(res.json).toHaveBeenCalledWith({ success: true });
    });

    it('masked secrets existing encrypted values preserve karte hain', async () => {
        const existingSecret = encrypt('existing-secret');
        const existingSigning = encrypt('existing-signing');
        companyFindUnique.mockResolvedValue({
            ssoConfig: {
                microsoft: { clientId: 'ms-keep' },
                slack: {
                    clientId: 'existing-client',
                    clientSecret: existingSecret,
                    signingSecret: existingSigning,
                },
            },
        });
        const res = mockRes();

        await saveSlackConfig({
            user: { companyId: 'company-1' },
            body: { clientSecret: MASK, signingSecret: MASK },
        } as any, res);

        const sso = companyUpdate.mock.calls[0][0].data.ssoConfig;
        expect(sso.slack.clientId).toBe('existing-client');
        expect(sso.slack.clientSecret).toBe(existingSecret);
        expect(sso.slack.signingSecret).toBe(existingSigning);
        expect(sso.microsoft).toEqual({ clientId: 'ms-keep' });
        expect(mockedEncrypt).not.toHaveBeenCalled();
    });

    it('missing fields existing values preserve karte hain', async () => {
        const existingSecret = encrypt('existing-secret');
        companyFindUnique.mockResolvedValue({
            ssoConfig: {
                slack: {
                    clientId: 'existing-client',
                    clientSecret: existingSecret,
                    signingSecret: encrypt('existing-signing'),
                },
            },
        });
        const res = mockRes();

        await saveSlackConfig({ user: { companyId: 'company-1' }, body: {} } as any, res);

        const sso = companyUpdate.mock.calls[0][0].data.ssoConfig;
        expect(sso.slack.clientId).toBe('existing-client');
        expect(sso.slack.clientSecret).toBe(existingSecret);
        expect(mockedEncrypt).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith({ success: true });
    });

    it('non-string clientId par 400 aur koi DB update nahi', async () => {
        const res = mockRes();

        await saveSlackConfig({
            user: { companyId: 'company-1' },
            body: { clientId: 123 },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(companyUpdate).not.toHaveBeenCalled();
        expect(companyFindUnique).not.toHaveBeenCalled();
    });

    it('company missing ho to 404 aur koi DB update nahi', async () => {
        companyFindUnique.mockResolvedValue(null);
        const res = mockRes();

        await saveSlackConfig({
            user: { companyId: 'missing-company' },
            body: { clientId: 'slack-client' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(companyUpdate).not.toHaveBeenCalled();
    });

    it('ENCRYPTION_KEY missing error par 503 aur actionable message return karta hai', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        companyFindUnique.mockResolvedValue({ ssoConfig: {} });
        mockedEncrypt.mockImplementation(() => {
            throw new Error('ENCRYPTION_KEY is required to encrypt PII in production');
        });
        const res = mockRes();

        await saveSlackConfig({
            user: { companyId: 'company-1' },
            body: { clientId: 'slack-client', clientSecret: 'super-secret' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(503);
        expect(res.json.mock.calls[0][0].error).toContain('ENCRYPTION_KEY');
        expect(companyUpdate).not.toHaveBeenCalled();
        errSpy.mockRestore();
    });
});

describe('settings slack config routes + permissions', () => {
    const routeLayer = (path: string, method: 'get' | 'post') =>
        (settingsRoutes as any).stack.find(
            (layer: any) => layer.route?.path === path && layer.route.methods[method]
        );

    const permissionsOf = (path: string, method: 'get' | 'post') =>
        routeLayer(path, method)
            .route.stack.map((entry: any) => entry.handle?.permission)
            .filter(Boolean);

    it('GET config Company:read, POST config Company:update ke saath guarded', () => {
        expect(permissionsOf('/integrations/slack/config', 'get')).toContain('Company:read');
        expect(permissionsOf('/integrations/slack/config', 'post')).toContain('Company:update');
    });

    it('bina Company read permission 403 (real checkPermission)', async () => {
        const { checkPermission } = jest.requireActual('@/middleware/auth');
        const middleware = checkPermission('Company', 'read');
        const req: any = {
            user: {
                roles: [
                    {
                        role: {
                            name: 'Employee',
                            isSystem: false,
                            permissions: [{ module: 'Company', readLevel: 'none' }],
                        },
                    },
                ],
            },
        };
        const res = mockRes();
        const next = jest.fn();

        await middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(next).not.toHaveBeenCalled();
    });
});
