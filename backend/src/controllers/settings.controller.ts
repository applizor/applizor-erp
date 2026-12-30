import { Request, Response } from 'express';
import axios from 'axios';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { StorageService } from '../services/storage.service';
import {
    extractVerifiedMicrosoftTenantId,
    getMicrosoftGraphToken,
    getAppOnlyMicrosoftGraphToken,
    invalidateAppOnlyTokenCache,
    isGenericMicrosoftTenant,
    resolveMicrosoftOAuthApp,
} from '../services/graph-token.service';
import { graphGet } from '../services/graph.client';
import { sendEmailDirect, resolveEmailConfig } from '../services/email.service';
import { getPlanFeatures as fetchPlanFeatures } from '../middleware/enforcePlanLimit';
import { signOAuthState, verifyOAuthState } from '../utils/oauth-state';
import { decryptPII, encryptPII } from '../utils/crypto.util';
import { invalidate } from '../utils/config-cache';
import {
    getBackendBaseUrl,
    isMissingEncryptionKeyError,
    MISSING_ENCRYPTION_KEY_MESSAGE,
} from '../utils/backend-url';

// =====================
// Tax Rates
// =====================

export const getTaxRates = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        const rates = await prisma.taxRate.findMany({
            where: { companyId },
            orderBy: { createdAt: 'desc' }
        });
        res.json(rates);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch tax rates' });
    }
};

export const createTaxRate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        const { name, percentage, description } = req.body;

        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const rate = await prisma.taxRate.create({
            data: {
                companyId,
                name,
                percentage,
                description
            }
        });
        res.json(rate);
    } catch (error) {
        res.status(500).json({ error: 'Failed to create tax rate' });
    }
};

export const updateTaxRate = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const companyId = req.user!.companyId;
        const { name, percentage, description, isActive } = req.body;

        const existing = await prisma.taxRate.findFirst({ where: { id, companyId } });
        if (!existing) return res.status(404).json({ error: 'Tax rate not found' });

        const rate = await prisma.taxRate.update({
            where: { id },
            data: { name, percentage, description, isActive }
        });
        res.json(rate);
    } catch (error) {
        res.status(500).json({ error: 'Failed to update tax rate' });
    }
};

export const deleteTaxRate = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const companyId = req.user!.companyId;

        const existing = await prisma.taxRate.findFirst({ where: { id, companyId } });
        if (!existing) return res.status(404).json({ error: 'Tax rate not found' });

        await prisma.taxRate.delete({ where: { id } });
        res.json({ message: 'Tax rate deleted' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete tax rate' });
    }
};

// =====================
// Unit Types
// =====================

export const getUnitTypes = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        const units = await prisma.unitType.findMany({
            where: { companyId },
            orderBy: { createdAt: 'desc' }
        });
        res.json(units);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch unit types' });
    }
};

export const createUnitType = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        const { name, symbol } = req.body;

        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const unit = await prisma.unitType.create({
            data: {
                companyId,
                name,
                symbol
            }
        });
        res.json(unit);
    } catch (error) {
        res.status(500).json({ error: 'Failed to create unit type' });
    }
};

export const updateUnitType = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { name, symbol, isActive } = req.body;
        const companyId = req.user!.companyId;

        const existing = await prisma.unitType.findFirst({ where: { id, companyId } });
        if (!existing) return res.status(404).json({ error: 'Unit type not found' });

        const unit = await prisma.unitType.update({
            where: { id },
            data: { name, symbol, isActive }
        });
        res.json(unit);
    } catch (error) {
        res.status(500).json({ error: 'Failed to update unit type' });
    }
};

export const deleteUnitType = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const companyId = req.user!.companyId;

        const existing = await prisma.unitType.findFirst({ where: { id, companyId } });
        if (!existing) return res.status(404).json({ error: 'Unit type not found' });

        await prisma.unitType.delete({ where: { id } });
        res.json({ message: 'Unit type deleted' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete unit type' });
    }
};

// =====================
// Email Configuration — Multi-Department / Multi-Provider
// =====================

const MASK = '************';
const SECRET_FIELDS = ['smtpPass', 'microsoftClientSecret', 'microsoftRefreshToken', 'googleClientSecret', 'googleRefreshToken', 'sesSmtpPass', 'sendgridApiKey', 'mailgunApiKey'];

/** Deep-mask all secret fields inside a config object */
const maskSecrets = (obj: Record<string, any>): Record<string, any> => {
    const out: Record<string, any> = {};
    for (const [key, val] of Object.entries(obj)) {
        if (key === 'departments' && val && typeof val === 'object') {
            out[key] = {};
            for (const [dept, deptConfig] of Object.entries(val as Record<string, any>)) {
                out[key][dept] = maskSecrets(deptConfig);
            }
        } else if (key === 'default' && val && typeof val === 'object') {
            out[key] = maskSecrets(val);
        } else if (SECRET_FIELDS.includes(key) && val) {
            out[key] = MASK;
        } else {
            out[key] = val;
        }
    }
    return out;
};

const isPlainObject = (value: any): value is Record<string, any> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

// Prototype pollution guard: ye keys kabhi merge nahi hoti (incoming JSON se aa sakti hain).
const FORBIDDEN_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Deep-merge incoming config over existing: omitted departments/fields preserve
 * rehte hain (poora replace nahi hota). Masked secrets existing value rakhte hain.
 */
const mergeWithExisting = (incoming: Record<string, any>, existing: Record<string, any>): Record<string, any> => {
    const out: Record<string, any> = {};

    // Existing pehle (deep copy) taaki omitted keys bachi rahein.
    for (const [key, val] of Object.entries(existing || {})) {
        if (FORBIDDEN_MERGE_KEYS.has(key)) continue;
        out[key] = isPlainObject(val) ? mergeWithExisting(val, {}) : val;
    }

    for (const [key, val] of Object.entries(incoming || {})) {
        if (FORBIDDEN_MERGE_KEYS.has(key)) continue;
        if (SECRET_FIELDS.includes(key) && val === MASK) {
            // Keep the existing secret — user didn't change it
            out[key] = existing?.[key] ?? out[key] ?? '';
        } else if (isPlainObject(val)) {
            out[key] = mergeWithExisting(val, isPlainObject(existing?.[key]) ? existing[key] : {});
        } else {
            out[key] = val;
        }
    }
    return out;
};

