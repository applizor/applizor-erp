import prisma from '@/prisma/client';
import { saveEmailConfig } from '@/controllers/settings.controller';

// PM-6 item 5: email config partial save deep-merge ho, omitted departments/fields preserve.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { company: { findUnique: jest.fn(), update: jest.fn() } },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/email.service', () => ({ sendEmailDirect: jest.fn(), resolveEmailConfig: jest.fn() }));
jest.mock('@/middleware/enforcePlanLimit', () => ({ getPlanFeatures: jest.fn() }));
jest.mock('@/utils/oauth-state', () => ({ signOAuthState: jest.fn(), verifyOAuthState: jest.fn() }));
jest.mock('@/utils/crypto.util', () => ({ decryptPII: jest.fn(), encryptPII: jest.fn() }));
jest.mock('@/services/graph-token.service', () => ({ getMicrosoftGraphToken: jest.fn() }));
jest.mock('@/services/graph.client', () => ({ graphGet: jest.fn() }));
jest.mock('@aws-sdk/client-s3', () => ({ S3Client: jest.fn(), PutObjectCommand: jest.fn(), DeleteObjectCommand: jest.fn() }));

const companyFindUnique = prisma.company.findUnique as jest.Mock;
const companyUpdate = prisma.company.update as jest.Mock;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const existingConfig = {
    default: { provider: 'smtp', smtpHost: 'smtp.old.com', smtpPass: 'default-secret', fromName: 'Old Name' },
    departments: {
        accounts: { smtpHost: 'accounts.old.com', smtpPass: 'accounts-secret' },
        hr: { smtpHost: 'hr.old.com', smtpPass: 'hr-secret' },
    },
};

const savedConfig = () => (companyUpdate as jest.Mock).mock.calls[0][0].data.emailConfig;

beforeEach(() => {
    companyFindUnique.mockResolvedValue({ emailConfig: existingConfig });
    companyUpdate.mockResolvedValue({});
});

describe('saveEmailConfig deep merge', () => {
    it('sirf ek department bhejo to baaki departments preserve rehte hain', async () => {
        const res = mockRes();
        await saveEmailConfig(
            {
                user: { companyId: 'company-1' },
                body: { departments: { accounts: { smtpHost: 'accounts.new.com' } } },
            } as any,
            res
        );

        const config = savedConfig();
        expect(config.departments.accounts.smtpHost).toBe('accounts.new.com');
        expect(config.departments.accounts.smtpPass).toBe('accounts-secret');
        expect(config.departments.hr).toEqual({ smtpHost: 'hr.old.com', smtpPass: 'hr-secret' });
        expect(config.default).toEqual(existingConfig.default);
    });

    it('partial default bhejo to baaki default fields preserve hote hain', async () => {
        const res = mockRes();
        await saveEmailConfig(
            { user: { companyId: 'company-1' }, body: { default: { fromName: 'New Name' } } } as any,
            res
        );

        const config = savedConfig();
        expect(config.default.fromName).toBe('New Name');
        expect(config.default.smtpHost).toBe('smtp.old.com');
        expect(config.default.provider).toBe('smtp');
        expect(config.departments).toEqual(existingConfig.departments);
    });

    it('masked secret incoming ho to existing secret preserve hota hai', async () => {
        const res = mockRes();
        await saveEmailConfig(
            {
                user: { companyId: 'company-1' },
                body: { default: { smtpPass: '************', smtpHost: 'smtp.new.com' } },
            } as any,
            res
        );

        const config = savedConfig();
        expect(config.default.smtpPass).toBe('default-secret');
        expect(config.default.smtpHost).toBe('smtp.new.com');
    });

    it('__proto__ / constructor / prototype keys merge nahi hote (prototype pollution guard)', async () => {
        const res = mockRes();
        await saveEmailConfig(
            {
                user: { companyId: 'company-1' },
                body: JSON.parse('{"default":{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"smtpHost":"smtp.new.com"}}'),
            } as any,
            res
        );

        const config = savedConfig();
        expect(config.default.smtpHost).toBe('smtp.new.com');
        expect((config.default as any).polluted).toBeUndefined();
        expect((config.default as any).constructor.prototype.polluted2).toBeUndefined();
        expect(({} as any).polluted).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(config.default, '__proto__')).toBe(false);
    });
});
