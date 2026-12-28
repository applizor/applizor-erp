import { Request, Response } from 'express';
import axios from 'axios';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { decryptPII, encryptPII } from '../utils/crypto.util';
import { signOAuthState, verifyOAuthState } from '../utils/oauth-state';
import { invalidate } from '../utils/config-cache';
import {
    getBackendBaseUrl,
    isMissingEncryptionKeyError,
    MISSING_ENCRYPTION_KEY_MESSAGE,
} from '../utils/backend-url';

function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Microsoft Graph scope for sending mail (short form: Mail.Send) + offline_access for a
// refresh token + User.Read to identify the connected mailbox.
const MICROSOFT_GRAPH_SCOPES = 'https://graph.microsoft.com/Mail.Send offline_access User.Read';

const getRedirectUri = () =>
    (process.env.MICROSOFT_REDIRECT_URI || `${getBackendBaseUrl()}/api/automation/microsoft/callback`).trim();

const getTenantBase = (tenantId: string) =>
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}`;

const SUCCESS_HTML = `
    <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #107c10;">Microsoft 365 connected</h1>
        <p>Microsoft 365 connected. You can close this window.</p>
    </div>`;

/** Generic error page: never includes tokens, client secrets or raw gateway payloads. */
const renderErrorPage = (detail?: string) => `
    <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #a4262c;">Microsoft 365 connection failed</h1>
        <p>The Microsoft 365 account could not be connected. Please close this window and try
        again from Settings &rarr; Email.</p>
        ${detail ? `<p>Error: ${detail}</p>` : ''}
    </div>`;

interface MicrosoftOAuthCredentials {
    clientId: string;
    clientSecret: string;
    tenantId: string;
}

/**
 * Per-tenant credentials follow the same precedence as email.service.ts:
 * Company.emailConfig.default first, then Company.ssoConfig.microsoft, then env.
 * Secrets encrypted with `enc:` are decrypted safely; plaintext values pass through.
 */
const safeDecrypt = (value: unknown, label: string): string => {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
        const decrypted = decryptPII(value.trim());
        return typeof decrypted === 'string' && decrypted !== '[ENCRYPTED]' && decrypted !== '[DECRYPTION_FAILED]'
            ? decrypted
            : '';
    } catch {
        console.warn(`[Microsoft OAuth] Stored ${label} could not be decrypted; falling back.`);
        return '';
    }
};

const resolveMicrosoftOAuthCredentials = (
    ssoConfig: unknown,
    emailConfig?: unknown
): MicrosoftOAuthCredentials => {
    const emailRoot =
        emailConfig && typeof emailConfig === 'object' && !Array.isArray(emailConfig)
            ? (emailConfig as Record<string, any>)
            : {};
    const emailDefault =
        emailRoot.default && typeof emailRoot.default === 'object' && !Array.isArray(emailRoot.default)
            ? (emailRoot.default as Record<string, any>)
            : {};

    const microsoft =
        ssoConfig && typeof ssoConfig === 'object' ? (ssoConfig as Record<string, any>).microsoft : null;
    const stored = microsoft && typeof microsoft === 'object' ? microsoft : {};

    const emailClientId = typeof emailDefault.microsoftClientId === 'string' ? emailDefault.microsoftClientId.trim() : '';
    const emailTenantId = typeof emailDefault.microsoftTenantId === 'string' ? emailDefault.microsoftTenantId.trim() : '';
    const emailClientSecret = safeDecrypt(emailDefault.microsoftClientSecret, 'email client secret');
    const ssoClientSecret = safeDecrypt(stored.clientSecret, 'SSO client secret');

    return {
        clientId: emailClientId || stored.clientId || process.env.MICROSOFT_CLIENT_ID || '',
        clientSecret: emailClientSecret || ssoClientSecret || process.env.MICROSOFT_CLIENT_SECRET || '',
        tenantId: emailTenantId || stored.tenantId || process.env.MICROSOFT_TENANT_ID || 'common',
    };
};

/**
 * GET /api/automation/microsoft/auth-url
 * Returns JSON `{ authUrl }` instead of a 302: the settings page opens it in a popup,
 * and a fetch() redirect to Microsoft would be blocked by CORS.
 * Requires authenticate + Company.update (wired in automation.routes.ts).
 */
export const getAuthUrl = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user?.companyId;
        if (!companyId) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true, emailConfig: true },
        });
        if (!company) {
            return res.status(404).json({ error: 'Company not found' });
        }

        const { clientId, tenantId } = resolveMicrosoftOAuthCredentials(company.ssoConfig, company.emailConfig);
        if (!clientId) {
            return res.status(400).json({
                error: 'Microsoft Client ID is not configured yet. Enter Tenant ID, Client ID, and Client Secret, click Save All, then click Connect Microsoft 365.',
            });
        }

        const redirectUri = getRedirectUri();
        const state = signOAuthState({ companyId, provider: 'microsoft_email' });
        const query = [
            `client_id=${encodeURIComponent(clientId)}`,
            'response_type=code',
            `redirect_uri=${encodeURIComponent(redirectUri)}`,
            'response_mode=query',
            'prompt=consent',
            `scope=${encodeURIComponent(MICROSOFT_GRAPH_SCOPES)}`,
            `state=${encodeURIComponent(state)}`,
        ].join('&');

        res.json({ authUrl: `${getTenantBase(tenantId)}/oauth2/v2.0/authorize?${query}`, redirectUri });
    } catch (error: any) {
        console.error('[Microsoft OAuth] Failed to build authorization URL:', error?.message || 'unknown error');
        res.status(500).json({ error: 'Failed to build Microsoft authorization URL' });
    }
};

/**
 * GET /api/automation/microsoft/callback
 * Public by necessity (Microsoft redirects the browser here), but the signed state ties
 * the callback to a company. The refresh token is encrypted and stored server-side only;
 * it is never rendered in the HTML response or logged.
 */
export const handleCallback = async (req: Request, res: Response) => {
    const { code, state, error, error_description } = req.query;

    if (error) {
        const safeError = escapeHtml(error);
        const safeDescription = escapeHtml(error_description);
        return res
            .status(400)
            .send(renderErrorPage(`${safeError}${safeDescription ? `: ${safeDescription}` : ''}`));
    }

    let payload: any = null;
    try {
        payload = state ? verifyOAuthState(String(state)) : null;
    } catch {
        payload = null;
    }
    if (!payload || !payload.companyId || payload.provider !== 'microsoft_email') {
        return res
            .status(400)
            .send(renderErrorPage('Authorization session expired or invalid. Please return to Settings → Email and click Connect Microsoft 365 again.'));
    }
    if (!code) {
        return res.status(400).send(renderErrorPage('Microsoft did not return an authorization code.'));
    }

    const companyId = String(payload.companyId);

    try {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true, emailConfig: true },
        });
        if (!company) {
            return res.status(404).send(renderErrorPage('Company record not found.'));
        }

        const { clientId, clientSecret, tenantId } = resolveMicrosoftOAuthCredentials(company.ssoConfig, company.emailConfig);
        if (!clientId) {
            console.error('[Microsoft OAuth] Callback received but the Microsoft client id is not configured.');
            return res.status(500).send(renderErrorPage('Microsoft Client ID is not configured for this company.'));
        }

        const params = new URLSearchParams();
        params.append('client_id', clientId);
        params.append('scope', MICROSOFT_GRAPH_SCOPES);
        params.append('code', String(code));
        params.append('redirect_uri', getRedirectUri());
        params.append('grant_type', 'authorization_code');
        // Azure public clients forbid a client secret; confidential clients require it.
        if (clientSecret) params.append('client_secret', clientSecret);

        const response = await axios.post(`${getTenantBase(tenantId)}/oauth2/v2.0/token`, params, {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 30000,
        });

        const refreshToken = response.data?.refresh_token;
        if (!refreshToken) {
            throw new Error('Microsoft token response did not include a refresh token (ensure offline_access permission is granted)');
        }

        const encryptedRefreshToken = encryptPII(refreshToken);
        if (!encryptedRefreshToken) {
            throw new Error('Failed to encrypt the Microsoft refresh token');
        }

        // JSON merge: keep every other provider/department setting untouched.
        const existingEmailConfig =
            company.emailConfig && typeof company.emailConfig === 'object' && !Array.isArray(company.emailConfig)
                ? (company.emailConfig as Record<string, any>)
                : {};
        const existingDefault =
            existingEmailConfig.default && typeof existingEmailConfig.default === 'object'
                ? existingEmailConfig.default
                : {};

        await prisma.company.update({
            where: { id: companyId },
            data: {
                emailConfig: {
                    ...existingEmailConfig,
                    default: { ...existingDefault, microsoftRefreshToken: encryptedRefreshToken },
                },
            },
        });

        // Naya refresh token ab DB me hai: cached emailConfig stale na serve ho.
        invalidate(`email-config:${companyId}`);

        return res.send(SUCCESS_HTML);
    } catch (error: any) {
        const gatewayError = error?.response?.data;
        // Server log: error code/message only, never the gateway payload or tokens.
        console.error(
            '[Microsoft OAuth] Token exchange failed:',
            gatewayError?.error || error?.message || 'unknown error'
        );

        if (isMissingEncryptionKeyError(error)) {
            return res.status(503).send(renderErrorPage(escapeHtml(MISSING_ENCRYPTION_KEY_MESSAGE)));
        }

        const description =
            gatewayError?.error_description ||
            gatewayError?.error ||
            (typeof error?.message === 'string' && error.message.includes('refresh token')
                ? error.message
                : undefined);
        return res.status(500).send(renderErrorPage(description ? escapeHtml(description) : undefined));
    }
};