/**
 * GET /api/settings/email
 * Returns the full email config with secrets masked.
 * Shape: { default: { provider, smtpHost, … }, departments: { accounts: {…}, hr: {…}, … } }
 */
export const getEmailConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { emailConfig: true }
        });

        const config = (company?.emailConfig as Record<string, any>) || {};

        // Provide sensible default structure
        const defaultConfig = config.default || {
            provider: config.provider || 'smtp',
            smtpHost: config.smtpHost || '',
            smtpPort: config.smtpPort || '587',
            smtpUser: config.smtpUser || '',
            smtpPass: config.smtpPass || '',
            smtpSecure: config.smtpSecure || false,
            defaultFrom: config.fromEmail || config.defaultFrom || '',
            fromName: config.fromName || 'Applizor ERP',
            // Microsoft
            microsoftTenantId: config.microsoftTenantId || '',
            microsoftClientId: config.microsoftClientId || '',
            microsoftClientSecret: config.microsoftClientSecret || '',
            microsoftRefreshToken: config.microsoftRefreshToken || '',
            // Google
            googleClientId: config.googleClientId || '',
            googleClientSecret: config.googleClientSecret || '',
            googleRefreshToken: config.googleRefreshToken || '',
            // SES
            sesSmtpHost: config.sesSmtpHost || '',
            sesSmtpPort: config.sesSmtpPort || '587',
            sesSmtpUser: config.sesSmtpUser || '',
            sesSmtpPass: config.sesSmtpPass || '',
            sesRegion: config.sesRegion || '',
            // SendGrid
            sendgridApiKey: config.sendgridApiKey || '',
            // Mailgun
            mailgunApiKey: config.mailgunApiKey || '',
            mailgunDomain: config.mailgunDomain || '',
            mailgunHost: config.mailgunHost || '',
        };

        const departments = config.departments || {};

        res.json(maskSecrets({ default: defaultConfig, departments }));
    } catch (error) {
        console.error('getEmailConfig error:', error);
        res.status(500).json({ error: 'Failed to fetch email config' });
    }
};

/**
 * POST /api/settings/email
 * Save multi-department email config. Auto-merges masked secrets.
 */
export const saveEmailConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { emailConfig: true }
        });

        const existing = (company?.emailConfig as Record<string, any>) || {};
        const merged = mergeWithExisting(req.body, existing);

        await prisma.company.update({
            where: { id: companyId },
            data: { emailConfig: merged }
        });

        invalidate('email-config:');

        res.json({ success: true });
    } catch (error) {
        console.error('saveEmailConfig error:', error);
        res.status(500).json({ error: 'Failed to save email config' });
    }
};

/**
 * POST /api/settings/email/test
 * Sends a real test email through the configured provider using sendEmailDirect.
 */
export const testEmailConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const { to, department } = req.body;
        if (!to) return res.status(400).json({ error: 'Recipient email is required' });

        // Resolve the active config for this department
        const config = await resolveEmailConfig(companyId, department || 'default');

        const html = `
            <div style="font-family: 'Inter', sans-serif; padding: 32px; background: #F8FAFC;">
                <div style="max-width: 480px; margin: 0 auto; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.08);">
                    <div style="background: linear-gradient(135deg, #001C30 0%, #003A5C 100%); padding: 24px 32px;">
                        <p style="color: rgba(255,255,255,0.5); font-size: 9px; font-weight: 900; letter-spacing: 0.2em; text-transform: uppercase; margin: 0;">Applizor ERP</p>
                        <p style="color: #fff; font-size: 20px; font-weight: 900; margin: 8px 0 0;">✅ Test Email Successful</p>
                    </div>
                    <div style="padding: 24px 32px;">
                        <p style="font-size: 14px; color: #475569; line-height: 1.7; margin: 0 0 16px;">
                            This is a test email from your Applizor ERP system. If you're reading this, your email configuration is working correctly!
                        </p>
                        <div style="background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 8px; padding: 16px; text-align: center;">
                            <p style="font-size: 9px; font-weight: 900; letter-spacing: 0.15em; text-transform: uppercase; color: #166534; margin: 0 0 4px;">Provider</p>
                            <p style="font-size: 16px; font-weight: 800; color: #14532D; margin: 0; text-transform: uppercase;">${config.provider || 'SMTP'}</p>
                        </div>
                        ${department && department !== 'default' ? `<p style="font-size: 12px; color: #94A3B8; margin-top: 12px; text-align: center;">Department: <strong>${department}</strong></p>` : ''}
                    </div>
                    <div style="background: #F8FAFC; border-top: 1px solid #E2E8F0; padding: 16px 32px;">
                        <p style="font-size: 11px; color: #CBD5E1; margin: 0;">&copy; ${new Date().getFullYear()} Applizor ERP — Automated test email</p>
                    </div>
                </div>
            </div>`;

        await sendEmailDirect(to, `✅ Applizor ERP — Email Test ${department ? `(${department})` : ''}`, html, config);

        res.json({ success: true, message: 'Test email sent successfully! Check your inbox.' });
    } catch (error: any) {
        console.error('testEmailConfig error:', error);
        res.status(400).json({ error: 'Failed to send test email', details: error.message });
    }
};

// =====================
// Email Audit Logs
// =====================

/**
 * GET /api/settings/email/logs
 * Returns paginated email logs for the tenant.
 * Query params: page (default 1), limit (default 25), status, department, search
 */
export const getEmailLogs = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const page = Math.max(1, parseInt(req.query.page as string) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 25));
        const skip = (page - 1) * limit;
        const status = req.query.status as string;
        const department = req.query.department as string;
        const search = req.query.search as string;

        const where: any = { companyId };
        if (status && status !== 'all') where.status = status;
        if (department && department !== 'all') where.department = department;
        if (search) {
            where.OR = [
                { recipient: { contains: search, mode: 'insensitive' } },
                { subject: { contains: search, mode: 'insensitive' } },
                { sender: { contains: search, mode: 'insensitive' } },
            ];
        }

        const [logs, total] = await Promise.all([
            prisma.emailLog.findMany({
                where,
                orderBy: { sentAt: 'desc' },
                take: limit,
                skip,
                select: {
                    id: true,
                    recipient: true,
                    sender: true,
                    subject: true,
                    department: true,
                    status: true,
                    errorMessage: true,
                    sentAt: true,
                    attempts: true,
                    lastAttempt: true,
                }
            }),
            prisma.emailLog.count({ where })
        ]);

        // Stats
        const [totalSent, totalFailed, totalPending] = await Promise.all([
            prisma.emailLog.count({ where: { companyId, status: 'sent' } }),
            prisma.emailLog.count({ where: { companyId, status: 'failed' } }),
            prisma.emailLog.count({ where: { companyId, status: 'pending' } }),
        ]);

        res.json({
            logs,
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
            stats: { totalSent, totalFailed, totalPending, total: totalSent + totalFailed + totalPending }
        });
    } catch (error) {
        console.error('getEmailLogs error:', error);
        res.status(500).json({ error: 'Failed to fetch email logs' });
    }
};

