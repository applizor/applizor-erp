import nodemailer from 'nodemailer';
import path from 'path';
import fs from 'fs';
import { PDFService } from './pdf.service';
import axios from 'axios';
import prisma from '../prisma/client';
import { getCompanyIdFromContext, runWithoutCompanyContext } from '../utils/context';
import { QueueService } from './queue.service';
import { StorageService } from './storage.service';
import { decryptPII, encryptPII } from '../utils/crypto.util';
import { getOrSet, invalidate, TTL } from '../utils/config-cache';
import { getTemplateTypeMeta } from './email-template.registry';
import { getMicrosoftGraphToken } from './graph-token.service';

// --- Email Template Resolver Helpers ---
// Deterministic resolution (D11-B2): duplicates are possible (no DB unique on
// companyId+type), so always take the newest active row.
const getDbTemplate = async (companyId: string, type: string) => {
    try {
        return await prisma.emailTemplate.findFirst({
            where: { companyId, type, isActive: true },
            orderBy: { updatedAt: 'desc' }
        });
    } catch (err) {
        console.warn(`[EmailService] Failed to fetch template type=${type} for company=${companyId}:`, err);
        return null;
    }
};

const appBaseUrl = () => (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');

const formatEmailDate = (value?: Date | string | null, withTime = false): string => {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return withTime
        ? d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** Email-safe key/value summary table (works in Gmail, Apple Mail & Outlook). */
export const renderEmailDataCard = (
    headerTitle: string,
    rows: Array<{ label: string; valueHtml: string }>,
    headerBg = '#F8FAFC',
    headerText = '#1E293B'
): string => {
    const validRows = rows.filter((r) => r.valueHtml !== undefined && r.valueHtml !== null && r.valueHtml !== '');
    const rowHtml = validRows
        .map(
            (r, idx) => `
          <tr>
            <td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:0.06em;width:36%;vertical-align:top;${idx < validRows.length - 1 ? 'border-bottom:1px solid #F1F5F9;' : ''}">${escapeHtml(r.label)}</td>
            <td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;vertical-align:top;word-break:break-word;${idx < validRows.length - 1 ? 'border-bottom:1px solid #F1F5F9;' : ''}">${r.valueHtml}</td>
          </tr>`
        )
        .join('');

    return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="data-card" style="width:100%;border-collapse:separate;border-spacing:0;border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;margin:16px 0 20px;background-color:#FFFFFF;">
        <tr>
          <td colspan="2" class="data-card-header" style="padding:10px 16px;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;background-color:${headerBg};color:${headerText};border-bottom:1px solid #E2E8F0;">${escapeHtml(headerTitle)}</td>
        </tr>
        ${rowHtml}
      </table>`;
};

/** User-supplied values HTML templates me escape karo (stored XSS band). */
export const escapeHtml = (value: unknown): string =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch] as string));

// --- Shared Template Renderer (D11-B2) ---
// Spec: docs/superpowers/specs/2026-12-18-email-template-editor.md §3.4.
// 1. Single pass: replaced values are never re-scanned.
// 2. Body values HTML-escaped; template body itself is trusted admin HTML.
// 3. Subject values raw, then CR/LF collapsed to a space + trimmed.
// 4. undefined/null declared variable -> ''.
// 5. Unknown placeholder -> left literal + reported (sorted, unique).

export interface RenderedEmailTemplate {
    subject: string;
    bodyHtml: string;
    unknownPlaceholders: string[];
}

const renderPlaceholders = (
    text: string,
    values: Record<string, string>,
    declaredKeys: Set<string>,
    escapeValues: boolean,
    unknown: Set<string>
): string =>
    // Fresh regex per call (global regexes are stateful); replace() is one pass.
    text.replace(/\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g, (match, key: string) => {
        if (!declaredKeys.has(key)) {
            unknown.add(key);
            return match;
        }
        const value = values[key] ?? '';
        return escapeValues ? escapeHtml(value) : value;
    });

/**
 * Renders one template content pair for a type. The type's registry entry
 * defines which `{{keys}}` are declared; anything else stays literal and is
 * reported in `unknownPlaceholders`.
 */
export const renderEmailTemplate = (
    type: string,
    template: { subject?: string | null; body?: string | null },
    variables: Record<string, unknown> = {}
): RenderedEmailTemplate => {
    const declaredKeys = new Set((getTemplateTypeMeta(type)?.variables ?? []).map((variable) => variable.key));
    const values: Record<string, string> = {};
    for (const [key, value] of Object.entries(variables)) {
        values[key] = value === undefined || value === null ? '' : String(value);
    }

    const unknown = new Set<string>();
    const subject = renderPlaceholders(template.subject ?? '', values, declaredKeys, false, unknown)
        .replace(/[\r\n]+/g, ' ')
        .trim();
    const bodyHtml = renderPlaceholders(template.body ?? '', values, declaredKeys, true, unknown);

    return { subject, bodyHtml, unknownPlaceholders: Array.from(unknown).sort() };
};

/**
 * Resolves the active template for (companyId, type), renders it and returns
 * `{ subject, bodyHtml }`; `null` when there is no active row or the rendered
 * body is blank, so the sender keeps its hardcoded email. A template lookup or
 * render error never fails the email: warning + `null`.
 */
export const buildTemplateEmail = async (
    companyId: string | undefined | null,
    type: string,
    variables: Record<string, unknown> = {}
): Promise<{ subject: string; bodyHtml: string } | null> => {
    if (!companyId) return null;
    try {
        const template = await getDbTemplate(companyId, type);
        if (!template) return null;

        const rendered = renderEmailTemplate(type, template, variables);
        if (!rendered.bodyHtml.trim()) return null;

        return { subject: rendered.subject, bodyHtml: rendered.bodyHtml };
    } catch (err) {
        console.warn(`[EmailService] Failed to render template type=${type} for company=${companyId}:`, err);
        return null;
    }
};

// --- Token Refresh Helpers ---

// Single-flight per company: concurrent sends share one Microsoft refresh call.
const microsoftTokenRefreshInFlight = new Map<string, Promise<string>>();

/**
 * Persists a rotated Microsoft refresh token (encrypted) back into
 * Company.emailConfig.default, preserving the rest of the JSON config.
 * Best effort: a valid access token must not make the send fail because this write failed.
 */
const persistRotatedMicrosoftRefreshToken = async (companyId: string, refreshToken: string) => {
    try {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { emailConfig: true },
        });
        const existing =
            company?.emailConfig && typeof company.emailConfig === 'object' && !Array.isArray(company.emailConfig)
                ? (company.emailConfig as Record<string, any>)
                : {};
        const existingDefault =
            existing.default && typeof existing.default === 'object' ? existing.default : {};
        const encrypted = encryptPII(refreshToken);
        if (!encrypted) return;

        await prisma.company.update({
            where: { id: companyId },
            data: {
                emailConfig: {
                    ...existing,
                    default: { ...existingDefault, microsoftRefreshToken: encrypted },
                },
            },
        });
        // Rotated token ab DB me hai: cached emailConfig (purana token) serve na ho.
        invalidate(`email-config:${companyId}`);
    } catch (error: any) {
        // Never log the token itself.
        console.warn('[EmailService] Could not persist rotated Microsoft refresh token:', error?.message || 'unknown error');
    }
};

const getMicrosoftAccessToken = async (
    clientId: string,
    clientSecret: string,
    refreshToken: string,
    tenantId: string = 'common',
    companyId?: string
): Promise<string> => {
    try {
        const params = new URLSearchParams();
        params.append('client_id', clientId);
        params.append('client_secret', clientSecret);
        params.append('refresh_token', refreshToken);
        params.append('grant_type', 'refresh_token');
        params.append('scope', 'https://graph.microsoft.com/Mail.Send offline_access User.Read');

        const tokenEndpoint = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`;

        const response = await axios.post(tokenEndpoint, params, {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 30000
        });

        const accessToken = response.data?.access_token;
        if (!accessToken) {
            throw new Error('Microsoft token endpoint returned no access token');
        }

        // Microsoft rotates refresh tokens: persist the new one so the next send works.
        const rotatedRefreshToken = response.data?.refresh_token;
        if (rotatedRefreshToken && companyId) {
            await persistRotatedMicrosoftRefreshToken(companyId, rotatedRefreshToken);
        }

        return accessToken;
    } catch (error: any) {
        // Log only the gateway error code/message, never the payload or tokens.
        const gatewayError = error.response?.data?.error;
        console.error('❌ Failed to refresh Microsoft Token:', gatewayError || error.message);
        throw new Error(`Microsoft token refresh failed: ${gatewayError || error.message || 'unknown error'}`);
    }
};

/** Single-flight wrapper so parallel sends for one company reuse the same refresh promise. */
const getMicrosoftAccessTokenSingleFlight = (
    clientId: string,
    clientSecret: string,
    refreshToken: string,
    tenantId: string,
    companyId?: string
): Promise<string> => {
    const key = companyId || `platform:${tenantId}`;
    const inFlight = microsoftTokenRefreshInFlight.get(key);
    if (inFlight) return inFlight;

    const request = getMicrosoftAccessToken(clientId, clientSecret, refreshToken, tenantId, companyId)
        .finally(() => {
            microsoftTokenRefreshInFlight.delete(key);
        });
    microsoftTokenRefreshInFlight.set(key, request);
    return request;
};

const getGoogleAccessToken = async (clientId: string, clientSecret: string, refreshToken: string) => {
    try {
        const response = await axios.post('https://oauth2.googleapis.com/token', {
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: 'refresh_token',
        }, {
            timeout: 30000
        });
        return response.data.access_token;
    } catch (error: any) {
        console.error('❌ Failed to refresh Google Token:', error.response?.data || error.message);
        return null;
    }
};

const toRecipientArray = (to: string | string[]): { emailAddress: { address: string } }[] => {
    const rawList = Array.isArray(to) ? to : [to];
    const addresses: string[] = [];
    for (const item of rawList) {
        if (typeof item === 'string') {
            const parts = item.split(/[,;]/).map(s => s.trim()).filter(Boolean);
            addresses.push(...parts);
        }
    }
    return addresses.map(addr => ({ emailAddress: { address: addr } }));
};

// --- Direct Multi-Provider Dispatchers ---

const sendViaMicrosoftGraphDirect = async (
    to: string, 
    subject: string, 
    html: string, 
    config: any, 
    attachments: any[] = [], 
    cc?: string | string[], 
    bcc?: string | string[]
) => {
    const {
        microsoftClientId,
        microsoftClientSecret,
        microsoftRefreshToken,
        microsoftTenantId,
        defaultFrom,
        companyId,
        useUnifiedMicrosoftIntegration,
    } = config;
    const accessToken =
        !microsoftRefreshToken && useUnifiedMicrosoftIntegration && companyId
            ? await getMicrosoftGraphToken(companyId)
            : await getMicrosoftAccessTokenSingleFlight(
                  microsoftClientId,
                  microsoftClientSecret,
                  microsoftRefreshToken,
                  microsoftTenantId || 'common',
                  companyId
              );

    const fromAddress = defaultFrom;
    const graphAttachments = attachments.map(att => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: att.filename,
        contentBytes: Buffer.isBuffer(att.content) ? att.content.toString('base64') : Buffer.from(att.content).toString('base64'),
        contentType: att.contentType || 'application/octet-stream'
    }));

    const emailData: any = {
        message: {
            subject: subject,
            body: {
                contentType: "HTML",
                content: html
            },
            toRecipients: toRecipientArray(to),
            from: {
                emailAddress: { address: fromAddress }
            },
            attachments: graphAttachments
        },
        saveToSentItems: "true"
    };

    if (cc) {
        emailData.message.ccRecipients = toRecipientArray(cc);
    }
    if (bcc) {
        emailData.message.bccRecipients = toRecipientArray(bcc);
    }

    const headers = {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
    };

    try {
        await axios.post('https://graph.microsoft.com/v1.0/me/sendMail', emailData, { headers, timeout: 30000 });
        console.log(`✅ Email sent via Microsoft Graph API from ${fromAddress} to ${to}`);
        return { messageId: `graph-${Date.now()}`, from: fromAddress };
    } catch (error: any) {
        console.warn('❌ Graph API /me/sendMail failed, retrying shared mailbox endpoint...', error.response?.data?.error?.message || error.message);
        if (fromAddress) {
            try {
                await axios.post(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(fromAddress)}/sendMail`, emailData, { headers, timeout: 30000 });
                console.log(`✅ Email sent via Graph shared mailbox ${fromAddress} to ${to}`);
                return { messageId: `graph-shared-${Date.now()}`, from: fromAddress };
            } catch (retryErr: any) {
                console.error('❌ Graph API shared mailbox send failed:', retryErr.response?.data || retryErr.message);
                throw retryErr;
            }
        }
        throw error;
    }
};

const sendViaGoogleOAuthDirect = async (
    to: string, 
    subject: string, 
    html: string, 
    config: any, 
    attachments: any[] = [], 
    cc?: string | string[], 
    bcc?: string | string[]
) => {
    const { googleClientId, googleClientSecret, googleRefreshToken, defaultFrom } = config;
    const accessToken = await getGoogleAccessToken(googleClientId, googleClientSecret, googleRefreshToken);
    if (!accessToken) {
        throw new Error('Could not retrieve access token for Google Workspace');
    }

    const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        connectionTimeout: 30000,
        greetingTimeout: 30000,
        socketTimeout: 60000,
        auth: {
            type: 'OAuth2',
            user: defaultFrom,
            clientId: googleClientId,
            clientSecret: googleClientSecret,
            refreshToken: googleRefreshToken,
            accessToken
        }
    } as any);

    const senderName = escapeHtml(config.companyName || process.env.COMPANY_NAME || 'Workspace');
    const info = await transporter.sendMail({
        from: `"${senderName}" <${defaultFrom}>`,
        to,
        cc,
        bcc,
        subject,
        html,
        attachments
    });
    return info;
};

const sendViaSESDirect = async (
    to: string, 
    subject: string, 
    html: string, 
    config: any, 
    attachments: any[] = [], 
    cc?: string | string[], 
    bcc?: string | string[]
) => {
    const { sesSmtpHost, sesSmtpPort, sesSmtpUser, sesSmtpPass, defaultFrom } = config;
    const transporter = nodemailer.createTransport({
        host: sesSmtpHost || `email-smtp.${config.sesRegion || 'us-east-1'}.amazonaws.com`,
        port: parseInt(sesSmtpPort || '587'),
        secure: parseInt(sesSmtpPort || '587') === 465,
        connectionTimeout: 30000,
        greetingTimeout: 30000,
        socketTimeout: 60000,
        auth: {
            user: sesSmtpUser,
            pass: sesSmtpPass,
        },
    });

    const senderName = escapeHtml(config.companyName || process.env.COMPANY_NAME || 'Workspace');
    const info = await transporter.sendMail({
        from: `"${senderName}" <${defaultFrom}>`,
        to,
        cc,
        bcc,
        subject,
        html,
        attachments
    });
    return info;
};

const sendViaSendGridDirect = async (
    to: string, 
    subject: string, 
    html: string, 
    config: any, 
    attachments: any[] = [], 
    cc?: string | string[], 
    bcc?: string | string[]
) => {
    const { sendgridApiKey, defaultFrom } = config;
    const senderName = config.companyName || process.env.COMPANY_NAME || 'Workspace';
    
    const sgAttachments = attachments.map(att => ({
        content: Buffer.isBuffer(att.content) ? att.content.toString('base64') : Buffer.from(att.content).toString('base64'),
        filename: att.filename,
        type: att.contentType || 'application/octet-stream',
        disposition: 'attachment'
    }));

    await axios.post('https://api.sendgrid.com/v3/mail/send', {
        personalizations: [{ 
            to: (Array.isArray(to) ? to : [to]).map(e => ({ email: e })),
            cc: cc ? (Array.isArray(cc) ? cc : [cc]).map(e => ({ email: e })) : undefined,
            bcc: bcc ? (Array.isArray(bcc) ? bcc : [bcc]).map(e => ({ email: e })) : undefined
        }],
        from: { email: defaultFrom, name: senderName },
        subject,
        content: [{ type: 'text/html', value: html }],
        attachments: sgAttachments.length > 0 ? sgAttachments : undefined
    }, {
        headers: { Authorization: `Bearer ${sendgridApiKey}` },
        timeout: 30000
    });
};

const sendViaMailgunDirect = async (
    to: string, 
    subject: string, 
    html: string, 
    config: any, 
    attachments: any[] = [], 
    cc?: string | string[], 
    bcc?: string | string[]
) => {
    const { mailgunApiKey, mailgunDomain, mailgunHost, defaultFrom } = config;
    const apiHost = mailgunHost || 'api.mailgun.net';

    const FormData = require('form-data');
    const form = new FormData();
    const senderName = config.companyName || process.env.COMPANY_NAME || 'Workspace';
    form.append('from', `"${senderName}" <${defaultFrom}>`);
    form.append('to', Array.isArray(to) ? to.join(',') : to);
    if (cc) form.append('cc', Array.isArray(cc) ? cc.join(',') : cc);
    if (bcc) form.append('bcc', Array.isArray(bcc) ? bcc.join(',') : bcc);
    form.append('subject', subject);
    form.append('html', html);

    attachments.forEach((att) => {
        const fileContent = Buffer.isBuffer(att.content) ? att.content : Buffer.from(att.content);
        form.append('attachment', fileContent, {
            filename: att.filename,
            contentType: att.contentType || 'application/octet-stream'
        });
    });

    await axios.post(`https://${apiHost}/v3/${mailgunDomain}/messages`, form, {
        headers: {
            ...form.getHeaders(),
            Authorization: `Basic ${Buffer.from(`api:${mailgunApiKey}`).toString('base64')}`
        },
        timeout: 30000
    });
};

