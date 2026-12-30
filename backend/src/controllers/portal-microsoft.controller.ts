import { Request, Response } from 'express';
import axios from 'axios';
import prisma from '../prisma/client';
import { ClientAuthRequest } from '../middleware/client.auth';
import { encryptPII } from '../utils/crypto.util';
import { getOAuthStateSecret, signOAuthState, verifyOAuthState } from '../utils/oauth-state';
import {
    getBackendBaseUrl,
    isMissingEncryptionKeyError,
    MISSING_ENCRYPTION_KEY_MESSAGE,
} from '../utils/backend-url';
import {
    MICROSOFT_PORTAL_GRAPH_SCOPES,
    normalizeShortGraphScopes,
    resolveMicrosoftOAuthApp,
} from '../services/graph-token.service';
import * as portalMs from '../services/portal-microsoft.service';
import { buildContentDisposition } from '../utils/http';

const PROVIDER_PORTAL = 'microsoft_portal';
const DEFAULT_EXPIRY_MS = 55 * 60 * 1000;

const escapeHtml = (value: unknown): string =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[ch] as string));

export const getPortalMicrosoftRedirectUri = () =>
    `${getBackendBaseUrl()}/api/portal/microsoft/callback`;

const getFrontendBaseUrl = () =>
    (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');

const sanitizePortalReturnPath = (raw: unknown, fallback = '/portal/microsoft'): string => {
    if (typeof raw !== 'string') return fallback;
    const trimmed = raw.trim();
    if (!trimmed.startsWith('/portal') || trimmed.startsWith('//') || /[\r\n]/.test(trimmed)) {
        return fallback;
    }
    return trimmed;
};

const appendPortalQueryParam = (baseUrl: string, path: string, key: string, value: string): string => {
    const sep = path.includes('?') ? '&' : '?';
    return `${baseUrl}${path}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
};

/**
 * Extracts verified lowercase Microsoft email candidates including B2B Guest (`#EXT#`) UPN forms
 * so external guests invited into the company's M365 Teams/SharePoint tenant match seamlessly.
 */
export const extractVerifiedMicrosoftEmails = (profile: {
    mail?: unknown;
    userPrincipalName?: unknown;
    otherMails?: unknown;
}): string[] => {
    const out = new Set<string>();
    const add = (val: unknown) => {
        if (typeof val !== 'string') return;
        const clean = val.trim().toLowerCase();
        if (clean) out.add(clean);
    };

    add(profile?.mail);
    add(profile?.userPrincipalName);
    if (Array.isArray(profile?.otherMails)) {
        for (const m of profile.otherMails) add(m);
    }

    if (typeof profile?.userPrincipalName === 'string') {
        const upn = profile.userPrincipalName.trim().toLowerCase();
        const extIdx = upn.indexOf('#ext#@');
        if (extIdx > 0) {
            const localGuest = upn.slice(0, extIdx);
            const decoded = localGuest.replace(/_([^_@]+)$/, '@$1');
            if (decoded.includes('@')) out.add(decoded);
        }
    }

    return Array.from(out);
};

const renderPortalErrorPage = (detail?: string) => `
    <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #a4262c;">Microsoft 365 connection failed</h1>
        <p>Please return to Client Portal → Profile or Microsoft Workspace and try again.</p>
        ${detail ? `<p>Error: ${detail}</p>` : ''}
    </div>`;

const resolvePortalActorEmail = (req: ClientAuthRequest): string => {
    const actor = req.portalActor!;
    const raw =
        actor.actorType === 'client_member'
            ? req.clientTeamMember?.email
            : req.client?.email;
    return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
};

const handleServiceError = (res: Response, error: any, fallback: string) => {
    const rawStatus = typeof error?.status === 'number' ? error.status : 500;
    const status = rawStatus === 401 ? 502 : rawStatus;
    if (status >= 500) {
        console.error(`[PortalMicrosoft] ${fallback}:`, error?.message || error);
    }
    const message =
        rawStatus === 401
            ? 'Your Microsoft 365 authorization expired or access was rejected. Reconnect your Microsoft account and retry.'
            : error?.message || fallback;
    return res.status(status).json({ error: message });
};

/** GET /api/portal/microsoft/status */
export const getPortalMicrosoftStatus = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const conn = await portalMs.findPortalConnectionForActor(actor);
        const connected = Boolean(conn && conn.companyId === actor.companyId);

        res.json({
            connected,
            microsoftEmail: connected ? conn!.microsoftEmail : resolvePortalActorEmail(req),
            microsoftUserId: connected ? conn!.microsoftUserId || '' : '',
            scopes: connected ? conn!.scopes : [],
            connectedAt: connected ? conn!.connectedAt : null,
            portalConnectRedirectUri: getPortalMicrosoftRedirectUri(),
        });
    } catch (error) {
        console.error('[PortalMicrosoft] getStatus error:', error);
        res.status(500).json({ error: 'Failed to load Microsoft 365 connection status' });
    }
};