/**
 * POST /api/settings/email/logs/:id/retry
 * Retry a failed/pending email.
 */
export const retryEmail = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        const { id } = req.params;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const log = await prisma.emailLog.findFirst({ where: { id, companyId } });
        if (!log) return res.status(404).json({ error: 'Email log not found' });
        if (log.status === 'sent') return res.status(400).json({ error: 'Email already sent' });

        // Reset status to pending so the queue picks it up
        await prisma.emailLog.update({
            where: { id },
            data: { status: 'pending', attempts: 0, errorMessage: null }
        });

        res.json({ success: true, message: 'Email queued for retry' });
    } catch (error) {
        console.error('retryEmail error:', error);
        res.status(500).json({ error: 'Failed to retry email' });
    }
};

// =====================
// Payment Configuration
// =====================

export const getPaymentConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { paymentConfig: true }
        });

        const config = (company?.paymentConfig as Record<string, any>) || {};
        res.json({
            razorpayKeyId: config.razorpayKeyId || '',
            razorpayKeySecret: config.razorpayKeySecret ? '************' : '',
            cashfreeAppId: config.cashfreeAppId || '',
            cashfreeSecretKey: config.cashfreeSecretKey ? '************' : '',
            paypalClientId: config.paypalClientId || '',
            paypalClientSecret: config.paypalClientSecret ? '************' : '',
            preferredGateway: config.preferredGateway || 'razorpay',
            allowPartialPayments: config.allowPartialPayments !== false,
        });
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch payment config' });
    }
};

export const savePaymentConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const { razorpayKeyId, razorpayKeySecret, cashfreeAppId, cashfreeSecretKey, paypalClientId, paypalClientSecret, preferredGateway, allowPartialPayments } = req.body;

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { paymentConfig: true }
        });

        const existing = (company?.paymentConfig as Record<string, any>) || {};

        await prisma.company.update({
            where: { id: companyId },
            data: {
                paymentConfig: {
                    ...existing,
                    razorpayKeyId: razorpayKeyId || existing.razorpayKeyId || '',
                    razorpayKeySecret: razorpayKeySecret === '************' ? existing.razorpayKeySecret : (razorpayKeySecret || ''),
                    cashfreeAppId: cashfreeAppId || existing.cashfreeAppId || '',
                    cashfreeSecretKey: cashfreeSecretKey === '************' ? existing.cashfreeSecretKey : (cashfreeSecretKey || ''),
                    paypalClientId: paypalClientId || existing.paypalClientId || '',
                    paypalClientSecret: paypalClientSecret === '************' ? existing.paypalClientSecret : (paypalClientSecret || ''),
                    preferredGateway: preferredGateway || existing.preferredGateway || 'razorpay',
                    allowPartialPayments: allowPartialPayments !== false,
                }
            }
        });

        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: 'Failed to save payment config' });
    }
};

// =====================
// Storage Configuration
// =====================

export const getStorageConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { storageConfig: true }
        });

        const config = (company?.storageConfig as Record<string, any>) || {};
        const masked = {
            provider: config.provider || 's3',
            awsAccessKeyId: config.awsAccessKeyId || '',
            awsSecretAccessKey: config.awsSecretAccessKey ? '************' : '',
            awsRegion: config.awsRegion || 'ap-south-1',
            awsBucketName: config.awsBucketName || '',
            awsEndpoint: config.awsEndpoint || '',
            driveId: config.driveId || '',
            folder: config.folder || '',
        };

        res.json(masked);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch storage config' });
    }
};

export const saveStorageConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const { provider, awsAccessKeyId, awsSecretAccessKey, awsRegion, awsBucketName, awsEndpoint, driveId, folder } = req.body;

        if (provider !== undefined && provider !== 's3' && provider !== 'microsoft') {
            return res.status(400).json({ error: 'Invalid storage provider' });
        }

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { storageConfig: true }
        });

        const existing = (company?.storageConfig as Record<string, any>) || {};

        await prisma.company.update({
            where: { id: companyId },
            data: {
                storageConfig: {
                    provider: provider || existing.provider || 's3',
                    awsAccessKeyId: awsAccessKeyId || existing.awsAccessKeyId || '',
                    awsSecretAccessKey: awsSecretAccessKey === '************' ? existing.awsSecretAccessKey : (awsSecretAccessKey || ''),
                    awsRegion: awsRegion || existing.awsRegion || 'ap-south-1',
                    awsBucketName: awsBucketName || existing.awsBucketName || '',
                    awsEndpoint: awsEndpoint || existing.awsEndpoint || '',
                    driveId: driveId || existing.driveId || '',
                    folder: folder || existing.folder || '',
                }
            }
        });

        invalidate('s3-config:');

        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: 'Failed to save storage config' });
    }
};

export const testStorageConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const { provider: bodyProvider, awsAccessKeyId, awsSecretAccessKey, awsRegion, awsBucketName, awsEndpoint } = req.body;

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { storageConfig: true }
        });
        const existing = (company?.storageConfig as any) || {};
        const provider = bodyProvider || existing.provider || 's3';

        if (provider === 'microsoft') {
            try {
                const token = await getMicrosoftGraphToken(companyId);
                await graphGet('/me/drive', token);
                return res.json({ success: true, message: 'Microsoft 365 storage connection verified successfully!' });
            } catch (error: any) {
                console.error('Microsoft storage test error:', error?.message || error);
                return res.status(400).json({
                    error: 'Microsoft 365 connection test failed',
                    details: error?.message || 'Unknown error',
                });
            }
        }

        let secretKey = awsSecretAccessKey;
        if (secretKey === '************') {
            secretKey = existing.awsSecretAccessKey;
        }

        if (!awsAccessKeyId || !secretKey || !awsBucketName) {
            return res.status(400).json({ error: 'Missing S3 credentials' });
        }

        const { S3Client, PutObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
        const client = new S3Client({
            region: awsRegion || 'ap-south-1',
            credentials: {
                accessKeyId: awsAccessKeyId,
                secretAccessKey: secretKey,
            },
            endpoint: awsEndpoint || undefined,
            forcePathStyle: true,
        });

        const testFileName = `test-connection-${Date.now()}.txt`;
        const testContent = Buffer.from('Applizor ERP S3 Connection Test File');

        await client.send(new PutObjectCommand({
            Bucket: awsBucketName,
            Key: testFileName,
            Body: testContent,
            ContentType: 'text/plain',
        }));

        await client.send(new DeleteObjectCommand({
            Bucket: awsBucketName,
            Key: testFileName,
        }));

        res.json({ success: true, message: 'S3 Connection established and verified successfully!' });
    } catch (error: any) {
        console.error('Storage test error:', error);
        res.status(400).json({ error: 'S3 Connection test failed', details: error.message });
    }
};