const sendViaSMTPDirect = async (
    to: string, 
    subject: string, 
    html: string, 
    config: any, 
    attachments: any[] = [], 
    cc?: string | string[], 
    bcc?: string | string[]
) => {
    const transporter = nodemailer.createTransport({
        host: config.smtpHost || 'smtp.gmail.com',
        port: parseInt(config.smtpPort || '587'),
        secure: config.smtpSecure || false,
        connectionTimeout: 30000,
        greetingTimeout: 30000,
        socketTimeout: 60000,
        auth: {
            user: config.smtpUser,
            pass: config.smtpPass,
        },
    });

    const fromAddress = config.defaultFrom || config.smtpUser;
    const senderName = config.companyName || process.env.COMPANY_NAME || 'Workspace';
    const mailOptions: any = {
        from: `"${senderName}" <${fromAddress}>`,
        to,
        cc,
        bcc,
        subject,
        html,
        attachments
    };

    const info = await transporter.sendMail(mailOptions);
    return info;
};

// --- Dynamic Config Resolver ---

/**
 * Microsoft provider config resolution:
 * - refresh token: stored (encrypted in Company.emailConfig) wins; env MICROSOFT_REFRESH_TOKEN
 *   stays as fallback for old deployments;
 * - client credentials: tenant SSO config (Company.ssoConfig.microsoft) then env.
 * Returns a copy so the Company JSON object is never mutated.
 */
const resolveMicrosoftEmailConfig = (
    rawConfig: Record<string, any>,
    ssoConfig: unknown,
    companyId?: string,
    integrationsConfig?: unknown
): Record<string, any> => {
    const config = { ...rawConfig };
    if (config.provider !== 'microsoft') return config;

    const microsoft =
        ssoConfig && typeof ssoConfig === 'object' ? (ssoConfig as Record<string, any>).microsoft : null;
    const ssoMicrosoft = microsoft && typeof microsoft === 'object' ? microsoft : {};

    if (!config.microsoftClientId) {
        config.microsoftClientId = ssoMicrosoft.clientId || process.env.MICROSOFT_CLIENT_ID || '';
    }
    if (!config.microsoftClientSecret) {
        let storedSecret = '';
        if (ssoMicrosoft.clientSecret) {
            try {
                const decrypted = decryptPII(ssoMicrosoft.clientSecret);
                if (typeof decrypted === 'string' && decrypted !== '[ENCRYPTED]') storedSecret = decrypted;
            } catch {
                console.warn('[EmailService] Stored Microsoft client secret could not be decrypted; falling back to environment.');
            }
        }
        config.microsoftClientSecret = storedSecret || process.env.MICROSOFT_CLIENT_SECRET || '';
    }
    if (!config.microsoftTenantId) {
        config.microsoftTenantId = ssoMicrosoft.tenantId || process.env.MICROSOFT_TENANT_ID || 'common';
    }

    config.useUnifiedMicrosoftIntegration = Boolean(rawConfig.useUnifiedMicrosoftIntegration);

    let storedRefreshToken = '';
    if (!config.useUnifiedMicrosoftIntegration && config.microsoftRefreshToken) {
        try {
            const decrypted = decryptPII(config.microsoftRefreshToken) as string;
            // Sentinel (ENCRYPTION_KEY missing/invalid) ko valid token mat samjho — env fallback chalta rahe.
            if (decrypted && decrypted !== '[ENCRYPTED]' && decrypted !== '[DECRYPTION_FAILED]') {
                storedRefreshToken = decrypted;
            }
        } catch {
            console.warn('[EmailService] Stored Microsoft refresh token could not be decrypted.');
        }
    }
    config.microsoftRefreshToken = config.useUnifiedMicrosoftIntegration
        ? ''
        : storedRefreshToken || process.env.MICROSOFT_REFRESH_TOKEN || '';

    if (companyId) config.companyId = companyId;
    return config;
};

export const resolveEmailConfig = async (companyId?: string, department?: string): Promise<any> => {
    if (companyId) {
        // Perf audit #8: har send par emailConfig dobara DB se nahi (60s TTL;
        // settings save / token rotation par invalidate).
        const company = await getOrSet(`email-config:${companyId}`, TTL.EMAIL_CONFIG, () =>
            prisma.company.findUnique({
                where: { id: companyId },
                select: { name: true, emailConfig: true, ssoConfig: true, integrationsConfig: true }
            })
        );

        if (company?.emailConfig) {
            const config = company.emailConfig as any;
            
            // Check department override
            if (department && config.departments && config.departments[department]) {
                const deptConfig = config.departments[department];
                if (deptConfig && (deptConfig.provider || deptConfig.defaultFrom)) {
                    const defaultConfig = config.default || {};
                    const merged = { ...defaultConfig };
                    for (const key of Object.keys(deptConfig)) {
                        if (deptConfig[key] !== undefined && deptConfig[key] !== null && deptConfig[key] !== '') {
                            merged[key] = deptConfig[key];
                        }
                    }
                    const resolved = resolveMicrosoftEmailConfig(
                        merged,
                        company.ssoConfig,
                        companyId,
                        (company as any).integrationsConfig
                    );
                    if (company.name && !resolved.companyName) resolved.companyName = company.name;
                    return resolved;
                }
            }

            // Fallback to tenant default
            if (config.default && config.default.provider) {
                const resolved = resolveMicrosoftEmailConfig(
                    config.default,
                    company.ssoConfig,
                    companyId,
                    (company as any).integrationsConfig
                );
                if (company.name && !resolved.companyName) resolved.companyName = company.name;
                return resolved;
            }
        }
    }

    // Platform default config
    const provider = process.env.SMTP_SERVICE_PROVIDER === 'MICROSOFT' ? 'microsoft' : 'smtp';
    if (provider === 'microsoft') {
        return {
            provider: 'microsoft',
            defaultFrom: process.env.EMAIL_FROM || process.env.SMTP_USER,
            microsoftTenantId: process.env.MICROSOFT_TENANT_ID || 'common',
            microsoftClientId: process.env.MICROSOFT_CLIENT_ID || '',
            microsoftClientSecret: process.env.MICROSOFT_CLIENT_SECRET || '',
            microsoftRefreshToken: process.env.MICROSOFT_REFRESH_TOKEN || '',
        };
    }

    return {
        provider: 'smtp',
        defaultFrom: process.env.EMAIL_FROM || process.env.SMTP_USER,
        smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
        smtpPort: process.env.SMTP_PORT || '587',
        smtpSecure: process.env.SMTP_SECURE === 'true',
        smtpUser: process.env.SMTP_USER || '',
        smtpPass: process.env.SMTP_PASS || '',
    };
};

export const sendEmailDirect = async (
    to: string | string[],
    subject: string,
    content: string,
    config: any,
    attachments?: any[],
    cc?: string | string[],
    bcc?: string | string[]
) => {
    const provider = config.provider || 'smtp';
    const emailTo = Array.isArray(to) ? to.join(',') : to;

    if (provider === 'microsoft') {
        return await sendViaMicrosoftGraphDirect(emailTo, subject, content, config, attachments, cc, bcc);
    } else if (provider === 'google') {
        return await sendViaGoogleOAuthDirect(emailTo, subject, content, config, attachments, cc, bcc);
    } else if (provider === 'ses') {
        return await sendViaSESDirect(emailTo, subject, content, config, attachments, cc, bcc);
    } else if (provider === 'sendgrid') {
        return await sendViaSendGridDirect(emailTo, subject, content, config, attachments, cc, bcc);
    } else if (provider === 'mailgun') {
        return await sendViaMailgunDirect(emailTo, subject, content, config, attachments, cc, bcc);
    } else {
        return await sendViaSMTPDirect(emailTo, subject, content, config, attachments, cc, bcc);
    }
};

// --- Outbox Queue & Send Methods ---

/**
 * Attachment persistence (audit SVC): the queue payload is the only place
 * attachments used to live, so the 30s sweep and every retry sent the mail
 * without them. Each attachment buffer is uploaded to S3 and the keys are
 * stored on EmailLog.attachments, so any processor can rebuild the mail.
 *
 * Stored keys are logical (`email-attachments/{logId}/{name}`); StorageService
 * physically prefixes tenant files with the companyId, so reads prepend it.
 *
 * If S3 is not configured the upload throws; sendEmail catches it, logs a
 * warning and keeps the old behavior: the mail is still queued with the
 * in-memory attachments, but they are lost on sweep/retry.
 */
const sanitizeAttachmentName = (name?: string): string => {
    const base = path.basename(String(name || 'attachment'));
    const safe = base.replace(/[^\w.\- ]+/g, '_').trim();
    return safe || 'attachment';
};

const persistEmailAttachments = async (logId: string, companyId: string, attachments?: any[]): Promise<void> => {
    const persistable = (attachments || []).filter(att => att && att.content != null);
    if (persistable.length === 0) return;

    const metadata: Array<{ key: string; filename: string; contentType: string; size: number }> = [];

    for (const att of persistable) {
        const filename = sanitizeAttachmentName(att.filename);
        const contentType = att.contentType || 'application/octet-stream';
        // nodemailer treats string content as text unless an encoding is given.
        const buffer = Buffer.isBuffer(att.content)
            ? att.content
            : Buffer.from(att.content, att.encoding || 'utf8');
        const key = `email-attachments/${logId}/${filename}`;

        await StorageService.uploadFile(buffer, key, contentType, companyId);
        metadata.push({ key, filename, contentType, size: buffer.length });
    }

    await prisma.emailLog.update({
        where: { id: logId },
        data: { attachments: metadata as any },
    });
};

/**
 * Rebuilds provider-ready attachments for a queued email. Persisted S3 keys
 * win (they are identical for inline, sweep and retry runs); in-memory
 * attachments are only a fallback when storage is unavailable.
 */
