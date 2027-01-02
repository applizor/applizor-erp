import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Readable } from 'stream';
import prisma from '../prisma/client';
import { getCompanyIdFromContext } from '../utils/context';
import { getOrSet, TTL } from '../utils/config-cache';
import { getMicrosoftGraphToken } from './graph-token.service';
import { graphDelete, graphGetBinary, graphPost, graphPut } from './graph.client';

export type StorageProviderName = 's3' | 'microsoft';

export interface StorageProviderSettings {
    provider: StorageProviderName;
    driveId?: string;
    folder?: string;
}

export const MICROSOFT_STORAGE_KEY_PREFIX = 'microsoft://';
export const MICROSOFT_STORAGE_COMPANY_ID_ERROR = 'companyId required for Microsoft storage';

/**
 * Resolve a company's storage provider from `Company.storageConfig`.
 * Missing/unknown provider → 's3' (default, backward compatible).
 */
export const getStorageProvider = async (companyId?: string): Promise<StorageProviderSettings> => {
    const resolvedCompanyId = companyId || getCompanyIdFromContext();
    if (!resolvedCompanyId) return { provider: 's3' };

    const company = await prisma.company.findUnique({
        where: { id: resolvedCompanyId },
        select: { storageConfig: true }
    });

    const config = (company?.storageConfig as Record<string, any>) || {};
    if (config.provider === 'microsoft') {
        return {
            provider: 'microsoft',
            driveId: typeof config.driveId === 'string' && config.driveId.trim() ? config.driveId.trim() : undefined,
            folder: typeof config.folder === 'string' && config.folder.trim() ? config.folder.trim() : undefined,
        };
    }

    return { provider: 's3' };
};

const requireMicrosoftCompanyId = (companyId?: string): string => {
    if (typeof companyId !== 'string' || !companyId.trim()) {
        throw new Error(MICROSOFT_STORAGE_COMPANY_ID_ERROR);
    }
    return companyId;
};

const getMicrosoftDriveRoot = (driveId?: string): string =>
    driveId ? `/drives/${encodeURIComponent(driveId)}` : '/me/drive';

const encodeGraphItemPath = (itemPath: string): string =>
    itemPath.split('/').map((segment) => encodeURIComponent(segment)).join('/');

const buildMicrosoftItemPath = (fileName: string, folder?: string): string => {
    const segments = [folder, fileName]
        .filter((part): part is string => typeof part === 'string' && part.length > 0)
        .join('/')
        .split('/')
        .map((segment) => segment.trim())
        .filter((segment) => segment && segment !== '.' && segment !== '..');

    if (segments.length === 0) {
        throw new Error('File name is required for Microsoft storage');
    }
    return segments.join('/');
};

const parseMicrosoftKey = (fileKey: string): string =>
    fileKey.startsWith(MICROSOFT_STORAGE_KEY_PREFIX)
        ? fileKey.slice(MICROSOFT_STORAGE_KEY_PREFIX.length)
        : fileKey;

const resolveStorageProviderForFile = async (
    companyId: string | undefined,
    fileKey: string
): Promise<StorageProviderSettings> => {
    const settings = await getStorageProvider(companyId);
    // Self-describing key: a microsoft:// key always addresses the Graph drive.
    if (fileKey.startsWith(MICROSOFT_STORAGE_KEY_PREFIX)) {
        return { ...settings, provider: 'microsoft' };
    }
    return settings;
};

const uploadToMicrosoftDrive = async (
    fileBuffer: Buffer,
    fileName: string,
    mimeType: string,
    companyId: string | undefined,
    settings: StorageProviderSettings
): Promise<string> => {
    const resolvedCompanyId = requireMicrosoftCompanyId(companyId);
    const itemPath = buildMicrosoftItemPath(fileName, settings.folder);
    const token = await getMicrosoftGraphToken(resolvedCompanyId);

    try {
        await graphPut(
            `${getMicrosoftDriveRoot(settings.driveId)}/root:/${encodeGraphItemPath(itemPath)}:/content`,
            token,
            fileBuffer,
            mimeType || 'application/octet-stream'
        );
        return `${MICROSOFT_STORAGE_KEY_PREFIX}${itemPath}`;
    } catch (error: any) {
        console.error('[StorageService] Microsoft Graph Upload Error:', error?.message || error);
        throw new Error(`Failed to upload file to Microsoft storage: ${error?.message || 'unknown error'}`);
    }
};