// =====================
// Plan Features
// =====================

export const getPlanFeatures = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const features = await fetchPlanFeatures(companyId);
        res.json({ features });
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch plan features' });
    }
};

// =====================
// Integrations (Microsoft 365 Graph)
// =====================

/**
 * Microsoft Graph delegated scopes for the Microsoft 365 suite (Graph URI form).
 * Teams: ChannelMessage.Send/Read.All · Mail: Mail.Send · Calendar: Calendars.ReadWrite
 * OneDrive/SharePoint: Files.ReadWrite.All · Directory: User.Read.All.
 */
export const MICROSOFT_GRAPH_SCOPES = [
    'openid',
    'offline_access',
    'https://graph.microsoft.com/User.Read',
    'https://graph.microsoft.com/Mail.Send',
    'https://graph.microsoft.com/ChannelMessage.Send',
    'https://graph.microsoft.com/ChannelMessage.Read.All',
    'https://graph.microsoft.com/Calendars.ReadWrite',
    'https://graph.microsoft.com/Files.ReadWrite.All',
    'https://graph.microsoft.com/Sites.ReadWrite.All',
    'https://graph.microsoft.com/User.Read.All',
];

const MICROSOFT_GRAPH_PROVIDER = 'microsoft_graph';
const DEFAULT_TOKEN_LIFETIME_MS = 55 * 60 * 1000;
const GRAPH_SCOPE_PREFIX = 'https://graph.microsoft.com/';

/** Stored/displayed scopes short form me (ChannelMessage.Send), authorize URL me full Graph URI. */
const normalizeGraphScopes = (scopes: string[]): string[] =>
    scopes
        .map((scope) => (scope.startsWith(GRAPH_SCOPE_PREFIX) ? scope.slice(GRAPH_SCOPE_PREFIX.length) : scope))
        .filter(Boolean);

const getMicrosoftGraphRedirectUri = () =>
    `${getBackendBaseUrl()}/api/settings/integrations/microsoft/callback`;

const asPlainObject = (value: unknown): Record<string, any> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : null;

const escapeHtmlValue = (value: unknown): string =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch] as string));

/** Tenant OAuth app: Company.ssoConfig.microsoft (secret encrypted) + connectedTenantId fallback + env fallback. */
const resolveMicrosoftGraphOAuthApp = (ssoConfig: unknown, integrationsConfig?: unknown) =>
    resolveMicrosoftOAuthApp(ssoConfig, integrationsConfig);

const getSettingsFrontendUrl = () =>
    (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');

/** Generic error page: never includes tokens, client secrets or raw gateway payloads. */
const renderGraphErrorPage = (detail?: string) => `
    <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #a4262c;">Microsoft 365 connection failed</h1>
        <p>The Microsoft 365 account could not be connected. Please close this window and try
        again from Settings &rarr; Integrations.</p>
        ${detail ? `<p>Error: ${detail}</p>` : ''}
    </div>`;

/**
 * GET /api/settings/integrations
 * Connection status only: tokens kabhi response me nahi aate.
 */
export const getIntegrations = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true, integrationsConfig: true }
        });

        const config = asPlainObject(company?.integrationsConfig) || {};
        const microsoft = asPlainObject(config.microsoft) || {};
        const oauthApp = resolveMicrosoftGraphOAuthApp(company?.ssoConfig, company?.integrationsConfig);
        const effectiveTenantId = isGenericMicrosoftTenant(oauthApp.tenantId) ? '' : oauthApp.tenantId;
        const scopes = Array.isArray(microsoft.scopes)
            ? microsoft.scopes.filter((scope: unknown) => typeof scope === 'string')
            : [];

        const slack = asPlainObject(config.slack) || {};
        const slackScopes = Array.isArray(slack.scopes)
            ? slack.scopes.filter((scope: unknown) => typeof scope === 'string')
            : [];

        res.json({
            microsoft: {
                connected: Boolean(microsoft.accessToken && microsoft.refreshToken),
                scopes,
                ...(typeof microsoft.connectedAt === 'string' ? { connectedAt: microsoft.connectedAt } : {}),
                appSource: oauthApp.appSource,
                clientId: oauthApp.clientId || '',
                connectedTenantId: effectiveTenantId,
                appOnlyEnabled: Boolean(microsoft.appOnlyEnabled),
                captureSsoTokens: Boolean(microsoft.captureSsoTokens),
                defaultSharePointSiteId: typeof microsoft.defaultSharePointSiteId === 'string' ? microsoft.defaultSharePointSiteId : '',
                defaultSharePointDriveId: typeof microsoft.defaultSharePointDriveId === 'string' ? microsoft.defaultSharePointDriveId : '',
                defaultSharePointDriveName: typeof microsoft.defaultSharePointDriveName === 'string' ? microsoft.defaultSharePointDriveName : '',
                defaultSharePointBaseFolder: typeof microsoft.defaultSharePointBaseFolder === 'string' ? microsoft.defaultSharePointBaseFolder : '',
            },
            slack: {
                connected: Boolean(slack.accessToken),
                ...(typeof slack.teamName === 'string' ? { teamName: slack.teamName } : {}),
                ...(slackScopes.length > 0 ? { scopes: slackScopes } : {}),
                ...(typeof slack.installedAt === 'string' ? { installedAt: slack.installedAt } : {}),
            },
        });
    } catch (error) {
        console.error('getIntegrations error:', error);
        res.status(500).json({ error: 'Failed to fetch integrations' });
    }
};