const resolveAttachmentsForSend = async (log: any, inMemory?: any[]): Promise<any[] | undefined> => {
    const stored: Array<{ key: string; filename: string; contentType?: string }> =
        Array.isArray(log.attachments) ? log.attachments : [];

    if (stored.length === 0) return inMemory;

    const fallback = new Map((inMemory || []).map(att => [att.filename, att]));
    const restored: any[] = [];

    for (const att of stored) {
        const buffer = await StorageService.getFileBuffer(`${log.companyId}/${att.key}`, log.companyId);
        if (buffer) {
            restored.push({ filename: att.filename, content: buffer, contentType: att.contentType });
        } else if (fallback.has(att.filename)) {
            restored.push(fallback.get(att.filename));
        } else {
            console.warn(`[EmailQueue] Stored attachment ${att.key} for log ${log.id} could not be fetched; sending without it.`);
        }
    }

    return restored;
};

export const sendEmail = async (
    to: string | string[], 
    subject: string, 
    content: string, 
    attachments?: any[], 
    fromOverride?: string,
    cc?: string | string[],
    bcc?: string | string[],
    isHtml: boolean = true,
    companyId?: string,
    department?: string
) => {
    const resolvedCompanyId = companyId || getCompanyIdFromContext();

    let resolvedDept = department || 'default';
    if (!department && fromOverride) {
        const fromLower = fromOverride.toLowerCase();
        if (fromLower.includes('accounts')) resolvedDept = 'accounts';
        else if (fromLower.includes('billing')) resolvedDept = 'billing';
        else if (fromLower.includes('connect')) resolvedDept = 'connect';
        else if (fromLower.includes('dl')) resolvedDept = 'dl';
        else if (fromLower.includes('info')) resolvedDept = 'info';
        else if (fromLower.includes('careers')) resolvedDept = 'careers';
        else if (fromLower.includes('hr')) resolvedDept = 'hr';
        else if (fromLower.includes('sales')) resolvedDept = 'sales';
        else if (fromLower.includes('support')) resolvedDept = 'support';
        else if (fromLower.includes('marketing')) resolvedDept = 'marketing';
        else if (fromLower.includes('projects')) resolvedDept = 'projects';
        else if (fromLower.includes('legal')) resolvedDept = 'legal';
    }

    const finalCompanyId = resolvedCompanyId;
    if (!finalCompanyId) {
        // PM-5b: pehli company par fallback band - warna dusre tenant ke
        // credentials/identity se mail chali jaati hai. Fail closed + warning.
        console.warn('[Email] companyId missing; email not sent (no first-company fallback).');
        return { messageId: null, status: 'skipped' as const };
    }

    const sender = fromOverride || 'Applizor ERP';
    const recipient = Array.isArray(to) ? to.join(',') : to;
    const ccString = cc ? (Array.isArray(cc) ? cc.join(',') : cc) : null;
    const bccString = bcc ? (Array.isArray(bcc) ? bcc.join(',') : bcc) : null;

    const emailLog = await prisma.emailLog.create({
        data: {
            companyId: finalCompanyId,
            recipient,
            sender,
            subject,
            department: resolvedDept,
            status: 'pending',
            body: isHtml ? content : `<div style="padding-top:20px;font-size:14px;line-height:1.6;color:#334155;white-space:pre-wrap;">${escapeHtml(content)}</div>`,
            attempts: 0,
            cc: ccString,
            bcc: bccString
        }
    });

    // Persist attachment buffers BEFORE enqueueing so the sweep and retries can
    // rebuild them. S3 misconfigured → warn and keep the legacy behavior.
    try {
        await persistEmailAttachments(emailLog.id, finalCompanyId, attachments);
    } catch (error: any) {
        console.warn(
            `[EmailQueue] Could not persist attachments for log ${emailLog.id}; they will not survive sweep/retry:`,
            error?.message || error
        );
    }

    QueueService.enqueueOrExecute(
        'email_dispatch',
        `email-${emailLog.id}`,
        { logId: emailLog.id, attachments, cc, bcc },
        async () => {
            processSingleQueuedEmail(emailLog.id, attachments, cc, bcc).catch(err => {
                console.error(`[EmailQueue] Immediate queue processing failed for log ${emailLog.id}:`, err);
            });
        }
    ).catch(err => {
        console.error('[EmailQueue] Queue dispatch failed:', err);
    });

    return { messageId: emailLog.id, status: 'queued' };
};

export const processSingleQueuedEmail = async (
    logId: string,
    attachments?: any[],
    ccOverride?: string | string[],
    bccOverride?: string | string[]
) => {
    // Atomic claim (audit C-20): BullMQ worker, inline fallback and the 30s sweep
    // can race on the same row. Only the processor that flips pending -> processing
    // may send; everyone else loses the claim and returns.
    const claim = await prisma.emailLog.updateMany({
        where: { id: logId, status: 'pending' },
        data: { status: 'processing', lastAttempt: new Date() }
    });
    if (claim.count === 0) return;

    // Snapshot after the claim; attempts is incremented atomically below
    // (no read-modify-write on the counter).
    const log = await prisma.emailLog.findUnique({
        where: { id: logId }
    });

    if (!log) return;

    await prisma.emailLog.update({
        where: { id: logId },
        data: {
            attempts: { increment: 1 }
        }
    });

    try {
        const config = await resolveEmailConfig(log.companyId, log.department);
        
        const cc = ccOverride !== undefined ? ccOverride : (log.cc ? log.cc.split(',') : undefined);
        const bcc = bccOverride !== undefined ? bccOverride : (log.bcc ? log.bcc.split(',') : undefined);
        const resolvedAttachments = await resolveAttachmentsForSend(log, attachments);

        await sendEmailDirect(
            log.recipient.split(','),
            log.subject,
            log.body || '',
            config,
            resolvedAttachments,
            cc,
            bcc
        );

        await prisma.emailLog.update({
            where: { id: logId },
            data: {
                status: 'sent',
                sentAt: new Date(),
                errorMessage: null
            }
        });
        console.log(`[EmailQueue] Email log ${logId} sent successfully!`);
    } catch (err: any) {
        console.error(`[EmailQueue] Email log ${logId} error:`, err.message);
        // log.attempts is the pre-increment snapshot; this attempt is snapshot + 1.
        const claimedAttempts = log.attempts + 1;
        await prisma.emailLog.update({
            where: { id: logId },
            data: {
                status: claimedAttempts >= 5 ? 'failed' : 'pending',
                errorMessage: err.message || 'Unknown sending error',
                lastAttempt: new Date()
            }
        });
    }
};

export const processEmailQueue = async () => {
    try {
        // Reaper (audit C-20): a crash between claim and completion leaves a row
        // stuck in 'processing'. Return rows with no progress for 10 minutes to the
        // queue; attempts stay unchanged so the max-attempts policy still applies.
        // The 10 min window is deliberately far larger than the worst-case send
        // time: nodemailer socketTimeout is 60 s (connection/greeting 30 s) and
        // every axios call has a 30 s timeout, plus token refresh + Graph retry,
        // so a live processor finishes long before the reaper can touch its row.
        // Without those bounded timeouts a hung send could outlive the window and
        // be re-sent by the reaper (duplicate send).
        const stuckCutoff = new Date(Date.now() - 10 * 60 * 1000);
        await prisma.emailLog.updateMany({
            where: { status: 'processing', lastAttempt: { lt: stuckCutoff } },
            data: { status: 'pending' }
        });

        const pendingEmails = await prisma.emailLog.findMany({
            where: {
                status: 'pending',
                attempts: { lt: 5 }
            },
            take: 10
        });

        if (pendingEmails.length === 0) return;

        console.log(`[EmailQueue] Background worker processing ${pendingEmails.length} pending emails...`);

        for (const email of pendingEmails) {
            await processSingleQueuedEmail(email.id);
        }
    } catch (error) {
        console.error('[EmailQueue] Worker error:', error);
    }
};

export const initEmailQueue = () => {
    console.log('[EmailQueue] Initializing background email processor worker...');

    // Register BullMQ Worker with bypassed request context
    QueueService.registerWorker('email_dispatch', async (job) => {
        await runWithoutCompanyContext(async () => {
            await processSingleQueuedEmail(job.data.logId, job.data.attachments, job.data.cc, job.data.bcc);
        });
    });

    // Fallback interval processor
    setInterval(processEmailQueue, 30000);
};

export const getCompanyName = async (companyId?: string) => {
    const fallbackName = process.env.COMPANY_NAME || 'Applizor Softech LLP';
    if (!companyId) {
        console.warn('[Email] getCompanyName: companyId missing; static fallback (no first-company lookup).');
        return fallbackName;
    }
    const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { name: true }
    });
    if (!company?.name) {
        console.warn(`[Email] getCompanyName: company ${companyId} not found; static fallback.`);
        return fallbackName;
    }
    return company.name;
};

export const getCompanyEmail = async (companyId?: string) => {
    const fallbackEmail = process.env.EMAIL_FROM || process.env.SMTP_USER;
    if (!companyId) {
        console.warn('[Email] getCompanyEmail: companyId missing; env fallback (no first-company lookup).');
        return fallbackEmail;
    }
    const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { email: true }
    });
    if (!company?.email) {
        console.warn(`[Email] getCompanyEmail: company ${companyId} not found; env fallback.`);
        return fallbackEmail;
    }
    return company.email;
};

// ─── SHARED STYLES ──────────────────────────────────────────────────────────
const EMAIL_SHARED_STYLES = `
    body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F1F5F9; color: #1E293B; -webkit-font-smoothing: antialiased; }
    table { border-collapse: collapse; }
    a { color: #2563EB; }
    .email-wrapper { background-color: #F1F5F9; padding: 28px 16px; }
    .email-container { max-width: 600px; margin: 0 auto; background-color: #FFFFFF; border-radius: 12px; border: 1px solid #E2E8F0; overflow: hidden; }
    .email-body { padding: 24px 32px 28px; color: #334155; font-size: 14px; line-height: 1.65; }
    .email-body p { margin: 0 0 12px 0; }
    .greeting { font-size: 14px; color: #334155; line-height: 1.65; margin: 0 0 14px 0; }
    .data-card { width: 100%; border: 1px solid #E2E8F0; border-radius: 10px; overflow: hidden; margin: 16px 0 20px; background-color: #FFFFFF; }
    .data-card-header { padding: 10px 16px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; border-bottom: 1px solid #E2E8F0; }
    .quote-block { border-radius: 8px; padding: 14px 16px; margin: 16px 0 20px; font-size: 13.5px; line-height: 1.65; background-color: #F8FAFC; border: 1px solid #E2E8F0; color: #334155; }
    .amount-block { border-radius: 10px; padding: 18px 20px; text-align: center; margin: 16px 0 20px; }
    .amount-label { font-size: 10px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; margin-bottom: 6px; }
    .amount-value { font-size: 30px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.1; }
    .amount-currency { font-size: 14px; font-weight: 700; vertical-align: super; margin-right: 3px; }
    .cta-wrap { text-align: center; padding: 8px 0 4px; }
    .cta-btn { display: inline-block; padding: 12px 26px; border-radius: 8px; font-size: 13px; font-weight: 600; text-decoration: none; color: #FFFFFF !important; }
    .badge { display: inline-block; padding: 3px 9px; border-radius: 5px; font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .badge-todo { background-color: #F1F5F9; color: #475569; }
    .badge-in-progress, .badge-doing { background-color: #E0F2FE; color: #0369A1; }
    .badge-done, .badge-completed { background-color: #DCFCE7; color: #15803D; }
    .badge-urgent, .badge-high { background-color: #FEE2E2; color: #B91C1C; }
    .badge-medium { background-color: #FEF3C7; color: #92400E; }
    .badge-low { background-color: #ECFDF5; color: #047857; }
    .badge-review { background-color: #F5F3FF; color: #6D28D9; }
    .badge-approved { background-color: #DCFCE7; color: #15803D; }
    .badge-rejected, .badge-declined { background-color: #FEE2E2; color: #B91C1C; }
    .badge-pending { background-color: #FEF3C7; color: #92400E; }
    .divider { height: 1px; background-color: #F1F5F9; margin: 18px 0; }
    .email-footer { background-color: #F8FAFC; border-top: 1px solid #E2E8F0; padding: 18px 32px; }
    @media only screen and (max-width: 620px) {
      .email-wrapper { padding: 12px 8px !important; }
      .email-pad { padding-left: 20px !important; padding-right: 20px !important; }
    }
`;

// ─── THEME CONFIGS ───────────────────────────────────────────────────────────
type EmailTheme = {
    solidBg: string;
    heroBg: string;
    heroText: string;
    heroLabelBg: string;
    heroLabel: string;
    cardHeaderBg: string;
    cardHeaderText: string;
    ctaBg: string;
    accentBorder: string;
};

