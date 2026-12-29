import { Request, Response } from 'express';
import axios from 'axios';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { encryptPII } from '../utils/crypto.util';
import { getOAuthStateSecret, signOAuthState, verifyOAuthState } from '../utils/oauth-state';
import {
    getBackendBaseUrl,
    isMissingEncryptionKeyError,
    MISSING_ENCRYPTION_KEY_MESSAGE,
} from '../utils/backend-url';
import {
    MICROSOFT_USER_GRAPH_SCOPES,
    normalizeShortGraphScopes,
    resolveMicrosoftOAuthApp,
} from '../services/graph-token.service';
import { normalizeSharePointPath } from '../services/sharepoint.service';

const PROVIDER_USER = 'microsoft_user';
const DEFAULT_EXPIRY_MS = 55 * 60 * 1000;

const escapeHtml = (value: unknown): string =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[ch] as string));

const getMyRedirectUri = () => `${getBackendBaseUrl()}/api/my-microsoft/callback`;

const USER_SUCCESS_HTML = `
    <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #107c10;">Personal Microsoft 365 connected</h1>
        <p>Your Microsoft 365 account has been connected to Applizor ERP. You can close this window and refresh your workspace.</p>
    </div>`;

const renderUserErrorPage = (detail?: string) => `
    <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #a4262c;">Personal Microsoft 365 connection failed</h1>
        <p>Please return to My Profile or My Microsoft 365 and try again.</p>
        ${detail ? `<p>Error: ${detail}</p>` : ''}
    </div>`;

/**
 * GET /api/my-microsoft/status
 * Reports connection mode & capabilities strictly for req.user (tokens never returned).
 */
export const getMyStatus = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user?.id;
        const companyId = req.user?.companyId;
        if (!userId || !companyId) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const [conn, company] = await Promise.all([
            prisma.userMicrosoftConnection.findUnique({ where: { userId } }),
            prisma.company.findUnique({
                where: { id: companyId },
                select: { integrationsConfig: true },
            }),
        ]);

        const msCompany = ((company?.integrationsConfig as any)?.microsoft || {}) as Record<string, any>;
        const appOnlyEnabled = Boolean(msCompany.appOnlyEnabled);
        const isDelegated = Boolean(conn && conn.companyId === companyId);

        return res.json({
            connected: isDelegated || appOnlyEnabled,
            mode: isDelegated ? 'delegated' : appOnlyEnabled ? 'app_only' : 'none',
            canReadInbox: isDelegated,
            canReadChats: isDelegated,
            microsoftEmail: isDelegated ? conn!.microsoftEmail : req.user?.email || '',
            scopes: isDelegated ? conn!.scopes : [],
            personalFolderPath: conn?.personalFolderPath || '',
            syncOutlookTasks: Boolean(conn?.syncOutlookTasks),
            connectedAt: isDelegated ? conn!.connectedAt : null,
            appOnlyEnabled,
            userConnectRedirectUri: getMyRedirectUri(),
        });
    } catch (error) {
        console.error('[MyMicrosoft] getMyStatus error:', error);
        return res.status(500).json({ error: 'Failed to load Microsoft 365 status' });
    }
};

/**
 * GET /api/my-microsoft/connect
 * Builds a signed OAuth consent URL bound strictly to req.user.id + req.user.companyId.
 */