/**
 * GET /api/settings/integrations/microsoft/connect
 * Returns JSON `{ authUrl }` (popup-friendly) with a signed state tying the
 * public callback to this company.
 */
export const getMicrosoftGraphConnectUrl = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true, integrationsConfig: true }
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const { clientId, tenantId } = resolveMicrosoftGraphOAuthApp(company.ssoConfig, company.integrationsConfig);
        if (!clientId) {
            return res.status(400).json({ error: 'Microsoft OAuth is not configured for this company' });
        }

        const effectiveTenant = tenantId === 'common' ? 'organizations' : tenantId;
        const state = signOAuthState({ companyId, provider: MICROSOFT_GRAPH_PROVIDER });
        const query = new URLSearchParams({
            client_id: clientId,
            response_type: 'code',
            redirect_uri: getMicrosoftGraphRedirectUri(),
            response_mode: 'query',
            scope: MICROSOFT_GRAPH_SCOPES.join(' '),
            state,
        });

        res.json({
            authUrl: `https://login.microsoftonline.com/${encodeURIComponent(effectiveTenant)}/oauth2/v2.0/authorize?${query.toString()}`,
        });
    } catch (error: any) {
        console.error('[Microsoft Graph OAuth] Failed to build authorization URL:', error?.message || 'unknown error');
        res.status(500).json({ error: 'Failed to build Microsoft authorization URL' });
    }
};

/**
 * GET /api/settings/integrations/microsoft/admin-consent
 * Builds Microsoft Entra v2.0 tenant-wide admin consent URL so an M365 Global/App Admin
 * can approve delegated permissions once for all employees & B2B guest users.
 */
export const getMicrosoftAdminConsentUrl = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true, integrationsConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const { clientId, tenantId } = resolveMicrosoftGraphOAuthApp(company.ssoConfig, company.integrationsConfig);
        if (!clientId) {
            return res.status(400).json({ error: 'Microsoft OAuth Client ID is not configured for this company' });
        }

        const effectiveTenant = tenantId === 'common' ? 'organizations' : tenantId;
        const redirectUri = getMicrosoftGraphRedirectUri();
        const state = signOAuthState({ companyId, provider: `${MICROSOFT_GRAPH_PROVIDER}_adminconsent` });
        const query = new URLSearchParams({
            client_id: clientId,
            scope: 'https://graph.microsoft.com/.default',
            redirect_uri: redirectUri,
            state,
        });

        res.json({
            adminConsentUrl: `https://login.microsoftonline.com/${encodeURIComponent(effectiveTenant)}/v2.0/adminconsent?${query.toString()}`,
            redirectUri,
        });
    } catch (error: any) {
        console.error('[Microsoft Admin Consent] Failed to build URL:', error?.message || 'unknown error');
        res.status(500).json({ error: 'Failed to build Microsoft Admin Consent URL' });
    }
};

/**
 * GET /api/settings/integrations/microsoft/callback
 * Public by necessity (Microsoft redirects the browser here): the signed state
 * ties the callback to a company. Tokens are encrypted server-side and never
 * rendered in the HTML response.
 */
export const handleMicrosoftGraphCallback = async (req: Request, res: Response) => {
    const { code, state, error, error_description } = req.query;

    if (error) {
        const frontendUrl = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
        const msg = `${String(error)}${error_description ? `: ${String(error_description)}` : ''}`;
        if (frontendUrl) {
            return res.redirect(`${frontendUrl}/settings/integrations?ms_error=${encodeURIComponent(msg)}`);
        }
        const safeError = escapeHtmlValue(error);
        const safeDescription = escapeHtmlValue(error_description);
        return res
            .status(400)
            .send(renderGraphErrorPage(`${safeError}${safeDescription ? `: ${safeDescription}` : ''}`));
    }

    let payload: any = null;
    try {
        payload = state ? verifyOAuthState(String(state)) : null;
    } catch {
        payload = null;
    }

    // Handle Microsoft Entra tenant-wide Admin Consent callback (`?admin_consent=True`)
    if (
        payload &&
        payload.companyId &&
        payload.provider === `${MICROSOFT_GRAPH_PROVIDER}_adminconsent` &&
        String(req.query.admin_consent || '').toLowerCase() === 'true'
    ) {
        const frontendUrl = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
        if (frontendUrl) {
            return res.redirect(`${frontendUrl}/settings/integrations?admin_consent=1`);
        }
        return res.send(`
            <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
                <h1 style="color: #107c10;">Organization Admin Consent Granted</h1>
                <p>Employees and invited external clients can now connect Microsoft 365 without seeing "Need admin approval".</p>
            </div>`);
    }

    if (!payload || !payload.companyId || payload.provider !== MICROSOFT_GRAPH_PROVIDER || !code) {
        return res
            .status(400)
            .send(renderGraphErrorPage('Authorization session expired or invalid. Please retry from Settings → Integrations.'));
    }

    const companyId = String(payload.companyId);

    try {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true, integrationsConfig: true },
        });
        if (!company) return res.status(404).send(renderGraphErrorPage());

        const { clientId, clientSecret, tenantId } = resolveMicrosoftGraphOAuthApp(company.ssoConfig, company.integrationsConfig);
        if (!clientId) {
            console.error('[Microsoft Graph OAuth] Callback received but the Microsoft client id is not configured.');
            return res.status(500).send(renderGraphErrorPage());
        }

        const tokenTenant = tenantId === 'common' ? 'organizations' : tenantId;
        const params = new URLSearchParams();
        params.append('client_id', clientId);
        params.append('scope', MICROSOFT_GRAPH_SCOPES.join(' '));
        params.append('code', String(code));
        params.append('redirect_uri', getMicrosoftGraphRedirectUri());
        params.append('grant_type', 'authorization_code');
        // Azure public clients forbid a client secret; confidential clients require it.
        if (clientSecret) params.append('client_secret', clientSecret);

        const response = await axios.post(
            `https://login.microsoftonline.com/${encodeURIComponent(tokenTenant)}/oauth2/v2.0/token`,
            params,
            {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: 30000,
            }
        );

        const accessToken = response.data?.access_token;
        const refreshToken = response.data?.refresh_token;
        if (!accessToken || !refreshToken) {
            throw new Error('Microsoft token response did not include access and refresh tokens');
        }

        let verifiedTenantId = extractVerifiedMicrosoftTenantId(response.data?.id_token, accessToken);
        if (!verifiedTenantId) {
            try {
                const org = await graphGet<{ value?: Array<{ id?: string }> }>('/organization?$select=id', accessToken);
                const candidate = org?.value?.[0]?.id;
                if (typeof candidate === 'string' && !isGenericMicrosoftTenant(candidate)) {
                    verifiedTenantId = candidate.trim();
                }
            } catch {
                // Organization.Read.All optional; id_token/access_token tid covers standard tenants.
            }
        }

        const encryptedAccessToken = encryptPII(accessToken);
        const encryptedRefreshToken = encryptPII(refreshToken);
        if (!encryptedAccessToken || !encryptedRefreshToken) {
            throw new Error('Failed to encrypt Microsoft tokens');
        }

        const expiresIn = Number(response.data?.expires_in);
        const expiresAt =
            Number.isFinite(expiresIn) && expiresIn > 0
                ? new Date(Date.now() + expiresIn * 1000).toISOString()
                : new Date(Date.now() + DEFAULT_TOKEN_LIFETIME_MS).toISOString();

        const responseScope = typeof response.data?.scope === 'string' ? response.data.scope.trim() : '';
        const scopes = normalizeGraphScopes(
            responseScope ? responseScope.split(/\s+/).filter(Boolean) : MICROSOFT_GRAPH_SCOPES
        );

        // JSON merge: slack/other provider entries untouched.
        const existing = asPlainObject(company.integrationsConfig) || {};
        const existingMicrosoft = asPlainObject(existing.microsoft) || {};

        await prisma.company.update({
            where: { id: companyId },
            data: {
                integrationsConfig: {
                    ...existing,
                    microsoft: {
                        ...existingMicrosoft,
                        accessToken: encryptedAccessToken,
                        refreshToken: encryptedRefreshToken,
                        expiresAt,
                        scopes,
                        connectedAt: new Date().toISOString(),
                        ...(verifiedTenantId ? { connectedTenantId: verifiedTenantId } : {}),
                    },
                },
            },
        });

        invalidate(`email-config:${companyId}`);
        invalidateAppOnlyTokenCache(companyId);

        const frontendUrl = getSettingsFrontendUrl();
        return res.redirect(`${frontendUrl}/settings/integrations?connected=microsoft`);
    } catch (error: any) {
        const gatewayError = error?.response?.data;
        // Server log: error code/message only, never the gateway payload or tokens.
        console.error(
            '[Microsoft Graph OAuth] Token exchange failed:',
            gatewayError?.error || error?.message || 'unknown error'
        );

        if (isMissingEncryptionKeyError(error)) {
            return res.redirect(
                `${getSettingsFrontendUrl()}/settings/integrations?ms_error=${encodeURIComponent(MISSING_ENCRYPTION_KEY_MESSAGE)}`
            );
        }

        const description = gatewayError?.error_description || gatewayError?.error;
        if (description) {
            return res.redirect(
                `${getSettingsFrontendUrl()}/settings/integrations?ms_error=${encodeURIComponent(String(description))}`
            );
        }
        return res.status(500).send(renderGraphErrorPage());
    }
};