const THEMES: Record<string, EmailTheme> = {
    task:        { solidBg: '#0F172A', heroBg: 'linear-gradient(135deg, #0F172A 0%, #1E3A5F 100%)', heroText: '#FFFFFF', heroLabelBg: '#1E293B', heroLabel: '#93C5FD', cardHeaderBg: '#F0F9FF', cardHeaderText: '#0369A1', ctaBg: '#0284C7', accentBorder: '#38BDF8' },
    reminder:    { solidBg: '#7C2D12', heroBg: 'linear-gradient(135deg, #7C2D12 0%, #B45309 100%)', heroText: '#FFFFFF', heroLabelBg: '#9A3412', heroLabel: '#FED7AA', cardHeaderBg: '#FFF7ED', cardHeaderText: '#9A3412', ctaBg: '#EA580C', accentBorder: '#FB923C' },
    mention:     { solidBg: '#4C1D95', heroBg: 'linear-gradient(135deg, #3B0764 0%, #6D28D9 100%)', heroText: '#FFFFFF', heroLabelBg: '#5B21B6', heroLabel: '#DDD6FE', cardHeaderBg: '#F5F3FF', cardHeaderText: '#6D28D9', ctaBg: '#7C3AED', accentBorder: '#A78BFA' },
    invoice:     { solidBg: '#064E3B', heroBg: 'linear-gradient(135deg, #064E3B 0%, #047857 100%)', heroText: '#FFFFFF', heroLabelBg: '#065F46', heroLabel: '#A7F3D0', cardHeaderBg: '#ECFDF5', cardHeaderText: '#065F46', ctaBg: '#059669', accentBorder: '#34D399' },
    quotation:   { solidBg: '#1E3A8A', heroBg: 'linear-gradient(135deg, #172554 0%, #1D4ED8 100%)', heroText: '#FFFFFF', heroLabelBg: '#1E40AF', heroLabel: '#BFDBFE', cardHeaderBg: '#EFF6FF', cardHeaderText: '#1E40AF', ctaBg: '#2563EB', accentBorder: '#60A5FA' },
    contract:    { solidBg: '#1E293B', heroBg: 'linear-gradient(135deg, #0F172A 0%, #334155 100%)', heroText: '#FFFFFF', heroLabelBg: '#334155', heroLabel: '#E2E8F0', cardHeaderBg: '#F8FAFC', cardHeaderText: '#1E293B', ctaBg: '#0F172A', accentBorder: '#64748B' },
    leave:       { solidBg: '#0C4A6E', heroBg: 'linear-gradient(135deg, #0F172A 0%, #0369A1 100%)', heroText: '#FFFFFF', heroLabelBg: '#075985', heroLabel: '#BAE6FD', cardHeaderBg: '#F0F9FF', cardHeaderText: '#0C4A6E', ctaBg: '#0284C7', accentBorder: '#38BDF8' },
    hr:          { solidBg: '#312E81', heroBg: 'linear-gradient(135deg, #1E1B4B 0%, #4338CA 100%)', heroText: '#FFFFFF', heroLabelBg: '#3730A3', heroLabel: '#C7D2FE', cardHeaderBg: '#EEF2FF', cardHeaderText: '#3730A3', ctaBg: '#4F46E5', accentBorder: '#818CF8' },
    payslip:     { solidBg: '#14532D', heroBg: 'linear-gradient(135deg, #052E16 0%, #15803D 100%)', heroText: '#FFFFFF', heroLabelBg: '#166534', heroLabel: '#BBF7D0', cardHeaderBg: '#F0FDF4', cardHeaderText: '#14532D', ctaBg: '#16A34A', accentBorder: '#4ADE80' },
    support:     { solidBg: '#7F1D1D', heroBg: 'linear-gradient(135deg, #450A0A 0%, #991B1B 100%)', heroText: '#FFFFFF', heroLabelBg: '#991B1B', heroLabel: '#FECACA', cardHeaderBg: '#FEF2F2', cardHeaderText: '#991B1B', ctaBg: '#DC2626', accentBorder: '#F87171' },
    crm:         { solidBg: '#065F46', heroBg: 'linear-gradient(135deg, #064E3B 0%, #0F766E 100%)', heroText: '#FFFFFF', heroLabelBg: '#047857', heroLabel: '#A7F3D0', cardHeaderBg: '#ECFDF5', cardHeaderText: '#065F46', ctaBg: '#0D9488', accentBorder: '#2DD4BF' },
    asset:       { solidBg: '#2E1065', heroBg: 'linear-gradient(135deg, #1E1B4B 0%, #5B21B6 100%)', heroText: '#FFFFFF', heroLabelBg: '#4C1D95', heroLabel: '#DDD6FE', cardHeaderBg: '#F5F3FF', cardHeaderText: '#5B21B6', ctaBg: '#7C3AED', accentBorder: '#A78BFA' },
    document:    { solidBg: '#164E63', heroBg: 'linear-gradient(135deg, #083344 0%, #0E7490 100%)', heroText: '#FFFFFF', heroLabelBg: '#155E75', heroLabel: '#A5F3FC', cardHeaderBg: '#ECFEFF', cardHeaderText: '#155E75', ctaBg: '#0891B2', accentBorder: '#22D3EE' },
    interview:   { solidBg: '#1F2937', heroBg: 'linear-gradient(135deg, #111827 0%, #374151 100%)', heroText: '#FFFFFF', heroLabelBg: '#374151', heroLabel: '#E5E7EB', cardHeaderBg: '#F9FAFB', cardHeaderText: '#374151', ctaBg: '#111827', accentBorder: '#6B7280' },
    performance: { solidBg: '#7F1D1D', heroBg: 'linear-gradient(135deg, #450A0A 0%, #991B1B 100%)', heroText: '#FFFFFF', heroLabelBg: '#991B1B', heroLabel: '#FECACA', cardHeaderBg: '#FEF2F2', cardHeaderText: '#991B1B', ctaBg: '#B91C1C', accentBorder: '#F87171' },
    exit:        { solidBg: '#27272A', heroBg: 'linear-gradient(135deg, #18181B 0%, #3F3F46 100%)', heroText: '#FFFFFF', heroLabelBg: '#3F3F46', heroLabel: '#E4E4E7', cardHeaderBg: '#FAFAFA', cardHeaderText: '#3F3F46', ctaBg: '#3F3F46', accentBorder: '#A1A1AA' },
    default:     { solidBg: '#0F172A', heroBg: 'linear-gradient(135deg, #0F172A 0%, #1E293B 100%)', heroText: '#FFFFFF', heroLabelBg: '#1E293B', heroLabel: '#CBD5E1', cardHeaderBg: '#F8FAFC', cardHeaderText: '#334155', ctaBg: '#0F172A', accentBorder: '#94A3B8' },
};

// ─── BULLETPROOF TABLE-BASED PREMIUM TEMPLATE ───────────────────────────────
export const getBaseTemplate = (
    title: string,
    content: string,
    companyName: string,
    actionLabel?: string,
    actionUrl?: string,
    opts?: { themeKey?: string; heroLabel?: string; heroSub?: string }
) => {
    const themeKey = opts?.themeKey || 'default';
    const t = THEMES[themeKey] || THEMES['default'];
    const heroLabel = opts?.heroLabel || 'Notification';
    const heroSub = opts?.heroSub || '';
    const safeTitle = escapeHtml(title);
    const safeCompany = escapeHtml(companyName || 'Workspace');
    const safeHeroLabel = escapeHtml(heroLabel);
    const safeHeroSub = heroSub ? escapeHtml(heroSub) : '';
    const safeActionUrl = actionUrl ? escapeHtml(actionUrl) : '';
    const safeActionLabel = actionLabel ? escapeHtml(actionLabel) : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>${safeTitle} — ${safeCompany}</title>
  <style>${EMAIL_SHARED_STYLES}</style>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1E293B;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-wrapper" style="width:100%;background-color:#F1F5F9;padding:28px 16px;">
  <tr>
    <td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="email-container" style="width:100%;max-width:600px;background-color:#FFFFFF;border-radius:12px;border:1px solid #E2E8F0;overflow:hidden;">

        <!-- TOP ACCENT + COMPANY BAR -->
        <tr>
          <td bgcolor="${t.solidBg}" class="email-pad" style="background-color:${t.solidBg};border-top:4px solid ${t.accentBorder};padding:14px 32px;border-bottom:1px solid rgba(255,255,255,0.08);">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td align="left" style="font-size:13px;font-weight:700;color:#FFFFFF;letter-spacing:0.01em;">
                  ${safeCompany}
                </td>
                <td align="right">
                  <span style="display:inline-block;padding:3px 10px;border-radius:999px;background-color:${t.heroLabelBg};color:${t.heroLabel};font-size:10px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;">${safeHeroLabel}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- HERO -->
        <tr>
          <td bgcolor="${t.solidBg}" class="email-pad" style="background-color:${t.solidBg};background:${t.heroBg};padding:26px 32px 28px;">
            <div style="font-size:21px;font-weight:700;line-height:1.25;letter-spacing:-0.01em;color:${t.heroText};margin:0;">${safeTitle}</div>
            ${safeHeroSub ? `<div style="font-size:13px;font-weight:400;line-height:1.45;color:rgba(255,255,255,0.85);margin-top:6px;">${safeHeroSub}</div>` : ''}
          </td>
        </tr>

        <!-- BODY -->
        <tr>
          <td class="email-body email-pad" style="padding:24px 32px 28px;color:#334155;font-size:14px;line-height:1.65;">
            ${content}
            ${safeActionLabel && safeActionUrl ? `
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;">
              <tr>
                <td align="center" style="padding:4px 0;">
                  <a href="${safeActionUrl}" class="cta-btn" style="display:inline-block;padding:12px 28px;border-radius:8px;background-color:${t.ctaBg};color:#FFFFFF !important;font-size:13px;font-weight:600;text-decoration:none;letter-spacing:0.01em;">${safeActionLabel} &rarr;</a>
                </td>
              </tr>
            </table>` : ''}
          </td>
        </tr>

        <!-- FOOTER -->
        <tr>
          <td class="email-footer email-pad" style="background-color:#F8FAFC;border-top:1px solid #E2E8F0;padding:18px 32px;">
            <div style="font-size:12px;font-weight:700;color:#475569;margin-bottom:4px;">${safeCompany}</div>
            <div style="font-size:11px;color:#94A3B8;line-height:1.55;">
              &copy; ${new Date().getFullYear()} ${safeCompany}. This is an automated notification — please do not reply directly unless specified.
            </div>
          </td>
        </tr>

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
};

export const sendInvoiceEmail = async (to: string, invoiceData: any, pdfBuffer?: Buffer, isReminder?: boolean, publicUrl?: string) => {
    // Respect client notification preference
    if (invoiceData.client && invoiceData.client.receiveNotifications === false) {
        console.log(`ℹ️ Client ${invoiceData.client.name} has notifications disabled. Skipping invoice email.`);
        return { messageId: 'skipped-pref' };
    }

    const companyName = await getCompanyName(invoiceData.companyId);
    const typeLabel = invoiceData.type === 'quotation' ? 'Quotation' : 'Invoice';
    const title = isReminder ? 'Payment Reminder' : `${typeLabel} Received`;
    
    // Template resolution (D11-B4): registry contract + shared renderer.
    const templateType = isReminder ? 'invoice_followup' : 'invoice';
    const actionUrl = invoiceData.customPaymentUrl || publicUrl;
    const templateEmail = await buildTemplateEmail(invoiceData.companyId, templateType, {
        companyName,
        clientName: invoiceData.client?.name || 'Valued Client',
        invoiceNumber: invoiceData.invoiceNumber,
        typeLabel,
        amount: `${invoiceData.currency} ${Number(invoiceData.total).toLocaleString()}`,
        dueDate: new Date(invoiceData.dueDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
        publicUrl: actionUrl || '',
        invoiceUrl: actionUrl || '',
        description: invoiceData.description || ''
    });

    let subject = '';
    let content = '';

    if (templateEmail) {
        subject = templateEmail.subject;
        content = templateEmail.bodyHtml;
    } else {
        // Fallback to hardcoded template
        subject = isReminder
            ? `Reminder: ${typeLabel} #${invoiceData.invoiceNumber} is due — ${companyName}`
            : `${typeLabel} #${invoiceData.invoiceNumber} — ${companyName}`;

        content = `
            <p class="greeting" style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(invoiceData.client?.name || 'Valued Client')}</strong>,</p>
            <p class="greeting" style="margin:0 0 16px 0;">${isReminder ? 'This is a friendly payment reminder. The following invoice is currently due. Please arrange payment at your earliest convenience.' : 'We are sharing your invoice details below. A PDF copy is attached for your records.'}</p>
            <div class="amount-block" style="background:${isReminder ? '#FFF7ED' : '#ECFDF5'};border:1px solid ${isReminder ? '#FED7AA' : '#A7F3D0'};border-radius:10px;padding:18px 20px;text-align:center;margin:16px 0 20px;">
              <div class="amount-label" style="color:${isReminder ? '#9A3412' : '#065F46'};font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;margin-bottom:6px;">Amount ${isReminder ? 'Due' : 'Total'}</div>
              <div class="amount-value" style="color:${isReminder ? '#7C2D12' : '#064E3B'};font-size:28px;font-weight:800;line-height:1.15;">
                <span class="amount-currency">${escapeHtml(invoiceData.currency)}</span> ${Number(invoiceData.total).toLocaleString()}
              </div>
            </div>
            ${renderEmailDataCard(
                `${typeLabel} Details`,
                [
                    { label: `${typeLabel} No.`, valueHtml: `#${escapeHtml(invoiceData.invoiceNumber)}` },
                    {
                        label: 'Due Date',
                        valueHtml: `<span style="color:${isReminder ? '#DC2626' : '#0F172A'};font-weight:${isReminder ? '700' : '600'};">${formatEmailDate(invoiceData.dueDate)}</span>`,
                    },
                    ...(invoiceData.description ? [{ label: 'Description', valueHtml: escapeHtml(invoiceData.description) }] : []),
                ],
                isReminder ? '#FFF7ED' : '#ECFDF5',
                isReminder ? '#9A3412' : '#065F46'
            )}
            <p style="font-size:13px;color:#64748B;margin:0;">Thank you for choosing <strong>${escapeHtml(companyName)}</strong>. We value your business.</p>
        `;
    }

    const html = getBaseTemplate(title, content, companyName, actionUrl ? `View & Pay ${typeLabel}` : undefined, actionUrl, {
        themeKey: isReminder ? 'reminder' : 'invoice',
        heroLabel: isReminder ? 'Payment Reminder' : 'Finance',
        heroSub: `${typeLabel} #${invoiceData.invoiceNumber}`
    });

    const attachments = pdfBuffer ? [{
        filename: `${invoiceData.invoiceNumber}.pdf`,
        content: pdfBuffer
    }] : [];

    return sendEmail(to, subject, html, attachments, undefined, undefined, undefined, true, invoiceData.companyId, 'billing');
};