// Perf audit #8: pehle har file-op par naya S3Client banta tha. Same config
// (hash) → same client; bounded LRU-ish map (oldest eviction).
const MAX_S3_CLIENTS = 50;
const s3ClientCache = new Map<string, S3Client>();

const s3ClientKey = (cfg: {
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    endpoint?: string;
}): string =>
    crypto
        .createHash('sha256')
        .update(JSON.stringify([cfg.region, cfg.accessKeyId, cfg.secretAccessKey, cfg.endpoint || '']))
        .digest('hex');

const getMemoizedS3Client = (cfg: {
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    endpoint?: string;
}): S3Client => {
    const key = s3ClientKey(cfg);
    const existing = s3ClientCache.get(key);
    if (existing) {
        s3ClientCache.delete(key); // refresh recency
        s3ClientCache.set(key, existing);
        return existing;
    }

    const client = new S3Client({
        region: cfg.region,
        credentials: {
            accessKeyId: cfg.accessKeyId,
            secretAccessKey: cfg.secretAccessKey,
        },
        endpoint: cfg.endpoint || undefined,
        forcePathStyle: true,
    });

    s3ClientCache.set(key, client);
    while (s3ClientCache.size > MAX_S3_CLIENTS) {
        const oldestKey = s3ClientCache.keys().next().value;
        if (oldestKey === undefined) break;
        s3ClientCache.delete(oldestKey);
    }
    return client;
};

// Resolver to dynamically build S3 client and configurations per tenant
const getS3Config = async (companyId?: string) => {
    // Fallback to AsyncLocalStorage company context if no parameter supplied
    const resolvedCompanyId = companyId || getCompanyIdFromContext();

    if (resolvedCompanyId) {
        // Perf audit #8: storageConfig 60s cache se (settings save par invalidate).
        const company = await getOrSet(`s3-config:${resolvedCompanyId}`, TTL.S3_CONFIG, () =>
            prisma.company.findUnique({
                where: { id: resolvedCompanyId },
                select: { storageConfig: true }
            })
        );

        const config = company?.storageConfig as any;
        if (config && config.awsAccessKeyId && config.awsSecretAccessKey) {
            const endpoint = config.awsEndpoint || `https://s3.${config.awsRegion || 'ap-south-1'}.amazonaws.com`;
            const base = endpoint.replace(/\/$/, '');
            return {
                client: getMemoizedS3Client({
                    region: config.awsRegion || 'ap-south-1',
                    accessKeyId: config.awsAccessKeyId,
                    secretAccessKey: config.awsSecretAccessKey,
                    endpoint: config.awsEndpoint,
                }),
                bucket: config.awsBucketName || 'applizor-erp',
                endpoint: base,
                isCustom: true
            };
        }
    }

    // Default system fallback from environment variables
    const region = process.env.AWS_REGION || 'ap-south-1';
    const bucket = process.env.AWS_BUCKET_NAME || 'applizor-erp';
    const endpoint = process.env.AWS_ENDPOINT || `https://s3.${region}.amazonaws.com`;
    const base = endpoint.replace(/\/$/, '');

    const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

    if (!accessKeyId || !secretAccessKey) {
        throw new Error('S3 storage is not configured. Missing AWS_ACCESS_KEY_ID or AWS_SECRET_ACCESS_KEY in environment.');
    }

    return {
        client: getMemoizedS3Client({
            region,
            accessKeyId,
            secretAccessKey,
            endpoint: process.env.AWS_ENDPOINT,
        }),
        bucket,
        endpoint: base,
        isCustom: false
    };
};

/**
 * Tenant boundary: S3 key current company ke prefix ke andar honi chahiye.
 * Legacy/local static uploads (`/uploads/...`) aur legacy pre-prefix company
 * branding assets (`logos|signatures|letterheads/..._<companyId>_...`) allowed hain.
 */
export const isStorageKeyAllowedForCompany = (key: string, companyId?: string): boolean => {
    if (!key) return false;
    if (/(?:^|[\\/])\.\.(?:$|[\\/])/.test(key)) return false;
    if (key.startsWith('/uploads/') || key.startsWith('uploads/')) return true;
    if (!companyId) return false;
    if (key.startsWith(`${companyId}/`)) return true;

    // Legacy pre-prefix company branding assets uploaded before companyId prefixing
    const escapedCompanyId = companyId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const legacyAssetRe = new RegExp(
        `^(?:logos/logo|signatures/sig|letterheads/(?:letterhead|continuationSheet))_${escapedCompanyId}_[A-Za-z0-9._-]+$`
    );
    return legacyAssetRe.test(key);
};