/** DELETE /api/settings/integrations/microsoft — clears only the microsoft entry. */
export const disconnectMicrosoftGraph = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { integrationsConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const existing = asPlainObject(company.integrationsConfig) || {};
        const { microsoft: _microsoft, ...rest } = existing;

        await prisma.company.update({
            where: { id: companyId },
            data: { integrationsConfig: rest },
        });

        invalidate(`email-config:${companyId}`);
        invalidateAppOnlyTokenCache(companyId);

        res.json({ success: true });
    } catch (error) {
        console.error('disconnectMicrosoftGraph error:', error);
        res.status(500).json({ error: 'Failed to disconnect Microsoft 365' });
    }
};

/**
 * PUT /api/settings/integrations/microsoft/app-only
 * Saves App-Only email auto-detect toggle, SSO token capture flag, and default SharePoint target.
 */
export const saveMicrosoftAppOnlySettings = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const {
            appOnlyEnabled,
            captureSsoTokens,
            defaultSharePointSiteId,
            defaultSharePointDriveId,
            defaultSharePointDriveName,
            defaultSharePointBaseFolder,
        } = req.body || {};

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { integrationsConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const existing = asPlainObject(company.integrationsConfig) || {};
        const existingMicrosoft = asPlainObject(existing.microsoft) || {};
        const nextMicrosoft: Record<string, any> = { ...existingMicrosoft };

        if (typeof appOnlyEnabled === 'boolean') nextMicrosoft.appOnlyEnabled = appOnlyEnabled;
        if (typeof captureSsoTokens === 'boolean') nextMicrosoft.captureSsoTokens = captureSsoTokens;
        if (typeof defaultSharePointSiteId === 'string') nextMicrosoft.defaultSharePointSiteId = defaultSharePointSiteId.trim();
        if (typeof defaultSharePointDriveId === 'string') nextMicrosoft.defaultSharePointDriveId = defaultSharePointDriveId.trim();
        if (typeof defaultSharePointDriveName === 'string') nextMicrosoft.defaultSharePointDriveName = defaultSharePointDriveName.trim();
        if (typeof defaultSharePointBaseFolder === 'string') {
            nextMicrosoft.defaultSharePointBaseFolder = defaultSharePointBaseFolder.trim().replace(/^\/+|\/+$/g, '');
        }

        await prisma.company.update({
            where: { id: companyId },
            data: { integrationsConfig: { ...existing, microsoft: nextMicrosoft } },
        });

        invalidateAppOnlyTokenCache(companyId);
        res.json({ success: true });
    } catch (error) {
        console.error('saveMicrosoftAppOnlySettings error:', error);
        res.status(500).json({ error: 'Failed to save Microsoft App-Only settings' });
    }
};

/**
 * POST /api/settings/integrations/microsoft/app-only/test
 * Verifies Azure Entra ID Application Permissions & Admin Consent for client_credentials flow.
 */
const decodeJwtRoles = (jwtToken: string): string[] => {
    try {
        const parts = jwtToken.split('.');
        if (parts.length < 2) return [];
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        return Array.isArray(payload?.roles)
            ? payload.roles.filter((r: unknown): r is string => typeof r === 'string')
            : [];
    } catch {
        return [];
    }
};