// Send Quotation Email to Client
export const sendQuotationToClient = async (quotationData: any, publicUrl: string) => {
    if (quotationData.client && quotationData.client.receiveNotifications === false) {
        console.log(`ℹ️ Client ${quotationData.client.name} has notifications disabled. Skipping quotation email.`);
        return { messageId: 'skipped-pref' };
    }

    const companyName = await getCompanyName(quotationData.companyId);
    const clientName = quotationData.lead?.name || quotationData.client?.name || 'Valued Client';

    // Template resolution (D11-B4)
    const templateEmail = await buildTemplateEmail(quotationData.companyId, 'quotation', {
        companyName,
        clientName,
        quotationNumber: quotationData.quotationNumber,
        amount: `${quotationData.currency} ${Number(quotationData.total).toLocaleString()}`,
        validUntil: quotationData.validUntil ? new Date(quotationData.validUntil).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'N/A',
        publicUrl: publicUrl || '',
        quotationUrl: publicUrl || ''
    });

    let subject = '';
    let content = '';

    if (templateEmail) {
        subject = templateEmail.subject;
        content = templateEmail.bodyHtml;
    } else {
        // Fallback to hardcoded template
        subject = `Quotation #${quotationData.quotationNumber} from ${companyName}`;

        content = `
            <p class="greeting" style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(clientName)}</strong>,</p>
            <p class="greeting" style="margin:0 0 16px 0;">We are pleased to present our formal quotation. Our team has carefully mapped out your requirements to ensure the highest quality of service. Please review the details below.</p>
            <div class="amount-block" style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:18px 20px;text-align:center;margin:16px 0 20px;">
              <div class="amount-label" style="color:#1E40AF;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;margin-bottom:6px;">Total Estimate</div>
              <div class="amount-value" style="color:#1E3A8A;font-size:28px;font-weight:800;line-height:1.15;">
                <span class="amount-currency">${escapeHtml(quotationData.currency)}</span> ${Number(quotationData.total).toLocaleString()}
              </div>
            </div>
            ${renderEmailDataCard(
                'Quotation Summary',
                [
                    { label: 'Quotation No.', valueHtml: `#${escapeHtml(quotationData.quotationNumber)}` },
                    { label: 'Prepared For', valueHtml: escapeHtml(clientName) },
                    { label: 'Prepared By', valueHtml: escapeHtml(companyName) },
                    ...(quotationData.validUntil ? [{ label: 'Valid Until', valueHtml: formatEmailDate(quotationData.validUntil) }] : []),
                ],
                '#EFF6FF',
                '#1E40AF'
            )}
            <p style="font-size:13px;color:#64748B;margin:0;">You can review the full breakdown and accept this quotation digitally using the button below.</p>
        `;
    }

    const html = getBaseTemplate('Formal Quotation', content, companyName, 'Review & Accept Quotation', publicUrl, {
        themeKey: 'quotation',
        heroLabel: 'Proposal',
        heroSub: `Quotation #${quotationData.quotationNumber}`
    });
    return sendEmail(quotationData.lead?.email || quotationData.client?.email, subject, html, [], undefined, undefined, undefined, true, quotationData.companyId, 'sales');
};

// Send Contract Notification to Client
export const sendContractNotification = async (contract: any, publicUrl: string) => {
    if (contract.client && contract.client.receiveNotifications === false) {
        console.log(`ℹ️ Client ${contract.client.name} has notifications disabled. Skipping contract email.`);
        return { messageId: 'skipped-pref' };
    }

    const companyName = await getCompanyName(contract.companyId);

    // Template resolution (D11-B4)
    const templateEmail = await buildTemplateEmail(contract.companyId, 'contract', {
        companyName,
        clientName: contract.client.name,
        contractTitle: contract.title,
        publicUrl: publicUrl || '',
        contractUrl: publicUrl || ''
    });

    let subject = '';
    let content = '';

    if (templateEmail) {
        subject = templateEmail.subject;
        content = templateEmail.bodyHtml;
    } else {
        // Fallback to hardcoded template
        subject = `Action Required: Contract for Review — ${companyName}`;

        content = `
            <p class="greeting" style="margin:0 0 12px 0;">Hello <strong>${escapeHtml(contract.client.name)}</strong>,</p>
            <p class="greeting" style="margin:0 0 16px 0;">A formal service agreement has been prepared for you. Please review the terms carefully and provide your digital signature at your earliest convenience.</p>
            ${renderEmailDataCard(
                'Contract Details',
                [
                    { label: 'Document Title', valueHtml: escapeHtml(contract.title) },
                    { label: 'Prepared By', valueHtml: escapeHtml(companyName) },
                    { label: 'Status', valueHtml: '<span style="display:inline-block;padding:3px 9px;border-radius:5px;font-size:10.5px;font-weight:700;text-transform:uppercase;background-color:#FEF3C7;color:#92400E;">Awaiting Signature</span>' },
                    { label: 'Date Issued', valueHtml: formatEmailDate(new Date()) },
                ],
                '#F8FAFC',
                '#1E293B'
            )}
            <p style="font-size:13px;color:#64748B;margin:0;">Use the secure link below to read the full document and apply your digital signature. No downloads required.</p>
        `;
    }

    const html = getBaseTemplate('Contract for Review & Signature', content, companyName, 'View & Sign Contract', publicUrl, {
        themeKey: 'contract',
        heroLabel: 'Legal Document',
        heroSub: contract.title
    });
    return sendEmail(contract.client.email, subject, html, [], undefined, undefined, undefined, true, contract.companyId, 'legal');
};

// Send Contract Reminder/Follow-up to Client
export const sendContractReminder = async (contract: any, publicUrl: string) => {
    if (contract.client && contract.client.receiveNotifications === false) {
        console.log(`ℹ️ Client ${contract.client.name} has notifications disabled. Skipping contract reminder email.`);
        return { messageId: 'skipped-pref' };
    }

    const companyName = await getCompanyName(contract.companyId);

    // Template resolution (D11-B4)
    const templateEmail = await buildTemplateEmail(contract.companyId, 'contract_followup', {
        companyName,
        clientName: contract.client.name,
        contractTitle: contract.title,
        publicUrl: publicUrl || '',
        contractUrl: publicUrl || ''
    });

    let subject = '';
    let content = '';

    if (templateEmail) {
        subject = templateEmail.subject;
        content = templateEmail.bodyHtml;
    } else {
        // Fallback to hardcoded template
        subject = `Reminder: Action Required — Contract Review is Pending — ${companyName}`;

        content = `
            <p class="greeting" style="margin:0 0 12px 0;">Hello <strong>${escapeHtml(contract.client.name)}</strong>,</p>
            <p class="greeting" style="margin:0 0 16px 0;">This is a friendly reminder that the service agreement prepared for you is still awaiting review and signature. Please review and sign at your earliest convenience.</p>
            ${renderEmailDataCard(
                'Contract Details',
                [
                    { label: 'Document Title', valueHtml: escapeHtml(contract.title) },
                    { label: 'Prepared By', valueHtml: escapeHtml(companyName) },
                    { label: 'Status', valueHtml: '<span style="display:inline-block;padding:3px 9px;border-radius:5px;font-size:10.5px;font-weight:700;text-transform:uppercase;background-color:#FEF3C7;color:#92400E;">Awaiting Signature</span>' },
                ],
                '#FFF7ED',
                '#9A3412'
            )}
            <p style="font-size:13px;color:#64748B;margin:0;">Please use the secure link below to complete the signing process.</p>
        `;
    }

    const html = getBaseTemplate('Contract Signature Pending', content, companyName, 'View & Sign Contract', publicUrl, {
        themeKey: 'contract',
        heroLabel: 'Follow-up',
        heroSub: contract.title
    });
    return sendEmail(contract.client.email, subject, html, [], undefined, undefined, undefined, true, contract.companyId, 'legal');
};

// Send Notification to Company when Client signs
export const sendContractSignedNotificationToCompany = async (contract: any) => {
    const companyName = await getCompanyName(contract.companyId);
    const subject = `Contract Signed: ${contract.title} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">The contract <strong>${escapeHtml(contract.title)}</strong> has been digitally signed by the client. The signed record is available in your CRM dashboard.</p>
        ${renderEmailDataCard(
            'Signing Details',
            [
                { label: 'Document', valueHtml: escapeHtml(contract.title) },
                { label: 'Signed By', valueHtml: escapeHtml(contract.signerName || contract.client?.name || 'Client') },
                { label: 'Signed At', valueHtml: formatEmailDate(contract.signedAt, true) },
                ...(contract.signerIp ? [{ label: 'IP Address', valueHtml: `<span style="font-family:monospace;font-size:12px;">${escapeHtml(contract.signerIp)}</span>` }] : []),
                { label: 'Status', valueHtml: '<span style="display:inline-block;padding:3px 9px;border-radius:5px;font-size:10.5px;font-weight:700;text-transform:uppercase;background-color:#DCFCE7;color:#15803D;">Signed</span>' },
            ],
            '#ECFDF5',
            '#065F46'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">You can now download the final signed PDF from your contracts workspace.</p>
    `;

    const html = getBaseTemplate('Contract Signed', content, companyName, 'View Signed Contract', `${appBaseUrl()}/crm/contracts/${contract.id}`, {
        themeKey: 'contract',
        heroLabel: 'Contract Update',
        heroSub: contract.title
    });
    const companyEmail = contract.company?.email || (await getCompanyEmail(contract.companyId));
    if (!companyEmail) return;

    return sendEmail(companyEmail, subject, html, [], undefined, undefined, undefined, true, contract.companyId, 'legal');
};

// Send Acceptance Confirmation to Client
export const sendQuotationAcceptanceToClient = async (quotationData: any) => {
    if (quotationData.client && quotationData.client.receiveNotifications === false) {
        console.log(`ℹ️ Client ${quotationData.clientName} has notifications disabled. Skipping acceptance email.`);
        return { messageId: 'skipped-pref' };
    }

    const companyName = await getCompanyName(quotationData.companyId);
    const subject = `Quotation Accepted — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(quotationData.clientName)}</strong>,</p>
        <p class="greeting" style="margin:0 0 16px 0;">Thank you for accepting our quotation. We have received your digital confirmation and our team will reach out shortly with the next steps.</p>
        ${renderEmailDataCard(
            'Acceptance Summary',
            [
                { label: 'Quotation No.', valueHtml: `#${escapeHtml(quotationData.quotationNumber)}` },
                { label: 'Accepted On', valueHtml: formatEmailDate(quotationData.clientAcceptedAt, true) },
                { label: 'Total Amount', valueHtml: `<span style="font-weight:800;color:#065F46;">${escapeHtml(quotationData.currency)} ${Number(quotationData.total).toLocaleString()}</span>` },
                { label: 'Status', valueHtml: '<span style="display:inline-block;padding:3px 9px;border-radius:5px;font-size:10.5px;font-weight:700;text-transform:uppercase;background-color:#DCFCE7;color:#15803D;">Accepted</span>' },
            ],
            '#ECFDF5',
            '#065F46'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">It is a pleasure partnering with you. Our team will be in touch very soon.</p>
    `;

    const html = getBaseTemplate('Quotation Accepted', content, companyName, undefined, undefined, {
        themeKey: 'quotation',
        heroLabel: 'Confirmation',
        heroSub: `Quotation #${quotationData.quotationNumber}`
    });
    return sendEmail(quotationData.clientEmail, subject, html, [], undefined, undefined, undefined, true, quotationData.companyId, 'sales');
};