export const getMyConnectUrl = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user?.id;
        const companyId = req.user?.companyId;
        if (!userId || !companyId) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const { clientId, tenantId } = resolveMicrosoftOAuthApp(company.ssoConfig);
        if (!clientId) {
            return res.status(400).json({
                error: 'Microsoft OAuth app is not configured for this company. Ask an admin to configure Microsoft Client ID.',
            });
        }

        const state = signOAuthState(
            { userId, companyId, provider: PROVIDER_USER },
            getOAuthStateSecret()
        );
        const query = new URLSearchParams({
            client_id: clientId,
            response_type: 'code',
            redirect_uri: getMyRedirectUri(),
            response_mode: 'query',
            prompt: 'consent',
            scope: MICROSOFT_USER_GRAPH_SCOPES.join(' '),
            state,
        });

        return res.json({
            authUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize?${query.toString()}`,
            redirectUri: getMyRedirectUri(),
        });
    } catch (error) {
        console.error('[MyMicrosoft] getMyConnectUrl error:', error);
        return res.status(500).json({ error: 'Failed to build Microsoft authorization URL' });
    }
};

/**
 * GET /api/my-microsoft/callback
 * Public callback validated by HMAC signed state + strict email match against User.email.
 */
export const handleMyCallback = async (req: Request, res: Response) => {
    const { code, state, error, error_description } = req.query;

    if (error) {
        return res
            .status(400)
            .send(renderUserErrorPage(escapeHtml(error_description || error)));
    }

    let payload: any = null;
    try {
        payload = state ? verifyOAuthState(String(state), getOAuthStateSecret()) : null;
    } catch {
        payload = null;
    }
    if (!payload || payload.provider !== PROVIDER_USER || !payload.userId || !payload.companyId || !code) {
        return res
            .status(400)
            .send(renderUserErrorPage('Authorization session expired or invalid. Please retry connecting Microsoft 365.'));
    }

    const userId = String(payload.userId);
    const companyId = String(payload.companyId);

    try {
        const [user, company] = await Promise.all([
            prisma.user.findUnique({ where: { id: userId }, select: { id: true, companyId: true, email: true } }),
            prisma.company.findUnique({ where: { id: companyId }, select: { ssoConfig: true } }),
        ]);

        if (!user || user.companyId !== companyId || !company) {
            return res.status(404).send(renderUserErrorPage('User or company record not found.'));
        }

        const { clientId, clientSecret, tenantId } = resolveMicrosoftOAuthApp(company.ssoConfig);
        if (!clientId) {
            return res.status(500).send(renderUserErrorPage('Microsoft Client ID is not configured for this company.'));
        }

        const params = new URLSearchParams();
        params.append('client_id', clientId);
        params.append('scope', MICROSOFT_USER_GRAPH_SCOPES.join(' '));
        params.append('code', String(code));
        params.append('redirect_uri', getMyRedirectUri());
        params.append('grant_type', 'authorization_code');
        if (clientSecret) params.append('client_secret', clientSecret);

        const tokenResp = await axios.post(
            `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
            params,
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000 }
        );

        const accessToken = tokenResp.data?.access_token;
        const refreshToken = tokenResp.data?.refresh_token;
        if (!accessToken || !refreshToken) {
            throw new Error('Microsoft token response did not include access and refresh tokens');
        }

        const profileResp = await axios.get('https://graph.microsoft.com/v1.0/me', {
            headers: { Authorization: `Bearer ${accessToken}` },
            params: { $select: 'id,mail,userPrincipalName' },
            timeout: 15000,
        });

        const rawEmail = profileResp.data?.mail || profileResp.data?.userPrincipalName;
        const microsoftEmail = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
        const erpEmail = (user.email || '').trim().toLowerCase();

        if (!microsoftEmail || microsoftEmail !== erpEmail) {
            return res
                .status(403)
                .send(
                    renderUserErrorPage(
                        `Signed-in Microsoft email (${escapeHtml(microsoftEmail || 'unknown')}) does not match your ERP account (${escapeHtml(erpEmail)}).`
                    )
                );
        }

        const encryptedAccess = encryptPII(accessToken);
        const encryptedRefresh = encryptPII(refreshToken);
        if (!encryptedAccess || !encryptedRefresh) {
            throw new Error('Failed to encrypt personal Microsoft tokens');
        }

        const expiresIn = Number(tokenResp.data?.expires_in);
        const expiresAt =
            Number.isFinite(expiresIn) && expiresIn > 0
                ? new Date(Date.now() + expiresIn * 1000)
                : new Date(Date.now() + DEFAULT_EXPIRY_MS);

        const rawScope = typeof tokenResp.data?.scope === 'string' ? tokenResp.data.scope.trim() : '';
        const scopes = normalizeShortGraphScopes(
            rawScope ? rawScope.split(/\s+/).filter(Boolean) : MICROSOFT_USER_GRAPH_SCOPES
        );

        await prisma.userMicrosoftConnection.upsert({
            where: { userId },
            create: {
                companyId,
                userId,
                microsoftUserId: typeof profileResp.data?.id === 'string' ? profileResp.data.id : null,
                microsoftEmail,
                accessToken: encryptedAccess,
                refreshToken: encryptedRefresh,
                expiresAt,
                scopes,
                connectedAt: new Date(),
            },
            update: {
                microsoftUserId: typeof profileResp.data?.id === 'string' ? profileResp.data.id : undefined,
                microsoftEmail,
                accessToken: encryptedAccess,
                refreshToken: encryptedRefresh,
                expiresAt,
                scopes,
            },
        });

        return res.send(USER_SUCCESS_HTML);
    } catch (error: any) {
        if (isMissingEncryptionKeyError(error)) {
            return res.status(503).send(renderUserErrorPage(escapeHtml(MISSING_ENCRYPTION_KEY_MESSAGE)));
        }
        const gatewayErr = error?.response?.data?.error_description || error?.response?.data?.error;
        console.error('[MyMicrosoft] Callback failed:', gatewayErr || error?.message || 'unknown error');
        return res.status(500).send(renderUserErrorPage(gatewayErr ? escapeHtml(gatewayErr) : undefined));
    }
};

/** PUT /api/my-microsoft/preferences */
export const updateMyPreferences = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user?.id;
        const companyId = req.user?.companyId;
        if (!userId || !companyId) return res.status(401).json({ error: 'Authentication required' });

        const conn = await prisma.userMicrosoftConnection.findUnique({ where: { userId } });
        if (!conn || conn.companyId !== companyId) {
            return res.status(400).json({ error: 'Connect your Microsoft 365 account first to save personal sync preferences' });
        }

        const { personalFolderPath, syncOutlookTasks } = req.body || {};
        const updateData: Record<string, any> = {};

        if (personalFolderPath !== undefined) {
            if (typeof personalFolderPath !== 'string') {
                return res.status(400).json({ error: 'personalFolderPath must be a string' });
            }
            updateData.personalFolderPath = personalFolderPath.trim()
                ? normalizeSharePointPath(personalFolderPath)
                : null;
        }
        if (typeof syncOutlookTasks === 'boolean') {
            updateData.syncOutlookTasks = syncOutlookTasks;
        }

        const updated = await prisma.userMicrosoftConnection.update({
            where: { userId },
            data: updateData,
            select: { personalFolderPath: true, syncOutlookTasks: true },
        });

        return res.json({ success: true, ...updated });
    } catch (error: any) {
        const status = typeof error?.status === 'number' ? error.status : 500;
        return res.status(status).json({ error: error?.message || 'Failed to update preferences' });
    }
};

/** DELETE /api/my-microsoft/connection */
export const disconnectMyConnection = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user?.id;
        const companyId = req.user?.companyId;
        if (!userId || !companyId) return res.status(401).json({ error: 'Authentication required' });

        await prisma.userMicrosoftConnection.deleteMany({ where: { userId, companyId } });
        return res.json({ success: true });
    } catch (error) {
        console.error('[MyMicrosoft] disconnectMyConnection error:', error);
        return res.status(500).json({ error: 'Failed to disconnect Microsoft 365' });
    }
};
