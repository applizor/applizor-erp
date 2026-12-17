import prisma from '@/prisma/client';
import { StorageService } from '@/services/storage.service';
import { invalidate } from '@/utils/config-cache';
import { S3Client } from '@aws-sdk/client-s3';

// Perf audit #8: per-file-op naya S3Client + company query. Ab company fetch
// 60s cache se, aur same config → same S3Client instance (config-hash memo).

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { company: { findUnique: jest.fn() } },
}));
jest.mock('@/services/graph-token.service', () => ({ getMicrosoftGraphToken: jest.fn() }));
jest.mock('@/services/graph.client', () => ({
    graphDelete: jest.fn(),
    graphGetBinary: jest.fn(),
    graphPost: jest.fn(),
    graphPut: jest.fn(),
}));
jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn(),
    PutObjectCommand: jest.fn(),
    DeleteObjectCommand: jest.fn(),
    GetObjectCommand: jest.fn(),
}));
jest.mock('@aws-sdk/lib-storage', () => ({ Upload: jest.fn() }));
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn() }));

const companyFindUnique = prisma.company.findUnique as unknown as jest.Mock;
const mockedS3Client = S3Client as unknown as jest.Mock;

// Har test apna unique config use karta hai: S3Client memo module-level hai.
const storageConfig = (suffix: string) => ({
    awsAccessKeyId: `AK-${suffix}`,
    awsSecretAccessKey: `SK-${suffix}`,
    awsRegion: 'us-east-1',
    awsBucketName: 'bucket-1',
});

beforeEach(() => {
    invalidate('');
    mockedS3Client.mockImplementation(() => ({ send: jest.fn() }));
});

describe('storage S3 config caching', () => {
    it('same company/config: company fetch cached aur same S3Client reuse', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: storageConfig('t1') });

        const url1 = await StorageService.getFileUrl('file.pdf', 'company-s3-cache-1');
        const url2 = await StorageService.getFileUrl('file.pdf', 'company-s3-cache-1');

        expect(url2).toBe(url1);
        expect(mockedS3Client).toHaveBeenCalledTimes(1);
        // 2 ops: har op getStorageProvider se 1 read + getS3Config sirf pehli baar = 3.
        expect(companyFindUnique).toHaveBeenCalledTimes(3);
    });

    it('invalidate ke baad getS3Config refetch karta hai, client phir bhi memoized', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: storageConfig('t2') });

        await StorageService.getFileUrl('file.pdf', 'company-s3-cache-2');
        invalidate('s3-config:company-s3-cache-2');
        await StorageService.getFileUrl('file.pdf', 'company-s3-cache-2');

        // 2 ops × provider read + 2 config reads (cache invalidate hui thi).
        expect(companyFindUnique).toHaveBeenCalledTimes(4);
        expect(mockedS3Client).toHaveBeenCalledTimes(1);
    });

    it('config badalne par naya S3Client banta hai', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: storageConfig('t3-old') });
        await StorageService.getFileUrl('file.pdf', 'company-s3-cache-3');

        companyFindUnique.mockResolvedValue({ storageConfig: storageConfig('t3-new') });
        invalidate('s3-config:company-s3-cache-3');
        await StorageService.getFileUrl('file.pdf', 'company-s3-cache-3');

        expect(mockedS3Client).toHaveBeenCalledTimes(2);
    });
});