// Send Acceptance Notification to Company
export const sendQuotationAcceptanceToCompany = async (quotationData: any) => {
    const companyName = await getCompanyName(quotationData.companyId);
    const subject = `Quotation Accepted by ${quotationData.clientName} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;"><strong>${escapeHtml(quotationData.clientName)}</strong> has officially accepted quotation <strong>#${escapeHtml(quotationData.quotationNumber)}</strong>.</p>
        <div class="amount-block" style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:18px 20px;text-align:center;margin:16px 0 20px;">
          <div class="amount-label" style="color:#1E40AF;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;margin-bottom:6px;">Deal Value</div>
          <div class="amount-value" style="color:#1E3A8A;font-size:28px;font-weight:800;line-height:1.15;"><span class="amount-currency">${escapeHtml(quotationData.currency)}</span> ${Number(quotationData.total).toLocaleString()}</div>
        </div>
        ${renderEmailDataCard(
            'Deal Details',
            [
                { label: 'Client', valueHtml: escapeHtml(quotationData.clientName) },
                { label: 'Quotation No.', valueHtml: `#${escapeHtml(quotationData.quotationNumber)}` },
                { label: 'Accepted On', valueHtml: formatEmailDate(quotationData.clientAcceptedAt, true) },
                ...(quotationData.clientComments ? [{ label: 'Client Note', valueHtml: `<span style="font-style:italic;">"${escapeHtml(quotationData.clientComments)}"</span>` }] : []),
            ],
            '#EFF6FF',
            '#1E40AF'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">The accepted quotation is ready in your workspace for invoicing and project kickoff.</p>
    `;

    const html = getBaseTemplate('Quotation Accepted', content, companyName, 'View Quotation', `${appBaseUrl()}/quotations/${quotationData.id}`, {
        themeKey: 'quotation',
        heroLabel: 'Sales Win',
        heroSub: `${quotationData.clientName} accepted the proposal`
    });
    const companyEmail = quotationData.company?.email || (await getCompanyEmail(quotationData.companyId));
    if (!companyEmail) return;

    return sendEmail(companyEmail, subject, html, [], undefined, undefined, undefined, true, quotationData.companyId, 'sales');
};

// Send Rejection Notification to Company
export const sendQuotationRejectionToCompany = async (quotationData: any) => {
    const companyName = await getCompanyName(quotationData.companyId);
    const subject = `Quotation Declined by ${quotationData.clientName} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Quotation <strong>#${escapeHtml(quotationData.quotationNumber)}</strong> was declined by <strong>${escapeHtml(quotationData.clientName)}</strong>. We recommend following up to review their feedback.</p>
        ${renderEmailDataCard(
            'Rejection Details',
            [
                { label: 'Client', valueHtml: escapeHtml(quotationData.clientName) },
                { label: 'Quotation No.', valueHtml: `#${escapeHtml(quotationData.quotationNumber)}` },
                { label: 'Declined On', valueHtml: formatEmailDate(quotationData.clientRejectedAt, true) },
                { label: 'Status', valueHtml: '<span style="display:inline-block;padding:3px 9px;border-radius:5px;font-size:10.5px;font-weight:700;text-transform:uppercase;background-color:#FEE2E2;color:#B91C1C;">Declined</span>' },
                {
                    label: 'Reason',
                    valueHtml: quotationData.clientComments
                        ? `<span style="font-style:italic;color:#DC2626;">"${escapeHtml(quotationData.clientComments)}"</span>`
                        : '<span style="color:#94A3B8;font-style:italic;">No reason provided</span>',
                },
            ],
            '#FEF2F2',
            '#991B1B'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">Consider revising the quote or scheduling a quick follow-up call.</p>
    `;

    const html = getBaseTemplate('Quotation Declined', content, companyName, 'View Quotation', `${appBaseUrl()}/quotations/${quotationData.id}`, {
        themeKey: 'support',
        heroLabel: 'Sales Update',
        heroSub: `Declined by ${quotationData.clientName}`
    });
    const companyEmail = quotationData.company?.email || (await getCompanyEmail(quotationData.companyId));
    if (!companyEmail) return;

    return sendEmail(companyEmail, subject, html, [], undefined, undefined, undefined, true, quotationData.companyId, 'sales');
};

// Send Quotation Reminder
export const sendQuotationReminder = async (quotationData: any, publicUrl: string) => {
    if (quotationData.client && quotationData.client.receiveNotifications === false) {
        console.log(`ℹ️ Client ${quotationData.clientName} has notifications disabled. Skipping reminder email.`);
        return { messageId: 'skipped-pref' };
    }

    const companyName = await getCompanyName(quotationData.companyId);
    const clientName = quotationData.lead?.name || 'Valued Client';

    // Template resolution (D11-B4)
    const templateEmail = await buildTemplateEmail(quotationData.companyId, 'quotation_followup', {
        companyName,
        clientName,
        quotationNumber: quotationData.quotationNumber,
        amount: `${quotationData.currency} ${Number(quotationData.total).toLocaleString()}`,
        validUntil: quotationData.validUntil ? new Date(quotationData.validUntil).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'N/A',
        quotationDate: new Date(quotationData.quotationDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
        publicUrl: publicUrl || '',
        quotationUrl: publicUrl || ''
    });

    let subject = '';
    let content = '';

    if (templateEmail) {
        subject = templateEmail.subject;
        content = templateEmail.bodyHtml;
    } else {
        // Fallback to hardcoded template
        subject = `Friendly Reminder: Quotation #${quotationData.quotationNumber} — ${companyName}`;

        content = `
            <p class="greeting" style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(clientName)}</strong>,</p>
            <p class="greeting" style="margin:0 0 16px 0;">This is a gentle reminder about the proposal we sent on <strong>${formatEmailDate(quotationData.quotationDate)}</strong>. We would love to hear your thoughts and move forward together.</p>
            ${renderEmailDataCard(
                'Proposal Details',
                [
                    { label: 'Proposal No.', valueHtml: `#${escapeHtml(quotationData.quotationNumber)}` },
                    { label: 'Total Value', valueHtml: `<span style="font-weight:800;">${escapeHtml(quotationData.currency)} ${Number(quotationData.total).toLocaleString()}</span>` },
                    ...(quotationData.validUntil ? [{ label: 'Expires On', valueHtml: `<span style="color:#DC2626;font-weight:700;">${formatEmailDate(quotationData.validUntil)}</span>` }] : []),
                ],
                '#FFF7ED',
                '#9A3412'
            )}
            <p style="font-size:13px;color:#64748B;margin:0;">You can review and accept the proposal using the button below.</p>
        `;
    }

    const html = getBaseTemplate('Proposal Reminder', content, companyName, 'View Proposal', publicUrl, {
        themeKey: 'reminder',
        heroLabel: 'Follow-up',
        heroSub: `Quotation #${quotationData.quotationNumber} is awaiting your response`
    });
    return sendEmail(quotationData.lead?.email || quotationData.clientEmail, subject, html, [], undefined, undefined, undefined, true, quotationData.companyId, 'sales');
};
// --- Task Notifications ---

export const notifyTaskAssigned = async (to: string, task: any, project: any) => {
    const companyName = await getCompanyName(project.companyId);
    const subject = `You've been assigned: ${task.title} — ${companyName}`;
    const frontendUrl = appBaseUrl();
    const taskUrl = project.id
        ? `${frontendUrl}/projects/${project.id}/tasks?taskId=${task.id}`
        : `${frontendUrl}/tasks?taskId=${task.id}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">You have been assigned to a new task in <strong>${escapeHtml(project.name)}</strong>. Please review the details below.</p>
        ${renderEmailDataCard(
            'Task Details',
            [
                { label: 'Task Title', valueHtml: escapeHtml(task.title) },
                { label: 'Project', valueHtml: escapeHtml(project.name) },
                { label: 'Priority', valueHtml: `<span class="badge badge-${escapeHtml((task.priority || 'medium').toLowerCase())}">${escapeHtml(task.priority || 'Medium')}</span>` },
                { label: 'Status', valueHtml: `<span class="badge badge-pending">${escapeHtml(task.status || 'To Do')}</span>` },
                ...(task.dueDate ? [{ label: 'Due Date', valueHtml: `<span style="color:#DC2626;font-weight:700;">${formatEmailDate(task.dueDate)}</span>` }] : []),
            ],
            '#F0F9FF',
            '#0369A1'
        )}
        ${task.description ? `<div class="quote-block" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:14px 16px;font-size:13px;color:#475569;line-height:1.6;">${escapeHtml(String(task.description).replace(/<[^>]*>?/g, ''))}</div>` : ''}
    `;

    const html = getBaseTemplate('New Task Assignment', content, companyName, 'View Task', taskUrl, {
        themeKey: 'task',
        heroLabel: 'Task Assigned',
        heroSub: project.name
    });
    return sendEmail(to, subject, html, [], undefined, undefined, undefined, true, project.companyId, 'projects');
};

export const notifyTaskUpdated = async (
    assignee: any,
    task: any,
    project: any,
    changes: string[],
    opts?: { taskUrl?: string; greetingLabel?: string }
) => {
    const companyName = await getCompanyName(project.companyId);
    const subject = `Task Updated: ${task.title} — ${companyName}`;
    const frontendUrl = appBaseUrl();
    const taskUrl = opts?.taskUrl || `${frontendUrl}/projects/${project.id}/tasks?taskId=${task.id}`;
    const greetingTarget = opts?.greetingLabel || assignee?.firstName || 'there';

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Hello <strong>${escapeHtml(greetingTarget)}</strong>, there have been updates to a task in <strong>${escapeHtml(project.name)}</strong>.</p>
        ${renderEmailDataCard(
            'Update Summary',
            [
                { label: 'Task', valueHtml: escapeHtml(task.title) },
                { label: 'Project', valueHtml: escapeHtml(project.name) },
                { label: 'Current Status', valueHtml: `<span class="badge badge-pending">${escapeHtml(task.status)}</span>` },
                { label: 'What Changed', valueHtml: `<span style="color:#0369A1;">${escapeHtml(changes.join(', '))}</span>` },
            ],
            '#F0F9FF',
            '#0369A1'
        )}
    `;

    const html = getBaseTemplate('Task Updated', content, companyName, 'View Task', taskUrl, {
        themeKey: 'task',
        heroLabel: 'Task Update',
        heroSub: project.name
    });
    return sendEmail(assignee.email, subject, html, [], undefined, undefined, undefined, true, project.companyId, 'projects');
};

export const notifyNewTask = async (to: string, task: any, project: any, opts?: { taskUrl?: string }) => {
    const companyName = await getCompanyName(project.companyId);
    const subject = `New Task: ${task.title} — ${companyName}`;
    const frontendUrl = appBaseUrl();
    const taskUrl = opts?.taskUrl || `${frontendUrl}/projects/${project.id}/tasks?taskId=${task.id}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">A new task has been added to <strong>${escapeHtml(project.name)}</strong>.</p>
        ${renderEmailDataCard(
            'Task Details',
            [
                { label: 'Title', valueHtml: escapeHtml(task.title) },
                { label: 'Created By', valueHtml: escapeHtml(task.createdBy?.name || 'Team') },
                { label: 'Priority', valueHtml: `<span class="badge badge-${escapeHtml((task.priority || 'medium').toLowerCase())}">${escapeHtml(task.priority || 'Medium')}</span>` },
                ...(task.dueDate ? [{ label: 'Due Date', valueHtml: formatEmailDate(task.dueDate) }] : []),
            ],
            '#F0F9FF',
            '#0369A1'
        )}
    `;

    const html = getBaseTemplate('New Task Created', content, companyName, 'View Task', taskUrl, {
        themeKey: 'task',
        heroLabel: 'New Task',
        heroSub: project.name
    });
    return sendEmail(to, subject, html, [], undefined, undefined, undefined, true, project.companyId, 'projects');
};

export const notifyMention = async (recipient: { email: string, firstName: string }, author: string, task: any, project: any, commentContent: string) => {
    const companyName = await getCompanyName(project.companyId);
    const subject = `${author} mentioned you in ${project.name} — ${companyName}`;
    const frontendUrl = appBaseUrl();
    const commentUrl = `${frontendUrl}/projects/${project.id}/tasks?taskId=${task.id}`;

    const content = `
        <p class="greeting" style="margin:0 0 14px 0;">Hello <strong>${escapeHtml(recipient.firstName)}</strong>, you were mentioned in a comment by <strong>${escapeHtml(author)}</strong> on task <strong>${escapeHtml(task.title)}</strong>.</p>
        <div style="background:#F5F3FF;border-left:4px solid #7C3AED;border-radius:0 8px 8px 0;padding:14px 16px;margin:0 0 18px 0;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#6D28D9;margin:0 0 6px 0;">Comment</div>
          <div style="font-style:italic;color:#1E293B;font-size:13.5px;line-height:1.6;">"${escapeHtml(String(commentContent).replace(/<[^>]*>?/g, ''))}"</div>
        </div>
        ${renderEmailDataCard(
            'Context',
            [
                { label: 'Task', valueHtml: escapeHtml(task.title) },
                { label: 'Project', valueHtml: escapeHtml(project.name) },
                { label: 'Mentioned By', valueHtml: escapeHtml(author) },
            ],
            '#F5F3FF',
            '#6D28D9'
        )}
    `;

    const html = getBaseTemplate('You Were Mentioned', content, companyName, 'Reply to Comment', commentUrl, {
        themeKey: 'mention',
        heroLabel: 'Mention',
        heroSub: `${author} tagged you in ${project.name}`
    });
    return sendEmail(recipient.email, subject, html, [], undefined, undefined, undefined, true, project.companyId, 'projects');
};

export const notifyTaskReminder = async (to: string, task: any, project: any, daysRemaining: number) => {
    const companyName = await getCompanyName(project.companyId);
    const isOverdue = daysRemaining < 0;
    const subject = isOverdue
        ? `Overdue Task: "${task.title}" — ${companyName}`
        : `Reminder: "${task.title}" is due in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'} — ${companyName}`;
    const frontendUrl = appBaseUrl();
    const taskUrl = `${frontendUrl}/projects/${project.id}/tasks?taskId=${task.id}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">${isOverdue ? `This task is <strong style="color:#DC2626;">overdue by ${Math.abs(daysRemaining)} day${Math.abs(daysRemaining) === 1 ? '' : 's'}</strong>. Please update its status or coordinate with your team lead.` : `This task is due in <strong>${daysRemaining} ${daysRemaining === 1 ? 'day' : 'days'}</strong>. Please make sure to complete it on time.`}</p>
        ${renderEmailDataCard(
            'Task Reminder',
            [
                { label: 'Task', valueHtml: escapeHtml(task.title) },
                { label: 'Project', valueHtml: escapeHtml(project.name) },
                { label: 'Due Date', valueHtml: `<span style="color:#DC2626;font-weight:700;">${formatEmailDate(task.dueDate)}</span>` },
                { label: 'Priority', valueHtml: `<span class="badge badge-${escapeHtml((task.priority || 'medium').toLowerCase())}">${escapeHtml(task.priority || 'Medium')}</span>` },
                { label: 'Status', valueHtml: `<span class="badge badge-pending">${escapeHtml(task.status || 'To Do')}</span>` },
            ],
            '#FFF7ED',
            '#9A3412'
        )}
    `;

    const html = getBaseTemplate('Task Reminder', content, companyName, 'View Task', taskUrl, {
        themeKey: 'reminder',
        heroLabel: isOverdue ? 'Task Overdue' : 'Due Soon',
        heroSub: task.title
    });
    return sendEmail(to, subject, html, [], undefined, undefined, undefined, true, project.companyId, 'projects');
};

