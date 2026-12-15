import axios from 'axios';
import { Readable } from 'stream';
import prisma from '@/prisma/client';
import { getMicrosoftGraphToken } from '@/services/graph-token.service';
import { getStorageProvider, StorageService } from '@/services/storage.service';
import { S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

// Wave 3B (Microsoft 365): StorageService provider abstraction (s3 | microsoft).
// Microsoft provider OneDrive/SharePoint par Graph drive paths se kaam karta hai;
// S3 path bilkul unchanged rehta hai.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { company: { findUnique: jest.fn() } },
}));
jest.mock('@/services/graph-token.service', () => ({ getMicrosoftGraphToken: jest.fn() }));
jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn(),
    PutObjectCommand: jest.fn(),
    DeleteObjectCommand: jest.fn(),
    GetObjectCommand: jest.fn(),
}));
jest.mock('@aws-sdk/lib-storage', () => ({ Upload: jest.fn() }));
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn() }));
jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const companyFindUnique = prisma.company.findUnique as jest.Mock;
const mockedGraphToken = getMicrosoftGraphToken as jest.Mock;
const mockedS3Client = S3Client as unknown as jest.Mock;
const mockedUpload = Upload as unknown as jest.Mock;

const s3Send = jest.fn();
const uploadDone = jest.fn();

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

beforeEach(() => {
    (mockedAxios.request as jest.Mock).mockResolvedValue({ data: {} });
    mockedS3Client.mockImplementation(() => ({ send: s3Send }));
    mockedUpload.mockImplementation(() => ({ done: uploadDone }));
    uploadDone.mockResolvedValue({});
});

describe('getStorageProvider', () => {
    it('companyId ke bina default s3 hai aur koi DB query nahi karta', async () => {
        await expect(getStorageProvider()).resolves.toEqual({ provider: 's3' });
        expect(companyFindUnique).not.toHaveBeenCalled();
    });

    it('storageConfig missing ho to s3 default', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: null });
        await expect(getStorageProvider('company-1')).resolves.toEqual({ provider: 's3' });
    });

    it('unknown provider value par s3 default (backward compatible)', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: { provider: 'azure' } });
        await expect(getStorageProvider('company-1')).resolves.toEqual({ provider: 's3' });
    });

    it("provider 'microsoft' par driveId/folder graph settings return karta hai", async () => {
        companyFindUnique.mockResolvedValue({
            storageConfig: { provider: 'microsoft', driveId: 'drive-1', folder: 'docs' },
        });
        await expect(getStorageProvider('company-1')).resolves.toEqual({
            provider: 'microsoft',
            driveId: 'drive-1',
            folder: 'docs',
        });
        expect(companyFindUnique).toHaveBeenCalledWith({
            where: { id: 'company-1' },
            select: { storageConfig: true },
        });
    });
});

