import prisma from '@/prisma/client';
import { getMicrosoftGraphToken } from '@/services/graph-token.service';
import { graphGet } from '@/services/graph.client';
import {
    getStorageConfig,
    saveStorageConfig,
    testStorageConfig,
} from '@/controllers/settings.controller';
import { S3Client } from '@aws-sdk/client-s3';

// Wave 3B (Microsoft 365): settings storage handlers provider-aware
// (s3 | microsoft), masked secrets preserved, Microsoft connection test Graph se.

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
jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn(),
    PutObjectCommand: jest.fn(),
    DeleteObjectCommand: jest.fn(),
}));

const companyFindUnique = prisma.company.findUnique as jest.Mock;
const companyUpdate = prisma.company.update as jest.Mock;
const mockedGraphToken = getMicrosoftGraphToken as jest.Mock;
const mockedGraphGet = graphGet as jest.Mock;
const mockedS3Client = S3Client as unknown as jest.Mock;

const s3Send = jest.fn();

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    companyUpdate.mockResolvedValue({});
    mockedS3Client.mockImplementation(() => ({ send: s3Send }));
});

describe('getStorageConfig', () => {
    it('provider + graph fields return karta hai aur secret masked rehta hai', async () => {
        companyFindUnique.mockResolvedValue({
            storageConfig: {
                provider: 'microsoft',
                driveId: 'drive-1',
                folder: 'ERP/docs',
                awsBucketName: 'bucket',
                awsSecretAccessKey: 'stored-secret',
            },
        });
        const res = mockRes();

        await getStorageConfig({ user: { companyId: 'company-1' } } as any, res);

        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'microsoft',
                driveId: 'drive-1',
                folder: 'ERP/docs',
                awsBucketName: 'bucket',
                awsSecretAccessKey: '************',
            })
        );
    });
});

describe('saveStorageConfig', () => {
    it("provider 'microsoft' + driveId/folder save karta hai aur masked secret preserve karta hai", async () => {
        companyFindUnique.mockResolvedValue({
            storageConfig: { provider: 's3', awsSecretAccessKey: 'stored-secret', awsBucketName: 'old-bucket' },
        });
        const res = mockRes();

        await saveStorageConfig(
            {
                user: { companyId: 'company-1' },
                body: {
                    provider: 'microsoft',
                    driveId: 'drive-1',
                    folder: 'ERP/docs',
                    awsSecretAccessKey: '************',
                },
            } as any,
            res
        );

        expect(companyUpdate).toHaveBeenCalledWith({
            where: { id: 'company-1' },
            data: {
                storageConfig: expect.objectContaining({
                    provider: 'microsoft',
                    driveId: 'drive-1',
                    folder: 'ERP/docs',
                    awsSecretAccessKey: 'stored-secret',
                }),
            },
        });
        expect(res.json).toHaveBeenCalledWith({ success: true });
    });

    it('invalid provider par 400 aur update nahi', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: {} });
        const res = mockRes();

        await saveStorageConfig(
            { user: { companyId: 'company-1' }, body: { provider: 'dropbox' } } as any,
            res
        );

        expect(res.status).toHaveBeenCalledWith(400);
        expect(companyUpdate).not.toHaveBeenCalled();
    });
});

describe('testStorageConfig', () => {
    it('Microsoft provider par Graph token se /me/drive test karta hai', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: { provider: 'microsoft' } });
        mockedGraphToken.mockResolvedValue('graph-token');
        mockedGraphGet.mockResolvedValue({ id: 'drive' });
        const res = mockRes();

        await testStorageConfig({ user: { companyId: 'company-1' }, body: { provider: 'microsoft' } } as any, res);

        expect(mockedGraphToken).toHaveBeenCalledWith('company-1');
        expect(mockedGraphGet).toHaveBeenCalledWith('/me/drive', 'graph-token');
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({ success: true, message: expect.stringContaining('Microsoft 365') })
        );
    });

    it('Microsoft token error par 400 with details (no leak)', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: { provider: 'microsoft' } });
        mockedGraphToken.mockRejectedValue(new Error('Microsoft 365 is not connected for this company'));
        const res = mockRes();

        await testStorageConfig({ user: { companyId: 'company-1' }, body: { provider: 'microsoft' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                error: expect.stringContaining('Microsoft 365'),
                details: 'Microsoft 365 is not connected for this company',
            })
        );
    });

    it('S3 provider par existing Put/Delete test chalta hai', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: { provider: 's3' } });
        s3Send.mockResolvedValue({});
        const res = mockRes();

        await testStorageConfig(
            {
                user: { companyId: 'company-1' },
                body: {
                    provider: 's3',
                    awsAccessKeyId: 'AK',
                    awsSecretAccessKey: 'SK',
                    awsBucketName: 'bucket',
                    awsRegion: 'us-east-1',
                },
            } as any,
            res
        );

        expect(s3Send).toHaveBeenCalledTimes(2);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({ success: true, message: expect.stringContaining('S3') })
        );
    });

    it('S3 masked secret existing config se leta hai', async () => {
        companyFindUnique.mockResolvedValue({
            storageConfig: { provider: 's3', awsSecretAccessKey: 'stored-secret' },
        });
        s3Send.mockResolvedValue({});
        const res = mockRes();

        await testStorageConfig(
            {
                user: { companyId: 'company-1' },
                body: {
                    awsAccessKeyId: 'AK',
                    awsSecretAccessKey: '************',
                    awsBucketName: 'bucket',
                },
            } as any,
            res
        );

        expect(mockedS3Client).toHaveBeenCalledWith(
            expect.objectContaining({
                credentials: expect.objectContaining({ accessKeyId: 'AK', secretAccessKey: 'stored-secret' }),
            })
        );
        expect(s3Send).toHaveBeenCalledTimes(2);
    });
});
