import express from 'express';
import request from 'supertest';
import prisma from '@/prisma/client';
import axios from 'axios';
import {
    startMicrosoftLogin,
    handleMicrosoftCallback,
    getMicrosoftSsoConfig,
    saveMicrosoftSsoConfig,
} from '@/controllers/sso.controller';
import ssoRoutes from '@/routes/sso.routes';
import { signOAuthState, verifyOAuthState } from '@/utils/oauth-state';
import { verifyToken, generateToken } from '@/utils/jwt';
import { encryptPII, decryptPII } from '@/utils/crypto.util';
import { logAction } from '@/services/audit.service';
import { getOrSet } from '@/utils/config-cache';

// W1 Microsoft SSO login: start redirect, callback (unknown/inactive/domain/valid), config masking, auth gate.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn(), update: jest.fn() },
    user: { findUnique: jest.fn(), update: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
}));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }));
jest.mock('@/utils/crypto.util', () => ({ encryptPII: jest.fn(), decryptPII: jest.fn() }));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));

const STATE_SECRET = 'unit-test-state-secret';
const MASKED = '************';
const ENV_KEYS = [
    'MICROSOFT_CLIENT_ID',
    'MICROSOFT_CLIENT_SECRET',
    'MICROSOFT_TENANT_ID',
    'OAUTH_STATE_SECRET',
    'FRONTEND_URL',
    'BACKEND_URL',
];
let envBackup: Record<string, string | undefined> = {};

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.redirect = jest.fn().mockReturnValue(res);
    return res;
};

const redirectLocation = (res: any) => (res.redirect as jest.Mock).mock.calls[0][0] as string;

const primeEnvConfig = () => {
    process.env.MICROSOFT_CLIENT_ID = 'env-client-id';
    process.env.MICROSOFT_CLIENT_SECRET = 'env-client-secret';
};

const primeMicrosoftHttp = (email = 'User@Example.com') => {
    (axios.post as jest.Mock).mockResolvedValue({ data: { access_token: 'access-token' } });
    (axios.get as jest.Mock).mockResolvedValue({ data: { mail: email } });
};

beforeEach(() => {
    envBackup = {};
    for (const key of ENV_KEYS) envBackup[key] = process.env[key];
    process.env.OAUTH_STATE_SECRET = STATE_SECRET;
    process.env.FRONTEND_URL = 'http://frontend.test';
    process.env.BACKEND_URL = 'http://backend.test';
    delete process.env.MICROSOFT_CLIENT_ID;
    delete process.env.MICROSOFT_CLIENT_SECRET;
    delete process.env.MICROSOFT_TENANT_ID;

    (encryptPII as jest.Mock).mockImplementation((v: string) => `enc:${v}`);
    (decryptPII as jest.Mock).mockImplementation((v: any) =>
        typeof v === 'string' ? v.replace(/^enc:/, '') : v
    );
    (logAction as jest.Mock).mockResolvedValue(undefined);
});

afterEach(() => {
    for (const key of ENV_KEYS) {
        if (envBackup[key] === undefined) delete process.env[key];
        else process.env[key] = envBackup[key];
    }
});

describe('Microsoft SSO start', () => {
    it('company config se authorize URL banata hai (tenant, scopes, signed state)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            ssoConfig: {
                microsoft: { clientId: 'client-1', clientSecret: 'enc:secret-1', tenantId: 'tenant-1' },
            },
        });

        const res = mockRes();
        await startMicrosoftLogin({ query: { companyId: 'comp-1' } } as any, res);

        const url = new URL(redirectLocation(res));
        expect(url.origin).toBe('https://login.microsoftonline.com');
        expect(url.pathname).toBe('/tenant-1/oauth2/v2.0/authorize');
        expect(url.searchParams.get('client_id')).toBe('client-1');
        expect(url.searchParams.get('response_type')).toBe('code');
        expect(url.searchParams.get('scope')).toBe('openid profile email User.Read');
        expect(url.searchParams.get('scope')).not.toContain('offline_access');
        expect(url.searchParams.get('redirect_uri')).toBe(
            'http://backend.test/api/auth/sso/microsoft/callback'
        );

        const state = url.searchParams.get('state') || '';
        expect(verifyOAuthState(state, STATE_SECRET)).toEqual(
            expect.objectContaining({ companyId: 'comp-1', provider: 'microsoft' })
        );
    });

    it('config na ho: login?error=microsoft_sso_not_configured', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await startMicrosoftLogin({ query: {} } as any, res);

        expect(redirectLocation(res)).toBe(
            'http://frontend.test/login?error=microsoft_sso_not_configured'
        );
    });

    it('company config na ho par env fallback ho: authorize URL banta hai', async () => {
        primeEnvConfig();
        process.env.MICROSOFT_TENANT_ID = 'env-tenant';
        (prisma.company.findUnique as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await startMicrosoftLogin({ query: {} } as any, res);

        const url = new URL(redirectLocation(res));
        expect(url.pathname).toBe('/env-tenant/oauth2/v2.0/authorize');
        expect(url.searchParams.get('client_id')).toBe('env-client-id');
    });
});