describe('Microsoft storage provider', () => {
    beforeEach(() => {
        companyFindUnique.mockResolvedValue({
            storageConfig: { provider: 'microsoft', driveId: 'drive-1', folder: 'docs' },
        });
        mockedGraphToken.mockResolvedValue('graph-token');
    });

    it('uploadFile Graph token leta hai aur /drives/{driveId}/root:/{folder+name}:/content par PUT karta hai', async () => {
        const buffer = Buffer.from('pdf-content');

        const key = await StorageService.uploadFile(buffer, 'invoices/a.pdf', 'application/pdf', 'company-1');

        expect(mockedGraphToken).toHaveBeenCalledWith('company-1');
        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'PUT',
                url: `${GRAPH_BASE}/drives/drive-1/root:/docs/invoices/a.pdf:/content`,
                data: buffer,
                headers: expect.objectContaining({
                    Authorization: 'Bearer graph-token',
                    'Content-Type': 'application/pdf',
                }),
                timeout: 15000,
            })
        );
        expect(key).toBe('microsoft://docs/invoices/a.pdf');
    });

    it('driveId na ho to /me/drive use hota hai aur path segments encode hote hain', async () => {
        companyFindUnique.mockResolvedValue({ storageConfig: { provider: 'microsoft' } });

        await StorageService.uploadFile(Buffer.from('x'), 'my file.pdf', 'application/pdf', 'company-1');

        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'PUT',
                url: `${GRAPH_BASE}/me/drive/root:/my%20file.pdf:/content`,
            })
        );
    });

    it('getFileBuffer same path se GET karke buffer return karta hai', async () => {
        (mockedAxios.request as jest.Mock).mockResolvedValue({ data: Buffer.from('downloaded') });

        const result = await StorageService.getFileBuffer('microsoft://docs/a.pdf', 'company-1');

        expect(result?.toString()).toBe('downloaded');
        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'GET',
                url: `${GRAPH_BASE}/drives/drive-1/root:/docs/a.pdf:/content`,
                headers: expect.objectContaining({ Authorization: 'Bearer graph-token' }),
                responseType: 'arraybuffer',
            })
        );
    });

    it('getFileStream same path se stream return karta hai', async () => {
        const stream = Readable.from(['chunk']);
        (mockedAxios.request as jest.Mock).mockResolvedValue({ data: stream });

        const result = await StorageService.getFileStream('microsoft://docs/a.pdf', 'company-1');

        expect(result).toBe(stream);
        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'GET',
                url: `${GRAPH_BASE}/drives/drive-1/root:/docs/a.pdf:/content`,
                responseType: 'stream',
            })
        );
    });

    it('getFileBuffer Graph error par null return karta hai', async () => {
        (mockedAxios.request as jest.Mock).mockRejectedValue({
            response: { status: 404, data: { error: { code: 'itemNotFound', message: 'Item not found' } } },
        });

        await expect(StorageService.getFileBuffer('microsoft://docs/missing.pdf', 'company-1')).resolves.toBeNull();
    });

    it('deleteFile item path par DELETE karta hai', async () => {
        (mockedAxios.request as jest.Mock).mockResolvedValue({ data: undefined });

        await StorageService.deleteFile('microsoft://docs/a.pdf', 'company-1');

        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'DELETE',
                url: `${GRAPH_BASE}/drives/drive-1/root:/docs/a.pdf`,
                headers: expect.objectContaining({ Authorization: 'Bearer graph-token' }),
            })
        );
    });

    it('getFileUrl createLink (view) POST karke webUrl return karta hai', async () => {
        (mockedAxios.request as jest.Mock).mockResolvedValue({
            data: { link: { type: 'view', webUrl: 'https://contoso.sharepoint.com/docs/a.pdf' } },
        });

        const url = await StorageService.getFileUrl('microsoft://docs/a.pdf', 'company-1');

        expect(url).toBe('https://contoso.sharepoint.com/docs/a.pdf');
        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'POST',
                url: `${GRAPH_BASE}/drives/drive-1/root:/docs/a.pdf:/createLink`,
                data: { type: 'view' },
            })
        );
    });

    it('getFileUrl stored http webUrl ko bina Graph call ke return karta hai', async () => {
        const stored = 'https://contoso.sharepoint.com/stored/a.pdf';
        await expect(StorageService.getFileUrl(stored, 'company-1')).resolves.toBe(stored);
        expect(mockedAxios.request).not.toHaveBeenCalled();
    });

    it('companyId missing par clear error deta hai (Microsoft key)', async () => {
        await expect(StorageService.getFileBuffer('microsoft://docs/a.pdf')).rejects.toThrow(
            'companyId required for Microsoft storage'
        );
        expect(mockedGraphToken).not.toHaveBeenCalled();
        expect(mockedAxios.request).not.toHaveBeenCalled();
    });
});

describe('S3 provider unchanged', () => {
    it('s3 config par upload pehle jaisa S3 client use karta hai, Graph nahi', async () => {
        companyFindUnique.mockResolvedValue({
            storageConfig: {
                awsAccessKeyId: 'AK',
                awsSecretAccessKey: 'SK',
                awsBucketName: 'bucket',
                awsRegion: 'us-east-1',
            },
        });

        const url = await StorageService.uploadFile(Buffer.from('x'), 'file.txt', 'text/plain', 'company-1');

        expect(url).toBe('https://s3.us-east-1.amazonaws.com/bucket/company-1/file.txt');
        expect(mockedUpload).toHaveBeenCalledWith(
            expect.objectContaining({
                params: expect.objectContaining({
                    Bucket: 'bucket',
                    Key: 'company-1/file.txt',
                    ContentType: 'text/plain',
                }),
            })
        );
        expect(mockedGraphToken).not.toHaveBeenCalled();
        expect(mockedAxios.request).not.toHaveBeenCalled();
    });
});
