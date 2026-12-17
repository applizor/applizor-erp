import prisma from '@/prisma/client';
import { handleSamlCallback, clearSamlReplayCache } from '@/controllers/sso.controller';
import { generateToken } from '@/utils/jwt';
import {
    SamlTestKeyPair,
    buildSamlResponseXml,
    encodeSamlResponse,
    generateSamlTestKeyPair,
    signSamlXml,
    signedSamlResponse,
} from '../../helpers/saml-fixtures';

// SAML XML signature verification: signed assertion MUST, configured IdP cert se verify,
// tampered/unsigned/wrong-cert responses reject, replay sirf successful validation ke baad.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), update: jest.fn() },
    company: { findUnique: jest.fn() },
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/jwt', () => ({
    generateToken: jest.fn(() => 'jwt-token'),
    passwordFingerprint: jest.fn(() => 'pwd-fp'),
}));

let idpKeys: SamlTestKeyPair;
let otherKeys: SamlTestKeyPair;

beforeAll(() => {
    idpKeys = generateSamlTestKeyPair();
    otherKeys = generateSamlTestKeyPair();
});

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.redirect = jest.fn().mockReturnValue(res);
    return res;
};

const redirectLocation = (res: any) => String((res.redirect as jest.Mock).mock.calls[0][0]);

interface UserConfigOptions {
    cert?: string | null;
    ssoConfig?: any;
    samlConfig?: any;
}

const userWithConfig = (options: UserConfigOptions = {}) => {
    const { cert = idpKeys.publicKey, ssoConfig = null, samlConfig } = options;
    return {
        id: 'u1',
        email: 'user@example.com',
        isActive: true,
        companyId: 'c1',
        password: 'hashed',
        company: {
            id: 'c1',
            ssoConfig,
            samlConfig: samlConfig ?? { isActive: true, issuer: 'https://idp.example.com', cert },
        },
    };
};

const req = (saml: string) => ({ body: { SAMLResponse: saml }, headers: {} } as any);

beforeEach(() => {
    clearSamlReplayCache();
    (generateToken as jest.Mock).mockReturnValue('jwt-token');
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWithConfig());
    (prisma.user.update as jest.Mock).mockResolvedValue({});
});

describe('SAML signature verification', () => {
    it('valid signed assertion accept hota hai', async () => {
        const res = mockRes();
        await handleSamlCallback(req(signedSamlResponse(idpKeys)), res);

        expect(redirectLocation(res)).toContain('token=jwt-token');
        expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it('tampered assertion reject hota hai (digest mismatch)', async () => {
        const signed = signSamlXml(buildSamlResponseXml(), idpKeys);
        const tampered = signed.replace('user@example.com', 'attacker@example.com');

        const res = mockRes();
        await handleSamlCallback(req(encodeSamlResponse(tampered)), res);

        expect(redirectLocation(res)).toContain('saml_invalid');
        expect(generateToken).not.toHaveBeenCalled();
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('unsigned assertion reject hota hai', async () => {
        const res = mockRes();
        await handleSamlCallback(req(encodeSamlResponse(buildSamlResponseXml())), res);

        expect(redirectLocation(res)).toContain('saml_invalid');
        expect(generateToken).not.toHaveBeenCalled();
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('wrong IdP cert se signed response reject hota hai', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(
            userWithConfig({ cert: otherKeys.publicKey }),
        );

        const res = mockRes();
        await handleSamlCallback(req(signedSamlResponse(idpKeys)), res);

        expect(redirectLocation(res)).toContain('saml_invalid');
        expect(generateToken).not.toHaveBeenCalled();
    });

    it('response signed ho par assertion tampered ho to reject', async () => {
        const signed = signSamlXml(buildSamlResponseXml(), idpKeys, { target: 'response' });
        const tampered = signed.replace('user@example.com', 'attacker@example.com');

        const res = mockRes();
        await handleSamlCallback(req(encodeSamlResponse(tampered)), res);

        expect(redirectLocation(res)).toContain('saml_invalid');
        expect(generateToken).not.toHaveBeenCalled();
    });

    it('response signature assertion ko cover karta ho to accept', async () => {
        const signed = signSamlXml(buildSamlResponseXml(), idpKeys, { target: 'response' });

        const res = mockRes();
        await handleSamlCallback(req(encodeSamlResponse(signed)), res);

        expect(redirectLocation(res)).toContain('token=jwt-token');
        expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it('response signature assertion ko cover na kare to reject (signed element id match)', async () => {
        const xml = buildSamlResponseXml().replace(
            '</samlp:Response>',
            '<saml:Extensions ID="_ext-1">ext</saml:Extensions></samlp:Response>',
        );
        const signed = signSamlXml(xml, idpKeys, { target: 'extensions' });

        const res = mockRes();
        await handleSamlCallback(req(encodeSamlResponse(signed)), res);

        expect(redirectLocation(res)).toContain('saml_invalid');
        expect(generateToken).not.toHaveBeenCalled();
    });

    it('IdP cert configured na ho to reject', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(userWithConfig({ cert: null }));

        const res = mockRes();
        await handleSamlCallback(req(signedSamlResponse(idpKeys)), res);

        expect(redirectLocation(res)).toContain('saml_invalid');
        expect(generateToken).not.toHaveBeenCalled();
    });

    it('Company.ssoConfig.saml.cert fallback use hota hai', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue(
            userWithConfig({
                samlConfig: { isActive: true, issuer: 'https://idp.example.com', cert: '' },
                ssoConfig: { saml: { cert: idpKeys.publicKey } },
            }),
        );

        const res = mockRes();
        await handleSamlCallback(req(signedSamlResponse(idpKeys)), res);

        expect(redirectLocation(res)).toContain('token=jwt-token');
    });

    it('successful validation ke baad same assertion replay reject hota hai', async () => {
        const saml = signedSamlResponse(idpKeys, { assertionId: '_sig-replay-1' });

        const first = mockRes();
        await handleSamlCallback(req(saml), first);
        expect(redirectLocation(first)).toContain('token=jwt-token');

        const second = mockRes();
        await handleSamlCallback(req(saml), second);
        expect(redirectLocation(second)).toContain('replay');
        expect(generateToken).toHaveBeenCalledTimes(1);
    });
});