describe('Microsoft SSO callback', () => {
    const callbackReq = (state: string, code = 'auth-code') => ({ query: { code, state } } as any);

    it('invalid state: login?error=invalid_state, koi token exchange nahi', async () => {
        primeEnvConfig();

        const res = mockRes();
        await handleMicrosoftCallback(callbackReq('not-a-valid-state'), res);

        expect(redirectLocation(res)).toBe('http://frontend.test/login?error=invalid_state');
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('unknown user: error redirect (registered nahi)', async () => {
        primeEnvConfig();
        primeMicrosoftHttp('Unknown@Example.com');
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        const state = signOAuthState({ provider: 'microsoft' }, STATE_SECRET);
        await handleMicrosoftCallback(callbackReq(state), res);

        expect(redirectLocation(res)).toBe(
            'http://frontend.test/login?error=microsoft_sso_user_not_registered'
        );
        expect(prisma.user.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { email: 'unknown@example.com' } })
        );
    });

    it('inactive user: error redirect', async () => {
        primeEnvConfig();
        primeMicrosoftHttp();
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({
            id: 'u-1',
            isActive: false,
            password: 'hash',
            company: { ssoConfig: null },
        });

        const res = mockRes();
        const state = signOAuthState({ provider: 'microsoft' }, STATE_SECRET);
        await handleMicrosoftCallback(callbackReq(state), res);

        expect(redirectLocation(res)).toBe(
            'http://frontend.test/login?error=microsoft_sso_user_inactive'
        );
    });

    it('restricted domain: whitelist me na ho to block', async () => {
        primeEnvConfig();
        primeMicrosoftHttp('user@blocked.com');
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({
            id: 'u-1',
            isActive: true,
            password: 'hash',
            company: { ssoConfig: { restrictToDomains: ['allowed.com'] } },
        });

        const res = mockRes();
        const state = signOAuthState({ provider: 'microsoft' }, STATE_SECRET);
        await handleMicrosoftCallback(callbackReq(state), res);

        expect(redirectLocation(res)).toBe(
            'http://frontend.test/login?error=microsoft_sso_domain_not_allowed'
        );
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('valid login: JWT ke saath sso-callback redirect + lastLogin/audit', async () => {
        primeEnvConfig();
        primeMicrosoftHttp('User@Example.com');
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({
            id: 'u-1',
            isActive: true,
            password: 'password-hash',
            company: { ssoConfig: { restrictToDomains: ['example.com'] } },
        });
        (prisma.user.update as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        const state = signOAuthState({ provider: 'microsoft' }, STATE_SECRET);
        await handleMicrosoftCallback(callbackReq(state), res);

        const location = redirectLocation(res);
        expect(location.startsWith('http://frontend.test/sso-callback?token=')).toBe(true);
        const token = decodeURIComponent(location.split('token=')[1]);
        expect(verifyToken(token)).toEqual(expect.objectContaining({ userId: 'u-1', type: 'staff' }));

        expect(prisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: 'u-1' } })
        );
        expect(logAction).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ action: 'SSO_LOGIN_MICROSOFT', module: 'AUTH' })
        );
    });

    it('signed companyId se tenant config use hota hai', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            ssoConfig: {
                microsoft: { clientId: 'company-client', clientSecret: 'enc:company-secret', tenantId: 'company-tenant' },
            },
        });
        primeMicrosoftHttp();
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        const state = signOAuthState({ companyId: 'comp-1', provider: 'microsoft' }, STATE_SECRET);
        await handleMicrosoftCallback(callbackReq(state), res);

        const tokenUrl = (axios.post as jest.Mock).mock.calls[0][0] as string;
        expect(tokenUrl).toBe('https://login.microsoftonline.com/company-tenant/oauth2/v2.0/token');
        const body = (axios.post as jest.Mock).mock.calls[0][1] as URLSearchParams;
        expect(body.get('client_id')).toBe('company-client');
        expect(body.get('client_secret')).toBe('company-secret');
    });
});

