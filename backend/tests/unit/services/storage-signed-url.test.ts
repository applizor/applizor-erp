import prisma from '@/prisma/client';
import { StorageService } from '@/services/storage.service';
import { invalidate } from '@/utils/config-cache';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { graphPost } from '@/services/graph.client';

// PM-6 item 7: private files ke liye presigned URL, public/local behaviour fallback.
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
const mockedGetObject = GetObjectCommand as unknown as jest.Mock;
const mockedGetSignedUrl = getSignedUrl as jest.Mock;
const mockedGraphPost = graphPost as jest.Mock;

const s3Config = (suffix: string) => ({
    awsAccessKeyId: `AK-${suffix}`,
    awsSecretAccessKey: `SK-${suffix}`,
    awsRegion: 'us-east-1',
    awsBucketName: 'bucket-1',
});

beforeEach(() => {
    invalidate('');
    mockedS3Client.mockImplementation(() => ({ send: jest.fn() }));
    mockedGetObject.mockImplementation((input: any) => ({ input }));
    mockedGetSignedUrl.mockResolvedValue('https://signed.example/url');
});

describe('StorageService.getSignedFileUrl', () => {
    it('S3 private key ke liye presigned URL expiry ke saath banata hai', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: s3Config('signed1') });

        const url = await StorageService.getSignedFileUrl('company-signed-1/file.pdf', 'company-signed-1', 600);

        expect(url).toBe('https://signed.example/url');
        expect(mockedGetObject).toHaveBeenCalledWith({ Bucket: 'bucket-1', Key: 'company-signed-1/file.pdf' });
        expect(mockedGetSignedUrl).toHaveBeenCalledTimes(1);
        expect(mockedGetSignedUrl.mock.calls[0][2]).toEqual({ expiresIn: 600 });
    });

    it('default expiry 3600 seconds hai', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: s3Config('signed2') });

        await StorageService.getSignedFileUrl('company-signed-2/file.pdf', 'company-signed-2');

        expect(mockedGetSignedUrl.mock.calls[0][2]).toEqual({ expiresIn: 3600 });
    });

    it('local /uploads path public fallback (sign nahi hota)', async () => {
        const url = await StorageService.getSignedFileUrl('/uploads/local.pdf', 'company-1');

        expect(url).toBe('/uploads/local.pdf');
        expect(mockedGetSignedUrl).not.toHaveBeenCalled();
    });

    it('cross-tenant key sign nahi hoti', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: s3Config('signed3') });

        const url = await StorageService.getSignedFileUrl('other-company/file.pdf', 'company-signed-3');

        expect(url).toBe('');
        expect(mockedGetSignedUrl).not.toHaveBeenCalled();
    });

    it('microsoft storage par Graph link fallback hota hai', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: { provider: 'microsoft', driveId: 'drive-1' } });
        mockedGraphPost.mockResolvedValue({ link: { webUrl: 'https://graph.example/file' } });

        const url = await StorageService.getSignedFileUrl('microsoft://folder/file.pdf', 'company-ms');

        expect(url).toBe('https://graph.example/file');
        expect(mockedGetSignedUrl).not.toHaveBeenCalled();
    });
});
