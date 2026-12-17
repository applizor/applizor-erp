import prisma from '@/prisma/client';
import { saveEmailConfig, saveStorageConfig } from '@/controllers/settings.controller';
import { getOrSet } from '@/utils/config-cache';

// Settings save ke baad config-cache invalidate hona chahiye, warna 60s tak
// purani email/S3 config serve hoti rahegi.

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

const companyFindUnique = prisma.company.findUnique as unknown as jest.Mock;
const companyUpdate = prisma.company.update as unknown as jest.Mock;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    companyUpdate.mockResolvedValue({});
});

describe('settings save par config-cache invalidate', () => {
    it('saveEmailConfig email-config cache clear karta hai', async () => {
        const loader = jest.fn().mockResolvedValue({ emailConfig: { default: {} } });
        await getOrSet('email-config:company-cache-1', 60_000, loader);
        await getOrSet('email-config:company-cache-1', 60_000, loader);
        expect(loader).toHaveBeenCalledTimes(1);

        companyFindUnique.mockResolvedValue({ emailConfig: { default: {} } });
        const res = mockRes();
        await saveEmailConfig(
            { user: { companyId: 'company-cache-1' }, body: { default: {} } } as any,
            res
        );

        await getOrSet('email-config:company-cache-1', 60_000, loader);
        expect(loader).toHaveBeenCalledTimes(2);
        expect(res.json).toHaveBeenCalledWith({ success: true });
    });

    it('saveStorageConfig s3-config cache clear karta hai', async () => {
        const loader = jest.fn().mockResolvedValue({ storageConfig: {} });
        await getOrSet('s3-config:company-cache-2', 60_000, loader);
        await getOrSet('s3-config:company-cache-2', 60_000, loader);
        expect(loader).toHaveBeenCalledTimes(1);

        companyFindUnique.mockResolvedValue({ storageConfig: {} });
        const res = mockRes();
        await saveStorageConfig(
            { user: { companyId: 'company-cache-2' }, body: { provider: 's3' } } as any,
            res
        );

        await getOrSet('s3-config:company-cache-2', 60_000, loader);
        expect(loader).toHaveBeenCalledTimes(2);
        expect(res.json).toHaveBeenCalledWith({ success: true });
    });
});
