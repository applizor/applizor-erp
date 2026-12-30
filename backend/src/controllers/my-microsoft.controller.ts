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
import * as myMs from '../services/my-microsoft.service';
import { buildContentDisposition } from '../utils/http';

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

const getFrontendBaseUrl = () =>
    (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');

const sanitizeReturnPath = (raw: unknown, fallback = '/my-microsoft'): string => {
    if (typeof raw !== 'string') return fallback;
    const trimmed = raw.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /[\r\n]/.test(trimmed)) {
        return fallback;
    }
    return trimmed;
};

const appendQueryParam = (baseUrl: string, path: string, key: string, value: string): string => {
    const sep = path.includes('?') ? '&' : '?';
    return `${baseUrl}${path}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
};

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
            select: { ssoConfig: true, integrationsConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const { clientId, tenantId } = resolveMicrosoftOAuthApp(company.ssoConfig, company.integrationsConfig);
        if (!clientId) {
            return res.status(400).json({
                error: 'Microsoft OAuth app is not configured for this company. Ask an admin to configure Microsoft Client ID.',
            });
        }

        const returnTo = sanitizeReturnPath(req.query.returnTo, '/my-microsoft');
        const state = signOAuthState(
            { userId, companyId, provider: PROVIDER_USER, returnTo },
            getOAuthStateSecret()
        );
        const promptMode = req.query.reconsent === '1' ? 'consent' : 'select_account';
        const query = new URLSearchParams({
            client_id: clientId,
            response_type: 'code',
            redirect_uri: getMyRedirectUri(),
            response_mode: 'query',
            prompt: promptMode,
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
    const frontendUrl = getFrontendBaseUrl();

    let payload: any = null;
    try {
        payload = state ? verifyOAuthState(String(state), getOAuthStateSecret()) : null;
    } catch {
        payload = null;
    }
    const targetPath = sanitizeReturnPath(payload?.returnTo, '/my-microsoft');

    if (error) {
        const msg = String(error_description || error || 'Microsoft connection failed');
        if (frontendUrl) {
            return res.redirect(appendQueryParam(frontendUrl, targetPath, 'ms_error', msg));
        }
        return res.status(400).send(renderUserErrorPage(escapeHtml(msg)));
    }

    if (!payload || payload.provider !== PROVIDER_USER || !payload.userId || !payload.companyId || !code) {
        const msg = 'Authorization session expired or invalid. Please retry connecting Microsoft 365.';
        if (frontendUrl) {
            return res.redirect(appendQueryParam(frontendUrl, targetPath, 'ms_error', msg));
        }
        return res.status(400).send(renderUserErrorPage(msg));
    }

    const userId = String(payload.userId);
    const companyId = String(payload.companyId);

    try {
        const [user, company] = await Promise.all([
            prisma.user.findUnique({ where: { id: userId }, select: { id: true, companyId: true, email: true } }),
            prisma.company.findUnique({ where: { id: companyId }, select: { ssoConfig: true, integrationsConfig: true } }),
        ]);

        if (!user || user.companyId !== companyId || !company) {
            return res.status(404).send(renderUserErrorPage('User or company record not found.'));
        }

        const { clientId, clientSecret, tenantId } = resolveMicrosoftOAuthApp(company.ssoConfig, company.integrationsConfig);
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
            const mismatchMsg = `Signed-in Microsoft email (${microsoftEmail || 'unknown'}) does not match your ERP account (${erpEmail}).`;
            return res.redirect(appendQueryParam(frontendUrl, targetPath, 'ms_error', mismatchMsg));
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

        return res.redirect(appendQueryParam(frontendUrl, targetPath, 'connected', '1'));
    } catch (error: any) {
        if (isMissingEncryptionKeyError(error)) {
            return res.redirect(appendQueryParam(frontendUrl, targetPath, 'ms_error', MISSING_ENCRYPTION_KEY_MESSAGE));
        }
        const gatewayErr = error?.response?.data?.error_description || error?.response?.data?.error;
        console.error('[MyMicrosoft] Callback failed:', gatewayErr || error?.message || 'unknown error');
        return res.redirect(
            appendQueryParam(
                frontendUrl,
                targetPath,
                'ms_error',
                String(gatewayErr || error?.message || 'Microsoft 365 connection failed')
            )
        );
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

const reqIdentity = (req: AuthRequest) => ({
    id: req.user!.id,
    companyId: req.user!.companyId,
    email: req.user!.email,
});

const handleServiceError = (res: Response, error: any, fallback: string) => {
    const rawStatus = typeof error?.status === 'number' ? error.status : 500;
    const status = rawStatus === 401 ? 502 : rawStatus;
    if (status >= 500) console.error(`[MyMicrosoft] ${fallback}:`, error?.message || error);
    const message =
        rawStatus === 401
            ? 'Microsoft 365 authorization expired or was rejected. Reconnect Microsoft 365 and retry.'
            : error?.message || fallback;
    return res.status(status).json({ error: message });
};

export const listMyDriveItems = async (req: AuthRequest, res: Response) => {
    try {
        const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
        res.json(await myMs.listMyOneDriveAndProjectFolders(reqIdentity(req), folderId));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load OneDrive items');
    }
};

export const uploadMyDriveFile = async (req: AuthRequest, res: Response) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
        const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : undefined;
        res.status(201).json(await myMs.uploadMyOneDriveFile(reqIdentity(req), folderId, req.file));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to upload OneDrive file');
    }
};

export const createMyDriveFile = async (req: AuthRequest, res: Response) => {
    try {
        const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : undefined;
        res.status(201).json(
            await myMs.createMyOneDriveFile(reqIdentity(req), folderId, {
                name: req.body?.name,
                fileType: req.body?.fileType,
                content: req.body?.content,
            })
        );
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to create OneDrive file');
    }
};

export const createMyDriveFolder = async (req: AuthRequest, res: Response) => {
    try {
        const parentFolderId = typeof req.body?.parentFolderId === 'string' ? req.body.parentFolderId : undefined;
        const name = typeof req.body?.name === 'string' ? req.body.name : '';
        res.status(201).json(await myMs.createMyOneDriveFolder(reqIdentity(req), parentFolderId, name));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to create OneDrive folder');
    }
};

export const downloadMyDriveItem = async (req: AuthRequest, res: Response) => {
    try {
        const inline = req.query.inline === '1' || req.query.inline === 'true';
        const { stream, name, mimeType } = await myMs.streamMyOneDriveFile(reqIdentity(req), req.params.itemId);
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', buildContentDisposition(name, inline ? 'inline' : 'attachment'));
        stream.pipe(res);
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to download OneDrive file');
    }
};

export const getMyDriveItemPreview = async (req: AuthRequest, res: Response) => {
    try {
        res.json(await myMs.getMyOneDriveItemPreview(reqIdentity(req), req.params.itemId));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load OneDrive file preview');
    }
};

export const streamMyDriveItemPdf = async (req: AuthRequest, res: Response) => {
    try {
        const { stream, name } = await myMs.streamMyOneDriveItemPdf(reqIdentity(req), req.params.itemId);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', buildContentDisposition(name, 'inline'));
        stream.pipe(res);
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to render OneDrive PDF preview');
    }
};

export const getMyOutlookEvents = async (req: AuthRequest, res: Response) => {
    try {
        const start = typeof req.query.start === 'string' ? req.query.start : undefined;
        const end = typeof req.query.end === 'string' ? req.query.end : undefined;
        res.json(await myMs.getMyOutlookEvents(reqIdentity(req), start, end));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load Outlook calendar events');
    }
};

export const syncMyTasks = async (req: AuthRequest, res: Response) => {
    try {
        res.json(await myMs.syncMyTasksToOutlook(reqIdentity(req)));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to sync assigned tasks to Outlook');
    }
};

export const getMyOutlookMessages = async (req: AuthRequest, res: Response) => {
    try {
        res.json(await myMs.getMyOutlookMessages(reqIdentity(req)));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load Outlook inbox');
    }
};

export const sendMyOutlookEmail = async (req: AuthRequest, res: Response) => {
    try {
        await myMs.sendMyOutlookEmail(reqIdentity(req), req.body || {});
        res.json({ success: true });
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to send email via Outlook');
    }
};

export const getMyTeams = async (req: AuthRequest, res: Response) => {
    try {
        res.json(await myMs.getMyTeamsOverview(reqIdentity(req)));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load Microsoft Teams');
    }
};

export const getMyTeamChannelMessages = async (req: AuthRequest, res: Response) => {
    try {
        const messages = await myMs.getMyTeamChannelMessages(
            reqIdentity(req),
            req.params.teamId,
            req.params.channelId
        );
        res.json({ messages });
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load Teams channel messages');
    }
};