/** GET /api/portal/microsoft/connect */
export const getPortalMicrosoftConnectUrl = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const company = await prisma.company.findUnique({
            where: { id: actor.companyId },
            select: { ssoConfig: true, integrationsConfig: true },
        });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const { clientId, tenantId } = resolveMicrosoftOAuthApp(company.ssoConfig, company.integrationsConfig);
        if (!clientId) {
            return res.status(400).json({
                error: 'Microsoft 365 OAuth app is not configured by your workspace provider yet.',
            });
        }

        const returnTo = sanitizePortalReturnPath(req.query.returnTo, '/portal/microsoft');
        const state = signOAuthState(
            {
                provider: PROVIDER_PORTAL,
                companyId: actor.companyId,
                actorType: actor.actorType,
                clientId: actor.clientId,
                memberId: actor.memberId || null,
                returnTo,
            },
            getOAuthStateSecret()
        );

        const loginHint = resolvePortalActorEmail(req);
        const promptMode = req.query.reconsent === '1' ? 'consent' : 'select_account';
        const query = new URLSearchParams({
            client_id: clientId,
            response_type: 'code',
            redirect_uri: getPortalMicrosoftRedirectUri(),
            response_mode: 'query',
            prompt: promptMode,
            scope: MICROSOFT_PORTAL_GRAPH_SCOPES.join(' '),
            state,
            ...(loginHint ? { login_hint: loginHint } : {}),
        });

        res.json({
            authUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize?${query.toString()}`,
            redirectUri: getPortalMicrosoftRedirectUri(),
        });
    } catch (error) {
        console.error('[PortalMicrosoft] getConnectUrl error:', error);
        res.status(500).json({ error: 'Failed to build Microsoft authorization URL' });
    }
};

/**
 * GET /api/portal/microsoft/callback
 * Public callback validated by HMAC signed state + email match against the Client or ClientTeamMember.
 */
export const handlePortalMicrosoftCallback = async (req: Request, res: Response) => {
    const { code, state, error, error_description } = req.query;
    const frontendUrl = getFrontendBaseUrl();

    let payload: any = null;
    try {
        payload = state ? verifyOAuthState(String(state), getOAuthStateSecret()) : null;
    } catch {
        payload = null;
    }
    const targetPath = sanitizePortalReturnPath(payload?.returnTo, '/portal/microsoft');

    if (error) {
        return res.redirect(
            appendPortalQueryParam(frontendUrl, targetPath, 'ms_error', String(error_description || error))
        );
    }

    if (
        !payload ||
        payload.provider !== PROVIDER_PORTAL ||
        !payload.companyId ||
        !payload.clientId ||
        !code
    ) {
        return res.redirect(
            appendPortalQueryParam(
                frontendUrl,
                targetPath,
                'ms_error',
                'Authorization session expired or invalid. Please retry from Client Portal.'
            )
        );
    }

    const companyId = String(payload.companyId);
    const clientId = String(payload.clientId);
    const actorType: 'client' | 'client_member' =
        payload.actorType === 'client_member' ? 'client_member' : 'client';
    const memberId = payload.memberId ? String(payload.memberId) : null;

    try {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true, integrationsConfig: true },
        });
        if (!company) {
            return res.status(404).send(renderPortalErrorPage('Company record not found.'));
        }

        let portalEmail = '';
        if (actorType === 'client_member') {
            if (!memberId) {
                return res.status(400).send(renderPortalErrorPage('Missing client member identifier.'));
            }
            const member = await prisma.clientTeamMember.findFirst({
                where: { id: memberId, clientId, companyId, status: { not: 'disabled' } },
                select: { email: true },
            });
            if (!member) {
                return res.status(404).send(renderPortalErrorPage('Client team member not found or disabled.'));
            }
            portalEmail = (member.email || '').trim().toLowerCase();
        } else {
            const client = await prisma.client.findFirst({
                where: { id: clientId, companyId },
                select: { email: true },
            });
            if (!client) {
                return res.status(404).send(renderPortalErrorPage('Client record not found.'));
            }
            portalEmail = (client.email || '').trim().toLowerCase();
        }

        const { clientId: appClientId, clientSecret, tenantId } = resolveMicrosoftOAuthApp(company.ssoConfig, company.integrationsConfig);
        if (!appClientId) {
            return res.status(500).send(renderPortalErrorPage('Microsoft Client ID is not configured.'));
        }

        const params = new URLSearchParams();
        params.append('client_id', appClientId);
        params.append('scope', MICROSOFT_PORTAL_GRAPH_SCOPES.join(' '));
        params.append('code', String(code));
        params.append('redirect_uri', getPortalMicrosoftRedirectUri());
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
            params: { $select: 'id,mail,userPrincipalName,otherMails' },
            timeout: 15000,
        });

        const candidateEmails = extractVerifiedMicrosoftEmails(profileResp.data || {});
        if (!portalEmail || !candidateEmails.includes(portalEmail)) {
            return res
                .status(403)
                .send(
                    renderPortalErrorPage(
                        `Signed-in Microsoft email (${escapeHtml(candidateEmails[0] || 'unknown')}) does not match your Client Portal account (${escapeHtml(portalEmail || 'unknown')}).`
                    )
                );
        }

        const encryptedAccess = encryptPII(accessToken);
        const encryptedRefresh = encryptPII(refreshToken);
        if (!encryptedAccess || !encryptedRefresh) {
            throw new Error('Failed to encrypt portal Microsoft tokens');
        }

        const expiresIn = Number(tokenResp.data?.expires_in);
        const expiresAt =
            Number.isFinite(expiresIn) && expiresIn > 0
                ? new Date(Date.now() + expiresIn * 1000)
                : new Date(Date.now() + DEFAULT_EXPIRY_MS);

        const rawScope = typeof tokenResp.data?.scope === 'string' ? tokenResp.data.scope.trim() : '';
        const scopes = normalizeShortGraphScopes(
            rawScope ? rawScope.split(/\s+/).filter(Boolean) : MICROSOFT_PORTAL_GRAPH_SCOPES
        );

        const microsoftUserId = typeof profileResp.data?.id === 'string' ? profileResp.data.id : null;
        if (actorType === 'client_member' && memberId) {
            await prisma.portalMicrosoftConnection.upsert({
                where: { clientTeamMemberId: memberId },
                create: {
                    companyId,
                    clientTeamMemberId: memberId,
                    microsoftUserId,
                    microsoftEmail: portalEmail,
                    accessToken: encryptedAccess,
                    refreshToken: encryptedRefresh,
                    expiresAt,
                    scopes,
                },
                update: {
                    companyId,
                    microsoftUserId,
                    microsoftEmail: portalEmail,
                    accessToken: encryptedAccess,
                    refreshToken: encryptedRefresh,
                    expiresAt,
                    scopes,
                    connectedAt: new Date(),
                },
            });
        } else {
            await prisma.portalMicrosoftConnection.upsert({
                where: { clientId },
                create: {
                    companyId,
                    clientId,
                    microsoftUserId,
                    microsoftEmail: portalEmail,
                    accessToken: encryptedAccess,
                    refreshToken: encryptedRefresh,
                    expiresAt,
                    scopes,
                },
                update: {
                    companyId,
                    microsoftUserId,
                    microsoftEmail: portalEmail,
                    accessToken: encryptedAccess,
                    refreshToken: encryptedRefresh,
                    expiresAt,
                    scopes,
                    connectedAt: new Date(),
                },
            });
        }

        return res.redirect(appendPortalQueryParam(frontendUrl, targetPath, 'connected', '1'));
    } catch (error: any) {
        if (isMissingEncryptionKeyError(error)) {
            return res.redirect(
                appendPortalQueryParam(frontendUrl, targetPath, 'ms_error', MISSING_ENCRYPTION_KEY_MESSAGE)
            );
        }
        const gatewayErr = error?.response?.data?.error_description || error?.response?.data?.error;
        console.error('[PortalMicrosoft] Callback failed:', gatewayErr || error?.message || 'unknown error');
        return res.redirect(
            appendPortalQueryParam(
                frontendUrl,
                targetPath,
                'ms_error',
                String(gatewayErr || error?.message || 'Microsoft 365 connection failed')
            )
        );
    }
};

/** DELETE /api/portal/microsoft/connection */
export const disconnectPortalMicrosoft = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        if (actor.actorType === 'client_member' && actor.memberId) {
            await prisma.portalMicrosoftConnection.deleteMany({
                where: { clientTeamMemberId: actor.memberId, companyId: actor.companyId },
            });
        } else {
            await prisma.portalMicrosoftConnection.deleteMany({
                where: { clientId: actor.clientId, companyId: actor.companyId },
            });
        }
        res.json({ success: true });
    } catch (error) {
        console.error('[PortalMicrosoft] disconnect error:', error);
        res.status(500).json({ error: 'Failed to disconnect Microsoft 365 account' });
    }
};

/** GET /api/portal/microsoft/teams */
export const getPortalTeams = async (req: ClientAuthRequest, res: Response) => {
    try {
        res.json(await portalMs.getPortalTeamsOverview(req.portalActor!));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load Teams');
    }
};

/** GET /api/portal/microsoft/teams/:teamId/channels/:channelId/messages */
export const getPortalTeamChannelMessages = async (req: ClientAuthRequest, res: Response) => {
    try {
        res.json({
            messages: await portalMs.getPortalTeamChannelMessages(
                req.portalActor!,
                req.params.teamId,
                req.params.channelId
            ),
        });
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load Teams channel messages');
    }
};

/** GET /api/portal/projects/:id/sharepoint/items */
export const listPortalProjectSharePointItems = async (req: ClientAuthRequest, res: Response) => {
    try {
        const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
        res.json(await portalMs.listPortalProjectSharePointItems(req.portalActor!, req.params.id, folderId));
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to load project SharePoint files');
    }
};

/** POST /api/portal/projects/:id/sharepoint/upload */
export const uploadPortalSharePointFile = async (req: ClientAuthRequest, res: Response) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
        const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : undefined;
        const item = await portalMs.uploadPortalSharePointFile(req.portalActor!, req.params.id, folderId, req.file);
        res.status(201).json(item);
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to upload file to SharePoint');
    }
};

/** POST /api/portal/projects/:id/sharepoint/files */
export const createPortalSharePointFile = async (req: ClientAuthRequest, res: Response) => {
    try {
        const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : undefined;
        const item = await portalMs.createPortalSharePointFile(req.portalActor!, req.params.id, folderId, {
            name: req.body?.name,
            fileType: req.body?.fileType,
            content: req.body?.content,
        });
        res.status(201).json(item);
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to create file in SharePoint');
    }
};

/** GET /api/portal/projects/:id/sharepoint/items/:itemId/content */
export const downloadPortalSharePointItem = async (req: ClientAuthRequest, res: Response) => {
    try {
        const inline = req.query.inline === '1' || req.query.inline === 'true';
        const { stream, name, mimeType } = await portalMs.streamPortalSharePointItem(
            req.portalActor!,
            req.params.id,
            req.params.itemId
        );
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', buildContentDisposition(name, inline ? 'inline' : 'attachment'));
        stream.pipe(res);
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to download SharePoint file');
    }
};

/** POST /api/portal/projects/:id/sharepoint/items/:itemId/preview */
export const getPortalSharePointItemPreview = async (req: ClientAuthRequest, res: Response) => {
    try {
        res.json(
            await portalMs.getPortalSharePointItemPreview(
                req.portalActor!,
                req.params.id,
                req.params.itemId
            )
        );
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to prepare SharePoint file preview');
    }
};

/** GET /api/portal/projects/:id/sharepoint/items/:itemId/preview-pdf */
export const streamPortalSharePointItemPdf = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { stream, name } = await portalMs.streamPortalSharePointItemPdf(
            req.portalActor!,
            req.params.id,
            req.params.itemId
        );
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', buildContentDisposition(name, 'inline'));
        stream.pipe(res);
    } catch (error: any) {
        handleServiceError(res, error, 'Failed to render PDF preview');
    }
};
