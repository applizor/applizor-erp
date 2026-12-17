import crypto from 'crypto';
import { SignedXml } from 'xml-crypto';

export interface SamlTestKeyPair {
    privateKey: string;
    /**
     * PEM public key. xml-crypto ka `publicCert` option certificate ya public key dono
     * accept karta hai; controller PEM ko as-is IdP cert ki tarah use karta hai.
     */
    publicKey: string;
}

/** Har test file ke liye fresh RSA key pair (signing fixture). */
export const generateSamlTestKeyPair = (): SamlTestKeyPair => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    return { privateKey, publicKey };
};

const SAML_NAMESPACES =
    'xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"';

export interface SamlResponseOptions {
    assertionId?: string;
    responseId?: string;
    /** null = assertion me koi Issuer element nahi. */
    issuer?: string | null;
    /** null = koi NotOnOrAfter nahi (fail-closed test ke liye). */
    notOnOrAfter?: string | null;
    sessionNotOnOrAfter?: string;
    email?: string;
}

/** Unsigned SAML Response XML with ek Assertion (tests ise sign karte hain). */
export const buildSamlResponseXml = (options: SamlResponseOptions = {}): string => {
    const {
        assertionId = '_assert-1',
        responseId = '_response-1',
        issuer = 'https://idp.example.com',
        notOnOrAfter = '2099-01-01T00:00:00Z',
        sessionNotOnOrAfter,
        email = 'user@example.com',
    } = options;

    const issuerXml = issuer === null ? '' : `<saml:Issuer>${issuer}</saml:Issuer>`;
    const conditions = notOnOrAfter !== null ? `<saml:Conditions NotOnOrAfter="${notOnOrAfter}"/>` : '';
    const authn = sessionNotOnOrAfter
        ? `<saml:AuthnStatement SessionNotOnOrAfter="${sessionNotOnOrAfter}"><saml:AuthnContext/></saml:AuthnStatement>`
        : '';

    return (
        `<samlp:Response ${SAML_NAMESPACES} ID="${responseId}" Version="2.0" IssueInstant="2026-12-17T00:00:00Z">` +
        `<saml:Assertion ID="${assertionId}" IssueInstant="2026-12-17T00:00:00Z">` +
        `${issuerXml}${conditions}` +
        `<saml:Subject><saml:NameID>${email}</saml:NameID></saml:Subject>` +
        `${authn}</saml:Assertion></samlp:Response>`
    );
};

export interface SignSamlOptions {
    /** assertion (default) = signature assertion ke andar; response = poore Response par. */
    target?: 'assertion' | 'response' | 'extensions';
}

/** xml-crypto se XML sign karta hai (RSA-SHA256 + exclusive c14n + enveloped transform). */
export const signSamlXml = (
    xml: string,
    keyPair: SamlTestKeyPair,
    options: SignSamlOptions = {},
): string => {
    const { target = 'assertion' } = options;
    const xpath =
        target === 'assertion'
            ? "//*[local-name(.)='Assertion']"
            : target === 'response'
                ? "//*[local-name(.)='Response']"
                : "//*[local-name(.)='Extensions']";

    const sig = new SignedXml({
        privateKey: keyPair.privateKey,
        signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
        canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
        // KeyInfo optional: verifier configured cert use karta hai, response ka nahi.
        getKeyInfoContent: () => null,
    });
    sig.addReference({
        xpath,
        digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
        transforms: [
            'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
            'http://www.w3.org/2001/10/xml-exc-c14n#',
        ],
    });
    sig.computeSignature(xml, {
        location: { reference: xpath, action: 'append' },
    });
    return sig.getSignedXml();
};

export const encodeSamlResponse = (xml: string): string => Buffer.from(xml, 'utf8').toString('base64');

/** Signed SAMLResponse (default: assertion signed) base64 form me. */
export const signedSamlResponse = (
    keyPair: SamlTestKeyPair,
    options: SamlResponseOptions = {},
    signOptions: SignSamlOptions = {},
): string => encodeSamlResponse(signSamlXml(buildSamlResponseXml(options), keyPair, signOptions));