const readLocalUploadIfSafe = async (key: string): Promise<Buffer | null> => {
    if (!key.startsWith('/uploads/') && !key.startsWith('uploads/')) return null;
    const uploadsRoot = path.resolve(process.cwd(), 'uploads');
    const relative = key.replace(/^\/?uploads\//, '');
    const resolved = path.resolve(uploadsRoot, relative);
    if (resolved !== uploadsRoot && !resolved.startsWith(uploadsRoot + path.sep)) {
        return null;
    }
    try {
        const stat = await fs.promises.stat(resolved);
        if (!stat.isFile()) return null;
        return await fs.promises.readFile(resolved);
    } catch {
        return null;
    }
};

const stripBucketPrefix = (key: string, bucketName: string): string => {
    if (bucketName && key.startsWith(`${bucketName}/`)) {
        return key.substring(bucketName.length + 1);
    }
    return key;
};

export class StorageService {
    /**
     * Extracts the S3 Key from a full URL, or returns the input if already a key.
     */
    static extractKey(fileKeyOrUrl: string, bucketName?: string): string {
        if (!fileKeyOrUrl) return '';
        if (!fileKeyOrUrl.startsWith('http')) return fileKeyOrUrl;

        try {
            const urlObj = new URL(fileKeyOrUrl);
            let keyPath = urlObj.pathname.substring(1); // Remove leading slash

            // If path-style addressing is used, the bucket name might be the first segment
            const bucket = bucketName || process.env.AWS_BUCKET_NAME || 'applizor-erp';
            keyPath = stripBucketPrefix(keyPath, bucket);
            return keyPath;
        } catch {
            return fileKeyOrUrl;
        }
    }

    /**
     * Extract storage key using the tenant's resolved S3 bucket/endpoint config.
     */
    static async extractKeyForCompany(fileKeyOrUrl: string, companyId?: string): Promise<string> {
        if (!fileKeyOrUrl) return '';
        if (!fileKeyOrUrl.startsWith('http')) return fileKeyOrUrl;

        const resolvedCompanyId = companyId || getCompanyIdFromContext();
        try {
            const s3Conf = await getS3Config(resolvedCompanyId);
            const exactPrefix = `${s3Conf.endpoint}/${s3Conf.bucket}/`;
            if (fileKeyOrUrl.startsWith(exactPrefix)) {
                return fileKeyOrUrl.substring(exactPrefix.length).split('?')[0];
            }
            return StorageService.extractKey(fileKeyOrUrl, s3Conf.bucket);
        } catch {
            return StorageService.extractKey(fileKeyOrUrl);
        }
    }

    /**
     * Upload a file to S3 strictly (No local fallback allowed)
     * @param fileBuffer The file content as a Buffer
     * @param fileName The desired filename (including folder path like 'logos/image.png')
     * @param mimeType The file's MIME type
     * @param companyId Optional company ID context
     * @returns The direct static S3 URL
     */
    static async uploadFile(fileBuffer: Buffer, fileName: string, mimeType: string, companyId?: string): Promise<string> {
        const resolvedCompanyId = companyId || getCompanyIdFromContext();
        const storageProvider = await getStorageProvider(resolvedCompanyId);

        if (storageProvider.provider === 'microsoft') {
            return uploadToMicrosoftDrive(fileBuffer, fileName, mimeType, resolvedCompanyId, storageProvider);
        }

        // Enforce prefix segregation inside the bucket
        const s3Conf = await getS3Config(resolvedCompanyId);
        const prefixName = resolvedCompanyId ? `${resolvedCompanyId}/${fileName}` : fileName;

        try {
            const parallelUploads3 = new Upload({
                client: s3Conf.client,
                params: {
                    Bucket: s3Conf.bucket,
                    Key: prefixName,
                    Body: fileBuffer,
                    ContentType: mimeType,
                },
            });

            await parallelUploads3.done();
            // Return the direct static S3 URL format
            return `${s3Conf.endpoint}/${s3Conf.bucket}/${prefixName}`;
        } catch (error: any) {
            console.error('[StorageService] S3 Upload Error:', error);
            throw new Error(`Failed to upload file to S3: ${error.message}`);
        }
    }

    /**
     * Delete a file from S3
     */
    static async deleteFile(fileKey: string, companyId?: string): Promise<void> {
        if (!fileKey) return;

        const resolvedCompanyId = companyId || getCompanyIdFromContext();
        const storageProvider = await resolveStorageProviderForFile(resolvedCompanyId, fileKey);

        if (storageProvider.provider === 'microsoft') {
            const resolved = requireMicrosoftCompanyId(resolvedCompanyId);
            const itemPath = parseMicrosoftKey(fileKey);
            const token = await getMicrosoftGraphToken(resolved);

            try {
                await graphDelete(
                    `${getMicrosoftDriveRoot(storageProvider.driveId)}/root:/${encodeGraphItemPath(itemPath)}`,
                    token
                );
            } catch (error: any) {
                console.error('[StorageService] Microsoft Graph Delete Error:', error?.message || error);
            }
            return;
        }

        const s3Conf = await getS3Config(resolvedCompanyId);

        try {
            const key = StorageService.extractKey(fileKey, s3Conf.bucket);
            const command = new DeleteObjectCommand({
                Bucket: s3Conf.bucket,
                Key: key,
            });
            await s3Conf.client.send(command);
        } catch (error) {
            console.error('[StorageService] S3 Delete Error:', error);
        }
    }

    /**
     * Get a file's buffer (used for PDF generation or internal processing)
     */
    static async getFileBuffer(fileKey: string, companyId?: string): Promise<Buffer | null> {
        if (!fileKey) return null;

        const resolvedCompanyId = companyId || getCompanyIdFromContext();
        const storageProvider = await resolveStorageProviderForFile(resolvedCompanyId, fileKey);

        if (storageProvider.provider === 'microsoft') {
            const resolved = requireMicrosoftCompanyId(resolvedCompanyId);
            const itemPath = parseMicrosoftKey(fileKey);
            const token = await getMicrosoftGraphToken(resolved);

            try {
                const data = await graphGetBinary<ArrayBuffer | Buffer>(
                    `${getMicrosoftDriveRoot(storageProvider.driveId)}/root:/${encodeGraphItemPath(itemPath)}:/content`,
                    token,
                    'arraybuffer'
                );
                return Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
            } catch (error: any) {
                console.error('[StorageService] Microsoft Graph Get Error:', error?.message || error);
                return null;
            }
        }

        const prelimKey = StorageService.extractKey(fileKey);
        const isLocalUploadPath =
            fileKey.startsWith('/uploads/') ||
            fileKey.startsWith('uploads/') ||
            prelimKey.startsWith('/uploads/') ||
            prelimKey.startsWith('uploads/');
        let s3Conf: Awaited<ReturnType<typeof getS3Config>> | null = null;
        try {
            s3Conf = await getS3Config(resolvedCompanyId);
        } catch (configError) {
            if (isLocalUploadPath) {
                return readLocalUploadIfSafe(prelimKey);
            }
            throw configError;
        }

        const exactPrefix = `${s3Conf.endpoint}/${s3Conf.bucket}/`;
        const extractedKey = fileKey.startsWith(exactPrefix)
            ? fileKey.substring(exactPrefix.length).split('?')[0]
            : StorageService.extractKey(fileKey, s3Conf.bucket);
        const key = stripBucketPrefix(extractedKey, s3Conf.bucket);
        // Cross-tenant read band: sirf current company ke prefix ki key.
        if (!isStorageKeyAllowedForCompany(key, resolvedCompanyId)) {
            console.warn(`[StorageService] Blocked read outside company prefix: ${key}`);
            return null;
        }

        try {
            const command = new GetObjectCommand({
                Bucket: s3Conf.bucket,
                Key: key,
            });
            const response = await s3Conf.client.send(command);
            const stream = response.Body as Readable;

            return await new Promise((resolve, reject) => {
                const chunks: any[] = [];
                stream.on('data', (chunk) => chunks.push(chunk));
                stream.on('error', reject);
                stream.on('end', () => resolve(Buffer.concat(chunks)));
            });
        } catch (error) {
            const localFallback = await readLocalUploadIfSafe(key);
            if (localFallback) return localFallback;
            console.error('[StorageService] S3 Get Error:', error);
            return null;
        }
    }

    /**
     * Get a readable stream for a file (used for piping downloads directly to frontend)
     */
    static async getFileStream(fileKey: string, companyId?: string): Promise<Readable | null> {
        if (!fileKey) return null;

        const resolvedCompanyId = companyId || getCompanyIdFromContext();
        const storageProvider = await resolveStorageProviderForFile(resolvedCompanyId, fileKey);

        if (storageProvider.provider === 'microsoft') {
            const resolved = requireMicrosoftCompanyId(resolvedCompanyId);
            const itemPath = parseMicrosoftKey(fileKey);
            const token = await getMicrosoftGraphToken(resolved);

            try {
                const stream = await graphGetBinary<Readable>(
                    `${getMicrosoftDriveRoot(storageProvider.driveId)}/root:/${encodeGraphItemPath(itemPath)}:/content`,
                    token,
                    'stream'
                );
                return stream;
            } catch (error: any) {
                console.error('[StorageService] Microsoft Graph Stream Error:', error?.message || error);
                return null;
            }
        }

        const s3Conf = await getS3Config(resolvedCompanyId);

        try {
            const key = StorageService.extractKey(fileKey, s3Conf.bucket);
            if (!isStorageKeyAllowedForCompany(key, resolvedCompanyId)) {
                console.error(`[StorageService] Blocked cross-tenant stream access: key=${key} company=${resolvedCompanyId}`);
                return null;
            }
            const command = new GetObjectCommand({
                Bucket: s3Conf.bucket,
                Key: key,
            });
            const response = await s3Conf.client.send(command);
            return response.Body as Readable;
        } catch (error) {
            console.error('[StorageService] S3 Stream Error:', error);
            return null;
        }
    }

    /**
     * Get a direct static URL for a file
     */
    static async getFileUrl(fileKey: string, companyId?: string): Promise<string> {
        if (!fileKey) return '';
        if (fileKey.startsWith('http')) return fileKey;
        if (fileKey.startsWith('/uploads/')) return fileKey;

        const resolvedCompanyId = companyId || getCompanyIdFromContext();
        const storageProvider = await resolveStorageProviderForFile(resolvedCompanyId, fileKey);

        if (storageProvider.provider === 'microsoft') {
            const resolved = requireMicrosoftCompanyId(resolvedCompanyId);
            const itemPath = parseMicrosoftKey(fileKey);
            const token = await getMicrosoftGraphToken(resolved);
            const response = await graphPost<{ link?: { webUrl?: string } }>(
                `${getMicrosoftDriveRoot(storageProvider.driveId)}/root:/${encodeGraphItemPath(itemPath)}:/createLink`,
                token,
                { type: 'view' }
            );
            return response?.link?.webUrl || '';
        }

        const s3Conf = await getS3Config(resolvedCompanyId);

        // Return direct static S3 URL format
        return `${s3Conf.endpoint}/${s3Conf.bucket}/${fileKey}`;
    }

    /**
     * Private file ke liye short-lived presigned URL (default 1 hour).
     * Public/local paths (http, /uploads) aur Microsoft storage par provider ka
     * normal URL fallback hota hai. Cross-tenant key kabhi sign nahi hoti.
     */
    static async getSignedFileUrl(fileKey: string, companyId?: string, expiresIn = 3600): Promise<string> {
        if (!fileKey) return '';
        if (fileKey.startsWith('/uploads/') || fileKey.startsWith('uploads/')) return fileKey;

        const resolvedCompanyId = companyId || getCompanyIdFromContext();
        const storageProvider = await resolveStorageProviderForFile(resolvedCompanyId, fileKey);

        if (storageProvider.provider === 'microsoft') {
            // Graph drive objects presign nahi hote — provider ka share link fallback.
            return this.getFileUrl(fileKey, resolvedCompanyId);
        }

        const s3Conf = await getS3Config(resolvedCompanyId);
        const key = StorageService.extractKey(fileKey, s3Conf.bucket);

        // Tenant boundary: sirf current company ke prefix ki key sign hoti hai.
        if (!isStorageKeyAllowedForCompany(key, resolvedCompanyId)) {
            console.warn(`[StorageService] Blocked signed URL outside company prefix: ${key}`);
            return '';
        }

        // S3 presigned URL max 7 days; invalid/0 values default 1 hour.
        const requested = Number(expiresIn);
        const ttl = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), 604800) : 3600;

        const command = new GetObjectCommand({
            Bucket: s3Conf.bucket,
            Key: key,
        });
        // @aws-sdk packages ke nested @smithy/types versions type mismatch de dete hain.
        return getSignedUrl(s3Conf.client as any, command, { expiresIn: ttl });
    }
}