export const testMicrosoftAppOnlyConnection = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        const userEmail = req.user?.email;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const token = await getAppOnlyMicrosoftGraphToken(companyId, { ignoreToggle: true });
        const grantedRoles = decodeJwtRoles(token);

        let userProbe = false;
        let userProbeError = '';
        if (userEmail) {
            try {
                await graphGet(`/users/${encodeURIComponent(userEmail)}?$select=id,mail,userPrincipalName`, token);
                userProbe = true;
            } catch (err: any) {
                if (err?.status === 404) {
                    try {
                        await graphGet('/users?$top=1&$select=id,mail', token);
                        userProbe = true;
                    } catch (listErr: any) {
                        userProbeError = listErr?.message || '';
                    }
                } else {
                    userProbeError = err?.message || '';
                }
            }
        } else {
            try {
                await graphGet('/users?$top=1&$select=id,mail', token);
                userProbe = true;
            } catch (err: any) {
                userProbeError = err?.message || '';
            }
        }

        let sharePointProbe = false;
        try {
            await graphGet('/sites?search=*&$top=1&$select=id,displayName', token);
            sharePointProbe = true;
        } catch {
            sharePointProbe = false;
        }

        if (!userProbe) {
            const roleNote =
                grantedRoles.length > 0
                    ? ` Current Azure Application roles on token: ${grantedRoles.join(', ')}.`
                    : ' No Microsoft Graph Application roles found on token.';
            return res.status(400).json({
                error: `Azure App-Only token acquired, but directory lookup failed (${userProbeError || 'Insufficient privileges'}).${roleNote} In Azure Entra ID → App registrations → API permissions → Add a permission → Microsoft Graph → Application permissions, add User.Read.All, Calendars.ReadWrite, Files.ReadWrite.All, Sites.ReadWrite.All, Team.ReadBasic.All, Channel.ReadBasic.All, ChannelMessage.Read.All and click "Grant admin consent".`,
                grantedRoles,
            });
        }

        const missingRecommended = [
            'User.Read.All',
            'Calendars.ReadWrite',
            'Files.ReadWrite.All',
            'Sites.ReadWrite.All',
            'Team.ReadBasic.All',
        ].filter((r) => grantedRoles.length > 0 && !grantedRoles.includes(r));

        res.json({
            success: true,
            userLookupVerified: true,
            sharePointVerified: sharePointProbe,
            grantedRoles,
            message:
                missingRecommended.length > 0
                    ? `App-Only directory lookup succeeded, but recommended Application roles are missing in Azure: ${missingRecommended.join(', ')}.`
                    : `App-Only connection verified (directory & ${sharePointProbe ? 'SharePoint' : 'user'} access ready${userEmail ? ` for ${userEmail}` : ''}).`,
        });
    } catch (error: any) {
        res.status(400).json({ error: error?.message || 'Microsoft 365 App-Only test failed' });
    }
};

// =====================
// Integrations (Slack OAuth install)
// =====================

const SLACK_PROVIDER = 'slack';

/** Slack bot scopes: messages, channels, files aur user lookup. */
export const SLACK_BOT_SCOPES = [
    'chat:write',
    'channels:read',
    'channels:history',
    'files:write',
    'users:read',
];

const getSlackRedirectUri = () =>
    `${getBackendBaseUrl()}/api/settings/integrations/slack/callback`;

/** Tenant OAuth app: Company.ssoConfig.slack (secret encrypted) with env fallback. */
const resolveSlackOAuthApp = (ssoConfig: unknown) => {
    const sso = asPlainObject(ssoConfig) || {};
    const slack = asPlainObject(sso.slack) || {};

    let storedSecret = '';
    if (typeof slack.clientSecret === 'string' && slack.clientSecret) {
        try {
            const decrypted = decryptPII(slack.clientSecret);
            if (typeof decrypted === 'string' && decrypted !== '[ENCRYPTED]') storedSecret = decrypted;
        } catch {
            // Malformed ciphertext: fall back to env instead of blocking the flow.
        }
    }

    return {
        clientId: slack.clientId || process.env.SLACK_CLIENT_ID || '',
        clientSecret: storedSecret || process.env.SLACK_CLIENT_SECRET || '',
    };
};

const SLACK_SUCCESS_HTML = `
    <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #2eb67d;">Slack connected</h1>
        <p>Slack connected. You can close this window.</p>
    </div>`;

/** Generic error page: never includes tokens, client secrets or raw gateway payloads. */
const renderSlackErrorPage = (detail?: string) => `
    <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #a4262c;">Slack connection failed</h1>
        <p>The Slack workspace could not be connected. Please close this window and try
        again from Settings &rarr; Integrations.</p>
        ${detail ? `<p>Error: ${detail}</p>` : ''}
    </div>`;

/**
 * GET /api/settings/integrations/slack/connect
 * Returns JSON `{ authUrl }` with a signed state tying the public callback to this company.
 */
export const getSlackConnectUrl = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const { clientId } = resolveSlackOAuthApp(company.ssoConfig);
        if (!clientId) {
            return res.status(400).json({ error: 'Slack OAuth is not configured for this company' });
        }

        const state = signOAuthState({ companyId, provider: SLACK_PROVIDER });
        const query = new URLSearchParams({
            client_id: clientId,
            scope: SLACK_BOT_SCOPES.join(','),
            state,
            redirect_uri: getSlackRedirectUri(),
        });

        res.json({ authUrl: `https://slack.com/oauth/v2/authorize?${query.toString()}` });
    } catch (error: any) {
        console.error('[Slack OAuth] Failed to build authorization URL:', error?.message || 'unknown error');
        res.status(500).json({ error: 'Failed to build Slack authorization URL' });
    }
};

/**
 * GET /api/settings/integrations/slack/callback
 * Public by necessity (Slack redirects the browser here): the signed state ties the
 * callback to a company. The bot token is encrypted server-side and never rendered.
 */