/** Reminder when a task has been stuck in todo/in-progress without updates. */
export const notifyStuckTaskReminder = async (
    to: string,
    task: any,
    project: any,
    daysStuck: number,
    assigneeFirstName?: string
) => {
    const companyName = await getCompanyName(project.companyId);
    const subject = `Reminder: "${task.title}" is still ${task.status} for ${daysStuck} day${daysStuck === 1 ? '' : 's'} — ${companyName}`;
    const frontendUrl = appBaseUrl();
    const taskUrl = project?.id
        ? `${frontendUrl}/projects/${project.id}/tasks?taskId=${task.id}`
        : `${frontendUrl}/tasks?taskId=${task.id}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">${assigneeFirstName ? `Hello <strong>${escapeHtml(assigneeFirstName)}</strong>, ` : ''}this task has had no updates for <strong>${daysStuck} day${daysStuck === 1 ? '' : 's'}</strong> and remains in <strong>${escapeHtml(task.status)}</strong>. Please update progress or move it forward.</p>
        ${renderEmailDataCard(
            'Stuck Task Reminder',
            [
                { label: 'Task', valueHtml: escapeHtml(task.title) },
                { label: 'Project', valueHtml: escapeHtml(project?.name || 'General') },
                { label: 'Status', valueHtml: `<span class="badge badge-pending">${escapeHtml(task.status)}</span>` },
                { label: 'Priority', valueHtml: `<span class="badge badge-${escapeHtml((task.priority || 'medium').toLowerCase())}">${escapeHtml(task.priority || 'medium')}</span>` },
                { label: 'Last Updated', valueHtml: formatEmailDate(task.updatedAt) },
                ...(task.dueDate ? [{ label: 'Due Date', valueHtml: `<span style="color:#DC2626;font-weight:700;">${formatEmailDate(task.dueDate)}</span>` }] : []),
            ],
            '#FFF7ED',
            '#9A3412'
        )}
    `;

    const html = getBaseTemplate('Stuck Task Reminder', content, companyName, 'View Task', taskUrl, {
        themeKey: 'reminder',
        heroLabel: 'Needs Attention',
        heroSub: task.title
    });
    return sendEmail(to, subject, html, [], undefined, undefined, undefined, true, project.companyId, 'projects');
};

export const sendInterviewInvite = async (
    to: string,
    details: {
        candidateName: string;
        round: number;
        type: string;
        scheduledAt: Date | string;
        interviewer: string;
        meetingLink?: string;
        companyId?: string;
    }
) => {
    const companyName = await getCompanyName(details.companyId);
    const dateStr = new Date(details.scheduledAt).toLocaleString('en-IN', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

    const templateEmail = await buildTemplateEmail(details.companyId, 'interview_invite', {
        companyName,
        candidateName: details.candidateName,
        interviewRound: String(details.round),
        interviewType: details.type,
        scheduledAt: dateStr,
        interviewer: details.interviewer,
        meetingLink: details.meetingLink || ''
    });

    const subject = templateEmail
        ? templateEmail.subject
        : `Interview Invitation: Round ${details.round} (${details.type}) — ${companyName}`;

    const fallbackContent = `
        <p class="greeting" style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(details.candidateName)}</strong>,</p>
        <p class="greeting" style="margin:0 0 16px 0;">We are pleased to invite you to an interview with <strong>${escapeHtml(companyName)}</strong>. Please find the schedule details below.</p>
        ${renderEmailDataCard(
            'Interview Details',
            [
                { label: 'Round', valueHtml: `Round ${escapeHtml(details.round)} — ${escapeHtml(details.type)}` },
                { label: 'Scheduled For', valueHtml: `<span style="font-weight:700;color:#3730A3;">${escapeHtml(dateStr)}</span>` },
                { label: 'Interviewer', valueHtml: escapeHtml(details.interviewer) },
                ...(details.meetingLink ? [{ label: 'Meeting Link', valueHtml: `<a href="${escapeHtml(details.meetingLink)}" style="color:#4F46E5;text-decoration:none;font-weight:700;">Join Meeting</a>` }] : []),
            ],
            '#EEF2FF',
            '#3730A3'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">Please join 5 minutes before the scheduled start time. We look forward to speaking with you.</p>
    `;
    const content = templateEmail ? templateEmail.bodyHtml : fallbackContent;

    const html = getBaseTemplate('Interview Invitation', content, companyName, details.meetingLink ? 'Join Meeting' : undefined, details.meetingLink, {
        themeKey: 'hr',
        heroLabel: 'Recruitment',
        heroSub: `Round ${details.round} Interview`
    });
    return sendEmail(to, subject, html, [], undefined, undefined, undefined, true, details.companyId, 'careers');
};

export const sendPortalTeamInvite = async (details: {
    to: string;
    name: string;
    clientName: string;
    setPasswordUrl: string;
    companyId?: string;
    portalUrl?: string;
}) => {
    const companyName = await getCompanyName(details.companyId);
    const subject = `You're invited to the ${details.clientName} Project Portal — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(details.name)}</strong>,</p>
        <p class="greeting" style="margin:0 0 16px 0;"><strong>${escapeHtml(details.clientName)}</strong> invited you to collaborate in the <strong>${escapeHtml(companyName)}</strong> Project Portal. Set your password below to activate access.</p>
        ${renderEmailDataCard(
            'Portal Access',
            [
                { label: 'Workspace', valueHtml: escapeHtml(details.clientName) },
                { label: 'Email', valueHtml: escapeHtml(details.to) },
                { label: 'Action Required', valueHtml: `<a href="${escapeHtml(details.setPasswordUrl)}" style="color:#0284C7;text-decoration:none;font-weight:700;">Set your password</a>` },
            ],
            '#F0F9FF',
            '#0369A1'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">This one-time link expires in 24 hours. If you were not expecting this invitation, you can safely ignore this email.</p>
    `;

    const html = getBaseTemplate('Project Portal Invitation', content, companyName, 'Set Password', details.setPasswordUrl, {
        themeKey: 'task',
        heroLabel: 'Project Portal',
        heroSub: details.clientName
    });
    return sendEmail(details.to, subject, html, [], undefined, undefined, undefined, true, details.companyId, 'default');
};

export const sendClientMemberTaskAssigned = async (
    member: { name: string; email: string },
    data: { taskTitle: string; projectName: string; assignedByName: string; projectId: string; taskId?: string; companyId?: string }
) => {
    const companyName = await getCompanyName(data.companyId);
    const frontendUrl = appBaseUrl();
    const taskUrl = data.taskId
        ? `${frontendUrl}/portal/projects/${data.projectId}?taskId=${data.taskId}`
        : `${frontendUrl}/portal/projects/${data.projectId}`;
    const subject = `New task assigned: ${data.taskTitle} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(member.name)}</strong>,</p>
        <p class="greeting" style="margin:0 0 16px 0;"><strong>${escapeHtml(data.assignedByName)}</strong> assigned you a task in the Project Portal.</p>
        ${renderEmailDataCard(
            'Task Details',
            [
                { label: 'Task', valueHtml: escapeHtml(data.taskTitle) },
                { label: 'Project', valueHtml: escapeHtml(data.projectName) },
                { label: 'Assigned By', valueHtml: escapeHtml(data.assignedByName) },
            ],
            '#F0F9FF',
            '#0369A1'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">Open the portal to review task details, post comments, or share files.</p>
    `;

    const html = getBaseTemplate('New Task Assigned', content, companyName, 'View Task', taskUrl, {
        themeKey: 'task',
        heroLabel: 'Project Portal',
        heroSub: data.projectName
    });
    return sendEmail(member.email, subject, html, [], undefined, undefined, undefined, true, data.companyId, 'projects');
};

export const sendPayslipEmail = async (
    to: string,
    details: {
        employeeName: string;
        monthName: string;
        year: number;
        netSalary: number;
        currency: string;
        companyId?: string;
    },
    pdfBuffer: Buffer
) => {
    const companyName = await getCompanyName(details.companyId);
    const subject = `Payslip for ${details.monthName} ${details.year} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(details.employeeName)}</strong>,</p>
        <p class="greeting" style="margin:0 0 16px 0;">Your payslip for <strong>${escapeHtml(details.monthName)} ${escapeHtml(details.year)}</strong> is ready and attached as a PDF.</p>
        <div class="amount-block" style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;padding:18px 20px;text-align:center;margin:16px 0 20px;">
          <div class="amount-label" style="color:#166534;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;margin-bottom:6px;">Net Salary</div>
          <div class="amount-value" style="color:#14532D;font-size:28px;font-weight:800;line-height:1.15;"><span class="amount-currency">${escapeHtml(details.currency)}</span> ${details.netSalary.toLocaleString()}</div>
        </div>
        ${renderEmailDataCard(
            'Pay Period Details',
            [
                { label: 'Employee', valueHtml: escapeHtml(details.employeeName) },
                { label: 'Pay Period', valueHtml: `${escapeHtml(details.monthName)} ${escapeHtml(details.year)}` },
                { label: 'Net Payable', valueHtml: `<span style="font-weight:800;color:#166534;">${escapeHtml(details.currency)} ${details.netSalary.toLocaleString()}</span>` },
            ],
            '#F0FDF4',
            '#166534'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">Please review the attached PDF for full earnings and deduction details.</p>
    `;

    const html = getBaseTemplate('Payslip Generated', content, companyName, undefined, undefined, {
        themeKey: 'payslip',
        heroLabel: 'Payroll',
        heroSub: `${details.monthName} ${details.year} Payslip`
    });
    const attachments = [{
        filename: `Payslip_${details.monthName}_${details.year}.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf'
    }];

    return sendEmail(to, subject, html, attachments, undefined, undefined, undefined, true, details.companyId, 'hr');
};

export const notifyLeaveRequested = async (leave: any, employee: any, managerEmail: string) => {
    const companyName = await getCompanyName(employee.companyId);
    const empName = `${employee.firstName} ${employee.lastName}`.trim();
    const subject = `Leave Request from ${empName} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;"><strong>${escapeHtml(empName)}</strong> submitted a leave request awaiting your approval.</p>
        ${renderEmailDataCard(
            'Leave Request Details',
            [
                { label: 'Employee', valueHtml: escapeHtml(empName) },
                { label: 'Leave Type', valueHtml: escapeHtml(leave.leaveType?.name || 'Leave') },
                { label: 'From', valueHtml: formatEmailDate(leave.startDate) },
                { label: 'To', valueHtml: formatEmailDate(leave.endDate) },
                { label: 'Total Days', valueHtml: `<strong>${escapeHtml(leave.days)} day${Number(leave.days) > 1 ? 's' : ''}</strong>` },
                { label: 'Status', valueHtml: '<span class="badge badge-pending">Pending Approval</span>' },
                ...(leave.reason ? [{ label: 'Reason', valueHtml: `<span style="font-style:italic;">"${escapeHtml(leave.reason)}"</span>` }] : []),
            ],
            '#F0F9FF',
            '#0C4A6E'
        )}
    `;

    const html = getBaseTemplate('Leave Request', content, companyName, 'Review Request', `${appBaseUrl()}/hrms/leaves/approvals`, {
        themeKey: 'leave',
        heroLabel: 'Leave Request',
        heroSub: `${empName} · ${leave.leaveType?.name || 'Leave'}`
    });
    return sendEmail(managerEmail, subject, html, [], undefined, undefined, undefined, true, employee.companyId, 'hr');
};

export const notifyLeaveStatusUpdate = async (leave: any, employee: any) => {
    const companyName = await getCompanyName(employee.companyId);
    const isApproved = leave.status === 'approved';
    const subject = `Leave Request ${isApproved ? 'Approved' : 'Rejected'} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Dear <strong>${escapeHtml(employee.firstName)}</strong>, your leave request has been <strong style="color:${isApproved ? '#065F46' : '#991B1B'};text-transform:uppercase;">${escapeHtml(leave.status)}</strong>.</p>
        ${renderEmailDataCard(
            'Leave Details',
            [
                { label: 'Leave Type', valueHtml: escapeHtml(leave.leaveType?.name || 'Leave') },
                { label: 'From', valueHtml: formatEmailDate(leave.startDate) },
                { label: 'To', valueHtml: formatEmailDate(leave.endDate) },
                { label: 'Status', valueHtml: `<span class="badge ${isApproved ? 'badge-approved' : 'badge-rejected'}">${escapeHtml(leave.status)}</span>` },
                ...(leave.rejectionReason ? [{ label: 'Note', valueHtml: `<span style="font-style:italic;color:#DC2626;">"${escapeHtml(leave.rejectionReason)}"</span>` }] : []),
            ],
            isApproved ? '#ECFDF5' : '#FEF2F2',
            isApproved ? '#065F46' : '#991B1B'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">${isApproved ? 'Please ensure task handovers are completed before your leave begins.' : 'Please contact your manager if you need any clarification.'}</p>
    `;

    const html = getBaseTemplate(`Leave ${isApproved ? 'Approved' : 'Rejected'}`, content, companyName, undefined, undefined, {
        themeKey: isApproved ? 'leave' : 'support',
        heroLabel: 'Leave Update',
        heroSub: isApproved ? 'Your leave has been approved' : 'Your leave was not approved'
    });
    return sendEmail(employee.email, subject, html, [], undefined, undefined, undefined, true, employee.companyId, 'hr');
};

export const notifyNewTicket = async (ticket: any, creatorName: string, supportEmail: string) => {
    const companyName = await getCompanyName(ticket.companyId);
    const shortId = String(ticket.id || '').slice(0, 8);
    const subject = `New Ticket #${shortId}: ${ticket.subject} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">A new support ticket was submitted by <strong>${escapeHtml(creatorName)}</strong> and requires your attention.</p>
        ${renderEmailDataCard(
            'Ticket Details',
            [
                { label: 'Ticket ID', valueHtml: `<span style="font-family:monospace;">#${escapeHtml(shortId)}</span>` },
                { label: 'Subject', valueHtml: escapeHtml(ticket.subject) },
                { label: 'Submitted By', valueHtml: escapeHtml(creatorName) },
                { label: 'Priority', valueHtml: `<span class="badge badge-${escapeHtml((ticket.priority || 'medium').toLowerCase())}">${escapeHtml(ticket.priority || 'medium')}</span>` },
                { label: 'Status', valueHtml: '<span class="badge badge-pending">Open</span>' },
            ],
            '#FFF7ED',
            '#9A3412'
        )}
        ${ticket.description ? `<div class="quote-block" style="background:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:14px 16px;font-size:13px;color:#7C2D12;line-height:1.6;">${escapeHtml(String(ticket.description).replace(/<[^>]*>?/g, ''))}</div>` : ''}
    `;

    const html = getBaseTemplate('New Support Ticket', content, companyName, 'View Ticket', `${appBaseUrl()}/helpdesk/${ticket.id}`, {
        themeKey: 'support',
        heroLabel: 'Support',
        heroSub: `Ticket #${shortId}`
    });
    return sendEmail(supportEmail, subject, html, [], undefined, undefined, undefined, true, ticket.companyId, 'support');
};

export const notifyTicketReply = async (ticket: any, reply: any, recipientEmail: string, link?: string) => {
    const companyName = await getCompanyName(ticket.companyId);
    const userName = reply.user?.firstName || reply.client?.name || 'Support';
    const shortId = String(ticket.id || '').slice(0, 8);
    const subject = `New Reply on Ticket #${shortId} — ${companyName}`;
    const replyContent = String(reply.content ?? '').replace(/<[^>]*>?/g, '');

    const content = `
        <p class="greeting" style="margin:0 0 14px 0;"><strong>${escapeHtml(userName)}</strong> replied to support ticket <strong>#${escapeHtml(shortId)}</strong>.</p>
        <div style="background:#F0F9FF;border-left:4px solid #0284C7;border-radius:0 8px 8px 0;padding:14px 16px;margin:0 0 18px 0;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#0369A1;margin:0 0 6px 0;">Reply from ${escapeHtml(userName)}</div>
          <div style="color:#0C4A6E;font-size:13.5px;line-height:1.65;">${escapeHtml(replyContent)}</div>
        </div>
        ${renderEmailDataCard(
            'Ticket Details',
            [
                { label: 'Ticket ID', valueHtml: `<span style="font-family:monospace;">#${escapeHtml(shortId)}</span>` },
                { label: 'Subject', valueHtml: escapeHtml(ticket.subject) },
            ],
            '#FFF7ED',
            '#9A3412'
        )}
    `;

    const frontendUrl = appBaseUrl();
    const ticketLink = link
        ? (link.startsWith('http') ? link : `${frontendUrl}${link}`)
        : `${frontendUrl}/helpdesk/${ticket.id}`;

    const html = getBaseTemplate('Ticket Reply', content, companyName, 'View Ticket', ticketLink, {
        themeKey: 'support',
        heroLabel: 'Support Update',
        heroSub: `Ticket #${shortId}`
    });
    return sendEmail(recipientEmail, subject, html, [], undefined, undefined, undefined, true, ticket.companyId, 'support');
};

