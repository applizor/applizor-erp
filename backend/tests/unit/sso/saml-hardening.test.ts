import prisma from '@/prisma/client';
import { handleSamlCallback, clearSamlReplayCache } from '@/controllers/sso.controller';
import { generateToken } from '@/utils/jwt';
import { logAction } from '@/services/audit.service';

// PM-6 item 1: SAML issuer mandatory + assertion expiry + assertion replay cache.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), update: jest.fn() },
    company: { findUnique: jest.fn() },
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/jwt', () => ({
    generateToken: jest.fn(() => 'jwt-token'),
    passwordFingerprint: jest.fn(() => 'pwd-fp'),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.redirect = jest.fn().mockReturnValue(res);
    return res;
};

const redirectLocation = (res: any) => String((res.redirect as jest.Mock).mock.calls[0][0]);

interface SamlOptions {
    issuer?: string | null;
    assertionId?: string;
    /** null = assertion me koi NotOnOrAfter nahi (fail-closed test ke liye). */
    notOnOrAfter?: string | null;
    sessionNotOnOrAfter?: string;
    email?: string;
}

const samlResponse = (opts: SamlOptions = {}): string => {
    const {
        issuer = 'https://idp.example.com',
        assertionId = '_assert-1',
        // Default future expiry: baaki tests expiry-specific behaviour test karte hain.
        notOnOrAfter = '2099-01-01T00:00:00Z',
        sessionNotOnOrAfter,
        email = 'user@example.com',
    } = opts;
    const issuerXml = issuer === null ? '' : `<saml:Issuer>${issuer}</saml:Issuer>`;
    const conditions = notOnOrAfter ? `<saml:Conditions NotOnOrAfter="${notOnOrAfter}"/>` : '';
    const authn = sessionNotOnOrAfter
        ? `<saml:AuthnStatement SessionNotOnOrAfter="${sessionNotOnOrAfter}"><saml:AuthnContext/></saml:AuthnStatement>`
        : '';
    const xml = `<samlp:Response><saml:Assertion ID="${assertionId}" IssueInstant="2026-12-17T00:00:00Z">${issuerXml}${conditions}<saml:Subject><saml:NameID>${email}</saml:NameID></saml:Subject>${authn}</saml:Assertion></samlp:Response>`;
    return Buffer.from(xml, 'utf8').toString('base64');
};

const userWithConfig = (issuer: string | null = 'https://idp.example.com') => ({
    id: 'u1',
    email: 'user@example.com',
    isActive: true,
    companyId: 'c1',
    password: 'hashed',
    company: {
        id: 'c1',
        samlConfig: { isActive: true, issuer },
    },
});

const req = (saml: string) => ({ body: { SAMLResponse: saml }, headers: {} } as any);

beforeEach(() => {
    clearSamlReplayCache();
    (generateToken as jest.Mock).mockReturnValue('jwt-token');
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWithConfig());
    (prisma.user.update as jest.Mock).mockResolvedValue({});
});

describe('SAML issuer validation (mandatory)', () => {
    it('issuer mismatch reject karta hai (pehle sirf warn tha)', async () => {
        const res = mockRes();
        await handleSamlCallback(req(samlResponse({ issuer: 'https://evil.example.com' })), res);

        expect(redirectLocation(res)).toContain('Issuer');
        expect(prisma.user.update).not.toHaveBeenCalled();
        expect(generateToken).not.toHaveBeenCalled();
    });

    it('assertion me issuer missing ho to reject', async () => {
        const res = mockRes();
        await handleSamlCallback(req(samlResponse({ issuer: null })), res);

        expect(redirectLocation(res)).toContain('Issuer');
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('config me issuer missing ho to reject (dono side mandatory)', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWithConfig(null));
        const res = mockRes();
        await handleSamlCallback(req(samlResponse()), res);

        expect(redirectLocation(res)).toContain('Issuer');
        expect(prisma.user.update).not.toHaveBeenCalled();
    });
});

describe('SAML assertion expiry', () => {
    it('past NotOnOrAfter reject', async () => {
        const res = mockRes();
        await handleSamlCallback(req(samlResponse({ notOnOrAfter: '2020-01-01T00:00:00Z' })), res);

        expect(redirectLocation(res)).toContain('expired');
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('past SessionNotOnOrAfter reject', async () => {
        const res = mockRes();
        await handleSamlCallback(req(samlResponse({ sessionNotOnOrAfter: '2020-01-01T00:00:00Z' })), res);

        expect(redirectLocation(res)).toContain('expired');
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('koi NotOnOrAfter/SessionNotOnOrAfter nahi ho to reject (fail-closed)', async () => {
        const res = mockRes();
        await handleSamlCallback(req(samlResponse({ notOnOrAfter: null })), res);

        expect(redirectLocation(res)).toContain('expiry');
        expect(prisma.user.update).not.toHaveBeenCalled();
        expect(generateToken).not.toHaveBeenCalled();
    });

    it('invalid NotOnOrAfter date reject (Invalid Date = fail closed)', async () => {
        const res = mockRes();
        await handleSamlCallback(req(samlResponse({ notOnOrAfter: 'not-a-date' })), res);

        expect(redirectLocation(res)).toContain('expired');
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('future NotOnOrAfter accept', async () => {
        const res = mockRes();
        await handleSamlCallback(req(samlResponse({ notOnOrAfter: '2099-01-01T00:00:00Z' })), res);

        expect(redirectLocation(res)).toContain('token=jwt-token');
        expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });
});

describe('SAML assertion replay', () => {
    it('same SAMLResponse dobara reject hota hai', async () => {
        const saml = samlResponse({ assertionId: '_replay-1' });

        const first = mockRes();
        await handleSamlCallback(req(saml), first);
        expect(redirectLocation(first)).toContain('token=jwt-token');

        const second = mockRes();
        await handleSamlCallback(req(saml), second);
        expect(redirectLocation(second)).toContain('replay');
        expect(generateToken).toHaveBeenCalledTimes(1);
        expect(logAction).toHaveBeenCalledTimes(1);
    });
});
