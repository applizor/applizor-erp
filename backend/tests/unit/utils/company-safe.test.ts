import { stripCompanySecrets, stripClientPassword, sanitizeCompanyIn } from '@/utils/company-safe';

// T2 (Phase A): Company config secrets aur Client password hashes API responses me kabhi nahi jane chahiye.
const company = {
    id: 'c1', name: 'Acme', logo: 'logo.png', currency: 'INR',
    emailConfig: { default: { smtpPass: 'x' } },
    paymentConfig: { razorpayKeySecret: 'y' },
    storageConfig: { awsSecretAccessKey: 'z' },
    ssoConfig: { restrictToDomains: ['acme.com'] },
    integrationsConfig: { microsoft: { accessToken: 'enc:aa', refreshToken: 'enc:bb' } },
};

describe('stripCompanySecrets', () => {
    it('charo config JSON keys hata deta hai, baaki fields rehte hain', () => {
        const out = stripCompanySecrets(company);
        expect(out).toMatchObject({ id: 'c1', name: 'Acme', currency: 'INR' });
        expect((out as any).emailConfig).toBeUndefined();
        expect((out as any).paymentConfig).toBeUndefined();
        expect((out as any).storageConfig).toBeUndefined();
        expect((out as any).ssoConfig).toBeUndefined();
        expect((out as any).integrationsConfig).toBeUndefined();
    });

    it('original object mutate nahi hota', () => {
        stripCompanySecrets(company);
        expect((company as any).emailConfig).toBeDefined();
    });

    it('null/undefined/non-object par waisa ka waisa return', () => {
        expect(stripCompanySecrets(null)).toBeNull();
        expect(stripCompanySecrets(undefined)).toBeUndefined();
        expect(stripCompanySecrets('str' as any)).toBe('str');
    });
});

describe('stripClientPassword', () => {
    it('password hash hata deta hai', () => {
        const client = { id: 'cl1', name: 'Client', password: '$2a$10$hash', portalAccess: true };
        const out = stripClientPassword(client);
        expect((out as any).password).toBeUndefined();
        expect(out).toMatchObject({ id: 'cl1', portalAccess: true });
        expect((client as any).password).toBeDefined();
    });
});

describe('sanitizeCompanyIn', () => {
    it('nested company/client objects par bhi kaam karta hai', () => {
        const payload = { id: 'inv1', company: { ...company }, client: { id: 'cl1', password: 'hash' } };
        const out: any = sanitizeCompanyIn(payload);
        expect(out.company.emailConfig).toBeUndefined();
        expect(out.client.password).toBeUndefined();
        expect(out.company.name).toBe('Acme');
    });

    it('array payload par har item sanitize hota hai', () => {
        const out: any[] = sanitizeCompanyIn([{ company }, { company }]);
        expect(out[0].company.paymentConfig).toBeUndefined();
        expect(out[1].company.storageConfig).toBeUndefined();
    });
});