export const notifyTicketSlaBreach = async (ticket: any, recipientEmail: string) => {
    const companyName = await getCompanyName(ticket.companyId);
    const shortId = String(ticket.id || '').slice(0, 8);
    const subject = `SLA Breach on Ticket #${shortId} — ${companyName}`;

    const breached = [
        ticket.firstResponseBreachedAt ? 'First response' : null,
        ticket.resolutionBreachedAt ? 'Resolution' : null,
    ].filter(Boolean);
    const breachLabel = breached.length ? breached.join(' & ') : 'SLA';

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Ticket <strong>#${escapeHtml(shortId)}</strong> has breached its <strong>${escapeHtml(breachLabel)}</strong> SLA and needs immediate attention.</p>
        ${renderEmailDataCard(
            'SLA Details',
            [
                { label: 'Ticket ID', valueHtml: `<span style="font-family:monospace;">#${escapeHtml(shortId)}</span>` },
                { label: 'Subject', valueHtml: escapeHtml(ticket.subject) },
                { label: 'Priority', valueHtml: escapeHtml(ticket.priority || 'medium') },
                { label: 'Breach', valueHtml: `<span style="color:#DC2626;font-weight:700;">${escapeHtml(breachLabel)}</span>` },
                ...(ticket.firstResponseDueAt ? [{ label: 'First Response Due', valueHtml: formatEmailDate(ticket.firstResponseDueAt, true) }] : []),
                ...(ticket.resolutionDueAt ? [{ label: 'Resolution Due', valueHtml: formatEmailDate(ticket.resolutionDueAt, true) }] : []),
            ],
            '#FFF1F2',
            '#9F1239'
        )}
    `;

    const html = getBaseTemplate('SLA Breach Alert', content, companyName, 'View Ticket', `${appBaseUrl()}/helpdesk/${ticket.id}`, {
        themeKey: 'support',
        heroLabel: 'SLA Breach',
        heroSub: `Ticket #${shortId}`
    });
    return sendEmail(recipientEmail, subject, html, [], undefined, undefined, undefined, true, ticket.companyId, 'support');
};

export const notifyLeadAssigned = async (lead: any, assignee: any) => {
    const companyName = await getCompanyName(lead.companyId);
    const subject = `New Lead Assigned: ${lead.name} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Hello <strong>${escapeHtml(assignee.firstName)}</strong>, a new lead has been assigned to you for follow-up.</p>
        ${renderEmailDataCard(
            'Lead Details',
            [
                { label: 'Lead Name', valueHtml: escapeHtml(lead.name) },
                { label: 'Organization', valueHtml: escapeHtml(lead.company || '—') },
                { label: 'Contact', valueHtml: escapeHtml(lead.email || lead.phone || '—') },
                ...(lead.source ? [{ label: 'Source', valueHtml: escapeHtml(lead.source) }] : []),
                ...(lead.status ? [{ label: 'Status', valueHtml: `<span class="badge badge-pending">${escapeHtml(lead.status)}</span>` }] : []),
            ],
            '#ECFDF5',
            '#065F46'
        )}
    `;

    const html = getBaseTemplate('New Lead Assignment', content, companyName, 'View Lead', `${appBaseUrl()}/leads/${lead.id}`, {
        themeKey: 'crm',
        heroLabel: 'CRM',
        heroSub: `Lead: ${lead.name}`
    });
    return sendEmail(assignee.email, subject, html, [], undefined, undefined, undefined, true, lead.companyId, 'sales');
};

export const notifyAssetAssigned = async (asset: any, employee: any) => {
    const companyName = await getCompanyName(asset.companyId);
    const subject = `Asset Assigned to You — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Dear <strong>${escapeHtml(employee.firstName)}</strong>, a company asset has been assigned to your profile. Please ensure proper care under company policy.</p>
        ${renderEmailDataCard(
            'Asset Details',
            [
                { label: 'Asset Name', valueHtml: escapeHtml(asset.name) },
                ...(asset.serialNumber ? [{ label: 'Serial No.', valueHtml: `<span style="font-family:monospace;">${escapeHtml(asset.serialNumber)}</span>` }] : []),
                ...(asset.category ? [{ label: 'Category', valueHtml: escapeHtml(asset.category) }] : []),
                { label: 'Date Assigned', valueHtml: formatEmailDate(new Date()) },
                { label: 'Condition', valueHtml: `<span class="badge badge-approved">${escapeHtml(asset.condition || 'Good')}</span>` },
            ],
            '#F5F3FF',
            '#5B21B6'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">Please report any damage or hardware issue to HR/IT immediately.</p>
    `;

    const html = getBaseTemplate('Asset Assigned', content, companyName, undefined, undefined, {
        themeKey: 'asset',
        heroLabel: 'Asset Management',
        heroSub: asset.name
    });
    return sendEmail(employee.email, subject, html, [], undefined, undefined, undefined, true, asset.companyId, 'hr');
};

export const notifyPerformanceReview = async (review: any, employee: any) => {
    const companyName = await getCompanyName(review.companyId || employee.companyId);
    const subject = `Your Performance Review is Ready — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Dear <strong>${escapeHtml(employee.firstName)}</strong>, your latest performance review has been finalized and published.</p>
        ${renderEmailDataCard(
            'Review Summary',
            [
                { label: 'Employee', valueHtml: `${escapeHtml(employee.firstName)} ${escapeHtml(employee.lastName)}` },
                { label: 'Final Rating', valueHtml: `<span style="font-weight:800;font-size:14px;color:#3730A3;">${escapeHtml(review.rating)} / 5</span>` },
                { label: 'Review Date', valueHtml: formatEmailDate(new Date()) },
                ...(review.period ? [{ label: 'Period', valueHtml: escapeHtml(review.period) }] : []),
            ],
            '#EEF2FF',
            '#3730A3'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">Open your performance dashboard to read detailed feedback, goals, and manager comments.</p>
    `;

    const html = getBaseTemplate('Performance Review', content, companyName, 'View Review', `${appBaseUrl()}/hrms/performance/okrs`, {
        themeKey: 'hr',
        heroLabel: 'Performance',
        heroSub: `${employee.firstName}'s Review is Ready`
    });
    return sendEmail(employee.email, subject, html, [], undefined, undefined, undefined, true, review.companyId || employee.companyId, 'hr');
};

export const notifyExitInitiated = async (employee: any, exitDate: Date) => {
    const companyName = await getCompanyName(employee.companyId);
    const subject = `Exit Process Initiated — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Dear <strong>${escapeHtml(employee.firstName)}</strong>, the formal offboarding process has been initiated for your profile. Please coordinate with HR for clearance steps.</p>
        ${renderEmailDataCard(
            'Exit Details',
            [
                { label: 'Employee', valueHtml: `${escapeHtml(employee.firstName)} ${escapeHtml(employee.lastName)}` },
                { label: 'Last Working Day', valueHtml: `<span style="font-weight:700;color:#DC2626;">${formatEmailDate(exitDate)}</span>` },
            ],
            '#FEF2F2',
            '#991B1B'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">Please complete handover notes, asset return, and clearance formalities prior to your final working day.</p>
    `;

    const html = getBaseTemplate('Exit Process Update', content, companyName, undefined, undefined, {
        themeKey: 'exit',
        heroLabel: 'HR Update',
        heroSub: 'Offboarding & Clearance'
    });
    return sendEmail(employee.email, subject, html, [], undefined, undefined, undefined, true, employee.companyId, 'hr');
};

export const notifyDocumentStatus = async (document: any, recipientEmail: string, status: string, reason?: string) => {
    if (document.client && document.client.receiveNotifications === false) {
        console.log(`ℹ️ Client ${document.client.name} has notifications disabled. Skipping document status email.`);
        return { messageId: 'skipped-pref' };
    }

    const companyName = await getCompanyName(document.companyId);
    const isApproved = status === 'approved';
    const subject = `Document ${isApproved ? 'Approved' : 'Rejected'}: ${document.name} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;">Your document <strong>"${escapeHtml(document.name)}"</strong> has been reviewed and marked as <strong style="color:${isApproved ? '#065F46' : '#991B1B'};text-transform:uppercase;">${escapeHtml(status)}</strong>.</p>
        ${renderEmailDataCard(
            'Document Status',
            [
                { label: 'Document', valueHtml: escapeHtml(document.name) },
                { label: 'Status', valueHtml: `<span class="badge ${isApproved ? 'badge-approved' : 'badge-rejected'}">${escapeHtml(String(status).toUpperCase())}</span>` },
                ...(document.type ? [{ label: 'Type', valueHtml: escapeHtml(document.type) }] : []),
                ...(reason ? [{ label: 'Reason', valueHtml: `<span style="font-style:italic;color:#DC2626;">"${escapeHtml(reason)}"</span>` }] : []),
            ],
            isApproved ? '#ECFDF5' : '#FEF2F2',
            isApproved ? '#065F46' : '#991B1B'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">${isApproved ? 'Your document is approved and ready.' : 'Please review the note above and upload an updated document.'}</p>
    `;

    const docUrl = document.clientId ? `${appBaseUrl()}/portal/documents` : `${appBaseUrl()}/documents`;
    const html = getBaseTemplate(`Document ${isApproved ? 'Approved' : 'Rejected'}`, content, companyName, 'View Documents', docUrl, {
        themeKey: isApproved ? 'document' : 'support',
        heroLabel: 'Document Status',
        heroSub: document.name
    });
    return sendEmail(recipientEmail, subject, html, [], undefined, undefined, undefined, true, document.companyId, 'info');
};

export const notifyDocumentUploaded = async (document: any, uploaderName: string, recipientEmail: string) => {
    const companyName = await getCompanyName(document.companyId);
    const subject = `New Document Uploaded: ${document.name} — ${companyName}`;

    const content = `
        <p class="greeting" style="margin:0 0 16px 0;"><strong>${escapeHtml(uploaderName)}</strong> uploaded a new document for review.</p>
        ${renderEmailDataCard(
            'Document Details',
            [
                { label: 'Document', valueHtml: escapeHtml(document.name) },
                { label: 'Type', valueHtml: escapeHtml(document.type || 'General') },
                { label: 'Uploaded By', valueHtml: escapeHtml(uploaderName) },
                { label: 'Uploaded On', valueHtml: formatEmailDate(new Date()) },
            ],
            '#ECFEFF',
            '#155E75'
        )}
        <p style="font-size:13px;color:#64748B;margin:0;">Please review the document at your earliest convenience.</p>
    `;

    const docUrl = document.clientId ? `${appBaseUrl()}/documents` : `${appBaseUrl()}/documents`;
    const html = getBaseTemplate('New Document Upload', content, companyName, 'View Documents', docUrl, {
        themeKey: 'document',
        heroLabel: 'Documents',
        heroSub: `${uploaderName} uploaded a file`
    });
    return sendEmail(recipientEmail, subject, html, [], undefined, undefined, undefined, true, document.companyId, 'info');
};