export const handleSlackCallback = async (req: Request, res: Response) => {
    const { code, state, error } = req.query;

    if (error) {
        return res.status(400).send(renderSlackErrorPage());
    }

    let payload: any = null;
    try {
        payload = state ? verifyOAuthState(String(state)) : null;
    } catch {
        payload = null;
    }
    if (!payload || !payload.companyId || payload.provider !== SLACK_PROVIDER || !code) {
        return res
            .status(400)
            .send(renderSlackErrorPage('Authorization session expired or invalid. Please retry from Settings → Integrations.'));
    }

    const companyId = String(payload.companyId);

    try {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true, integrationsConfig: true },
        });
        if (!company) return res.status(404).send(renderSlackErrorPage());

        const { clientId, clientSecret } = resolveSlackOAuthApp(company.ssoConfig);
        if (!clientId || !clientSecret) {
            console.error('[Slack OAuth] Callback received but the Slack client id/secret is not configured.');
            return res.status(500).send(renderSlackErrorPage());
        }

        const params = new URLSearchParams();
        params.append('client_id', clientId);
        params.append('client_secret', clientSecret);
        params.append('code', String(code));
        params.append('redirect_uri', getSlackRedirectUri());

        const response = await axios.post('https://slack.com/api/oauth.v2.access', params, {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 30000,
        });

        const data = response.data || {};
        if (data.ok !== true || typeof data.access_token !== 'string' || !data.access_token) {
            throw new Error(
                `Slack token exchange failed: ${typeof data.error === 'string' ? data.error : 'unknown error'}`
            );
        }

        const encryptedAccessToken = encryptPII(data.access_token);
        if (!encryptedAccessToken) throw new Error('Failed to encrypt Slack bot token');

        // Slack bot tokens are generally non-expiring; expires_in is intentionally not stored.
        const scopeText = typeof data.scope === 'string' && data.scope ? data.scope : SLACK_BOT_SCOPES.join(',');
        const scopes = scopeText.split(/[,\s]+/).filter(Boolean);

        // JSON merge: microsoft/other provider entries untouched.
        const existing = asPlainObject(company.integrationsConfig) || {};
        const existingSlack = asPlainObject(existing.slack) || {};

        await prisma.company.update({
            where: { id: companyId },
            data: {
                integrationsConfig: {
                    ...existing,
                    slack: {
                        ...existingSlack,
                        accessToken: encryptedAccessToken,
                        teamId: typeof data.team?.id === 'string' ? data.team.id : existingSlack.teamId,
                        teamName: typeof data.team?.name === 'string' ? data.team.name : existingSlack.teamName,
                        botUserId:
                            typeof data.bot_user_id === 'string' ? data.bot_user_id : existingSlack.botUserId,
                        scopes,
                        installedAt: new Date().toISOString(),
                    },
                },
            },
        });

        return res.send(SLACK_SUCCESS_HTML);
    } catch (error: any) {
        // Server log: error code/message only, never the bot token or client secret.
        console.error('[Slack OAuth] Token exchange failed:', error?.message || 'unknown error');
        if (isMissingEncryptionKeyError(error)) {
            return res.status(503).send(renderSlackErrorPage(escapeHtmlValue(MISSING_ENCRYPTION_KEY_MESSAGE)));
        }
        return res.status(500).send(renderSlackErrorPage());
    }
};

// =====================
// Integrations (Slack app credentials)
// =====================

/**
 * GET /api/settings/integrations/slack/config
 * Masked view of the tenant Slack app credentials. Raw secrets (stored ya env
 * fallback) kabhi response me nahi aate.
 */
export const getSlackConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const sso = asPlainObject(company.ssoConfig) || {};
        const slack = asPlainObject(sso.slack) || {};

        const storedClientId = typeof slack.clientId === 'string' ? slack.clientId : '';
        const hasClientSecret =
            (typeof slack.clientSecret === 'string' && slack.clientSecret !== '') ||
            Boolean(process.env.SLACK_CLIENT_SECRET);
        const hasSigningSecret =
            (typeof slack.signingSecret === 'string' && slack.signingSecret !== '') ||
            Boolean(process.env.SLACK_SIGNING_SECRET);

        res.json({
            clientId: storedClientId || process.env.SLACK_CLIENT_ID || '',
            clientSecret: hasClientSecret ? MASK : '',
            signingSecret: hasSigningSecret ? MASK : '',
        });
    } catch (error) {
        console.error('getSlackConfig error:', error);
        res.status(500).json({ error: 'Failed to fetch Slack config' });
    }
};

/**
 * POST /api/settings/integrations/slack/config
 * Merge-only save: sirf ssoConfig.slack update hota hai (google/microsoft/saml/
 * restrictToDomains preserve). Secrets encryptPII se store hote hain; masked ya
 * missing values existing ko preserve karte hain.
 */
export const saveSlackConfig = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const { clientId, clientSecret, signingSecret } = req.body || {};

        if (clientId !== undefined && (typeof clientId !== 'string' || clientId.trim().length > 200)) {
            return res.status(400).json({ error: 'clientId must be a string (max 200 chars)' });
        }
        if (clientSecret !== undefined && typeof clientSecret !== 'string') {
            return res.status(400).json({ error: 'clientSecret must be a string' });
        }
        if (signingSecret !== undefined && typeof signingSecret !== 'string') {
            return res.status(400).json({ error: 'signingSecret must be a string' });
        }

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });
        const ssoConfig = asPlainObject(company.ssoConfig) || {};
        const existing = asPlainObject(ssoConfig.slack) || {};

        const nextSlack: Record<string, any> = { ...existing };
        if (clientId !== undefined) nextSlack.clientId = clientId.trim();

        // Empty/masked secret = existing preserved. Naya secret encryptPII se encrypt hota hai.
        if (clientSecret !== undefined && clientSecret !== '' && clientSecret !== MASK) {
            nextSlack.clientSecret = encryptPII(clientSecret) as string;
        }
        if (signingSecret !== undefined && signingSecret !== '' && signingSecret !== MASK) {
            nextSlack.signingSecret = encryptPII(signingSecret) as string;
        }

        await prisma.company.update({
            where: { id: companyId },
            data: { ssoConfig: { ...ssoConfig, slack: nextSlack } },
        });

        res.json({ success: true });
    } catch (error: any) {
        if (isMissingEncryptionKeyError(error)) {
            console.error('saveSlackConfig error: ENCRYPTION_KEY is missing in production');
            return res.status(503).json({ error: MISSING_ENCRYPTION_KEY_MESSAGE });
        }
        console.error('saveSlackConfig error:', error?.message || 'unknown error');
        res.status(500).json({ error: 'Failed to save Slack config' });
    }
};

/** DELETE /api/settings/integrations/slack — clears only the slack entry. */
export const disconnectSlack = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) return res.status(400).json({ error: 'Company ID is missing' });

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { integrationsConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const existing = asPlainObject(company.integrationsConfig) || {};
        const { slack: _slack, ...rest } = existing;

        await prisma.company.update({
            where: { id: companyId },
            data: { integrationsConfig: rest },
        });

        res.json({ success: true });
    } catch (error) {
        console.error('disconnectSlack error:', error);
        res.status(500).json({ error: 'Failed to disconnect Slack' });
    }
};