describe('Microsoft SSO config', () => {
    it('GET: secret masked hota hai, raw kabhi nahi', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'c', tenantId: 't', clientSecret: 'enc:raw-secret' } },
        });

        const res = mockRes();
        await getMicrosoftSsoConfig({ user: { companyId: 'comp-1' } } as any, res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body).toEqual({
            success: true,
            config: { clientId: 'c', tenantId: 't', clientSecret: MASKED },
        });
        expect(JSON.stringify(body)).not.toContain('raw-secret');
    });

    it('POST empty secret: existing encrypted secret preserve hota hai, response masked', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            ssoConfig: {
                microsoft: { clientId: 'old', tenantId: 't-old', clientSecret: 'enc:old-secret' },
            },
        });
        (prisma.company.update as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        await saveMicrosoftSsoConfig(
            { user: { companyId: 'comp-1' }, body: { clientId: 'new', tenantId: 't-new', clientSecret: '' } } as any,
            res
        );

        const saved = (prisma.company.update as jest.Mock).mock.calls[0][0].data.ssoConfig.microsoft;
        expect(saved).toEqual({ clientId: 'new', tenantId: 't-new', clientSecret: 'enc:old-secret' });
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.config.clientSecret).toBe(MASKED);
        expect(JSON.stringify(body)).not.toContain('old-secret');
    });

    it('POST masked sentinel (************): existing secret preserve hota hai', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'c', tenantId: 't', clientSecret: 'enc:keep-me' } },
        });
        (prisma.company.update as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        await saveMicrosoftSsoConfig(
            { user: { companyId: 'comp-1' }, body: { clientSecret: MASKED } } as any,
            res
        );

        expect(encryptPII).not.toHaveBeenCalled();
        const saved = (prisma.company.update as jest.Mock).mock.calls[0][0].data.ssoConfig.microsoft;
        expect(saved.clientSecret).toBe('enc:keep-me');
    });

    it('POST naya secret: encryptPII se encrypt, raw response me nahi', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'c', tenantId: 't' } },
        });
        (prisma.company.update as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        await saveMicrosoftSsoConfig(
            { user: { companyId: 'comp-1' }, body: { clientSecret: 'brand-new-secret' } } as any,
            res
        );

        expect(encryptPII).toHaveBeenCalledWith('brand-new-secret');
        const saved = (prisma.company.update as jest.Mock).mock.calls[0][0].data.ssoConfig.microsoft;
        expect(saved.clientSecret).toBe('enc:brand-new-secret');
        expect(JSON.stringify((res.json as jest.Mock).mock.calls[0][0])).not.toContain('brand-new-secret');
    });

    it('POST bina clientId (existing bhi nahi): 400', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ ssoConfig: null });

        const res = mockRes();
        await saveMicrosoftSsoConfig(
            { user: { companyId: 'comp-1' }, body: { clientSecret: 'x' } } as any,
            res
        );

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('POST save ke baad email-config cache invalidate hoti hai', async () => {
        const loader = jest.fn().mockResolvedValue({ emailConfig: {} });
        await getOrSet('email-config:comp-cache-sso', 60_000, loader);
        await getOrSet('email-config:comp-cache-sso', 60_000, loader);
        expect(loader).toHaveBeenCalledTimes(1);

        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            ssoConfig: { microsoft: { clientId: 'c', tenantId: 't' } },
        });
        (prisma.company.update as jest.Mock).mockResolvedValue({});

        const res = mockRes();
        await saveMicrosoftSsoConfig(
            { user: { companyId: 'comp-cache-sso' }, body: { clientId: 'c' } } as any,
            res
        );

        await getOrSet('email-config:comp-cache-sso', 60_000, loader);
        expect(loader).toHaveBeenCalledTimes(2);
    });

    it('bina auth GET /microsoft/config: 401 (route middleware)', async () => {
        const app = express();
        app.use('/api/auth/sso', ssoRoutes);

        const response = await request(app).get('/api/auth/sso/microsoft/config');
        expect(response.status).toBe(401);
    });

    it('bina Company/read permission GET /microsoft/config: 403', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({
            id: 'u-1',
            isActive: true,
            password: null,
            companyId: 'comp-1',
            roles: [{ role: { name: 'Employee', isSystem: false, permissions: [] } }],
        });
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ id: 'comp-1', isActive: true });
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null);

        const app = express();
        app.use('/api/auth/sso', ssoRoutes);
        const token = generateToken('u-1', 'staff');

        const response = await request(app)
            .get('/api/auth/sso/microsoft/config')
            .set('Authorization', `Bearer ${token}`);

        expect(response.status).toBe(403);
    });

    it('bina company context: controller 401', async () => {
        const res = mockRes();
        await getMicrosoftSsoConfig({} as any, res);
        expect(res.status).toHaveBeenCalledWith(401);
    });
});
