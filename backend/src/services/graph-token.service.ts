import axios from 'axios';
import prisma from '../prisma/client';
import { decryptPII, encryptPII } from '../utils/crypto.util';

/**
 * Per-tenant & per-user Microsoft Graph access token provider.
 *
 * - Company tokens live in `Company.integrationsConfig.microsoft` (encrypted with encryptPII).
 * - Per-user delegated tokens live in `UserMicrosoftConnection` (matched to user's ERP email).
 * - App-Only (`client_credentials`) tokens are resolved on demand for tenants with
 *   `appOnlyEnabled: true` and an explicit Entra tenantId (never `'common'`).
 * - Concurrent refreshes per company/user share one single-flight request.
 */
export const MICROSOFT_NOT_CONNECTED_MESSAGE = 'Microsoft 365 is not connected for this company';
export const MICROSOFT_USER_NOT_CONNECTED_MESSAGE = 'User Microsoft 365 account is not connected';
export const MICROSOFT_TOKEN_EXPIRY_MARGIN_MS = 60 * 1000;

const httpErr = (message: string, status: number): Error =>
    Object.assign(new Error(message), { status });

/** Full personal workspace scopes requested when an employee connects M365. */
export const MICROSOFT_USER_GRAPH_SCOPES = [
    'offline_access',
    'https://graph.microsoft.com/User.Read',
    'https://graph.microsoft.com/Calendars.ReadWrite',
    'https://graph.microsoft.com/Mail.Read',
    'https://graph.microsoft.com/Mail.Send',
    'https://graph.microsoft.com/Files.ReadWrite.All',
    'https://graph.microsoft.com/Sites.ReadWrite.All',
    'https://graph.microsoft.com/Team.ReadBasic.All',
    'https://graph.microsoft.com/Channel.ReadBasic.All',
    'https://graph.microsoft.com/ChannelMessage.Read.All',
    'https://graph.microsoft.com/Chat.Read',
];

/** Least-privilege portal scopes (SharePoint files & Teams only — never requests personal mail/calendar). */
export const MICROSOFT_PORTAL_GRAPH_SCOPES = [
    'offline_access',
    'https://graph.microsoft.com/User.Read',
    'https://graph.microsoft.com/Files.ReadWrite.All',
    'https://graph.microsoft.com/Sites.ReadWrite.All',
    'https://graph.microsoft.com/Team.ReadBasic.All',
    'https://graph.microsoft.com/Channel.ReadBasic.All',
    'https://graph.microsoft.com/ChannelMessage.Read.All',
    'https://graph.microsoft.com/Chat.Read',
];

const TOKEN_REFRESH_TIMEOUT_MS = 30000;
const DEFAULT_TOKEN_LIFETIME_MS = 55 * 60 * 1000;
const GRAPH_SCOPE_PREFIX = 'https://graph.microsoft.com/';

const tokenInFlight = new Map<string, Promise<string>>();
const userTokenInFlight = new Map<string, Promise<string>>();
const appOnlyInFlight = new Map<string, Promise<string>>();
const appOnlyCache = new Map<string, { token: string; expiresAt: number }>();

export type UserGraphMode = 'delegated' | 'app_only';

export interface ResolvedUserGraphContext {
    mode: UserGraphMode;
    accessToken: string;
    userPrefix: string;
    microsoftEmail: string;
}

interface MicrosoftGraphStoredConfig {
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: string;
    scopes?: string[];
    connectedAt?: string;
    appOnlyEnabled?: boolean;
    connectedTenantId?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isGenericMicrosoftTenant = (tenantId?: string | null): boolean =>
    ['', 'common', 'organizations', 'consumers'].includes((tenantId || '').trim().toLowerCase());

/**
 * Extracts verified Entra ID Tenant GUID (`tid`) purely from Microsoft's TLS token endpoint JWT
 * (`id_token` or `access_token`) — never from untrusted URL query parameters.
 */
export const extractVerifiedMicrosoftTenantId = (
    idToken?: unknown,
    accessToken?: unknown
): string | null => {
    for (const candidate of [idToken, accessToken]) {
        if (typeof candidate !== 'string') continue;
        const parts = candidate.split('.');
        if (parts.length < 2) continue;
        try {
            const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
            const tid = typeof payload?.tid === 'string' ? payload.tid.trim() : '';
            if (UUID_REGEX.test(tid) && !isGenericMicrosoftTenant(tid)) {
                return tid;
            }
        } catch {
            // Non-JWT or opaque token; continue checking next token candidate.
        }
    }
    return null;
};

const asObject = (value: unknown): Record<string, any> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : null;

const getStoredMicrosoftConfig = (integrationsConfig: unknown): MicrosoftGraphStoredConfig | null => {
    const config = asObject(integrationsConfig);
    const microsoft = config ? asObject(config.microsoft) : null;
    return microsoft ? (microsoft as MicrosoftGraphStoredConfig) : null;
};

export const normalizeShortGraphScopes = (scopes: string[]): string[] =>
    scopes
        .map((scope) => (scope.startsWith(GRAPH_SCOPE_PREFIX) ? scope.slice(GRAPH_SCOPE_PREFIX.length) : scope))
        .filter(Boolean);

/** Tenant OAuth app: Company.ssoConfig.microsoft pehle (secret decrypt), phir auto-captured Tenant ID, phir env. */
export const resolveMicrosoftOAuthApp = (ssoConfig: unknown, integrationsConfig?: unknown) => {
    const sso = asObject(ssoConfig) || {};
    const microsoft = asObject(sso.microsoft) || {};
    const storedMs = getStoredMicrosoftConfig(integrationsConfig);

    let storedSecret = '';
    if (typeof microsoft.clientSecret === 'string' && microsoft.clientSecret) {
        try {
            const decrypted = decryptPII(microsoft.clientSecret);
            if (typeof decrypted === 'string' && decrypted !== '[ENCRYPTED]') storedSecret = decrypted;
        } catch {
            // Malformed ciphertext: fall back to env instead of crashing the flow.
        }
    }

    const explicitTenant = typeof microsoft.tenantId === 'string' ? microsoft.tenantId.trim() : '';
    const envTenant = (process.env.MICROSOFT_TENANT_ID || '').trim();
    const capturedTenant = typeof storedMs?.connectedTenantId === 'string' ? storedMs.connectedTenantId.trim() : '';

    const rawTenant = explicitTenant || envTenant || 'common';
    const effectiveTenant = !isGenericMicrosoftTenant(rawTenant)
        ? rawTenant
        : !isGenericMicrosoftTenant(capturedTenant)
        ? capturedTenant
        : rawTenant;

    const customClientId = typeof microsoft.clientId === 'string' ? microsoft.clientId.trim() : '';
    const envClientId = (process.env.MICROSOFT_CLIENT_ID || '').trim();

    return {
        clientId: customClientId || envClientId || '',
        clientSecret: storedSecret || process.env.MICROSOFT_CLIENT_SECRET || '',
        tenantId: effectiveTenant,
        appSource: (customClientId ? 'custom' : envClientId ? 'platform' : 'none') as 'custom' | 'platform' | 'none',
    };
};

const safeDecryptToken = (encrypted: unknown): string => {
    if (typeof encrypted !== 'string' || !encrypted) return '';
    try {
        const decrypted = decryptPII(encrypted);
        return typeof decrypted === 'string' && decrypted !== '[ENCRYPTED]' && decrypted !== '[DECRYPTION_FAILED]'
            ? decrypted
            : '';
    } catch {
        return '';
    }
};

/**
 * JSON-merge the refreshed tokens into `integrationsConfig.microsoft`,
 * preserving every other key (slack, appOnlyEnabled, etc.).
 */
const persistMicrosoftTokens = async (
    companyId: string,
    tokens: {
        accessToken: string;
        refreshToken: string;
        expiresAt: string;
        scopes?: string[];
        connectedAt?: string;
    }
): Promise<void> => {
    const encryptedAccessToken = encryptPII(tokens.accessToken);
    const encryptedRefreshToken = encryptPII(tokens.refreshToken);
    if (!encryptedAccessToken || !encryptedRefreshToken) {
        throw new Error('Failed to encrypt Microsoft 365 tokens');
    }

    const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { integrationsConfig: true },
    });
    const existing = asObject(company?.integrationsConfig) || {};
    const existingMicrosoft = asObject(existing.microsoft) || {};

    const nextMicrosoft: Record<string, any> = {
        ...existingMicrosoft,
        accessToken: encryptedAccessToken,
        refreshToken: encryptedRefreshToken,
        expiresAt: tokens.expiresAt,
    };
    if (tokens.scopes) nextMicrosoft.scopes = tokens.scopes;
    if (tokens.connectedAt) nextMicrosoft.connectedAt = tokens.connectedAt;

    await prisma.company.update({
        where: { id: companyId },
        data: { integrationsConfig: { ...existing, microsoft: nextMicrosoft } },
    });
};

const refreshMicrosoftGraphToken = async (companyId: string): Promise<string> => {
    const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { integrationsConfig: true, ssoConfig: true },
    });

    const microsoft = getStoredMicrosoftConfig(company?.integrationsConfig);
    if (!microsoft || !microsoft.accessToken || !microsoft.refreshToken) {
        throw httpErr(MICROSOFT_NOT_CONNECTED_MESSAGE, 400);
    }

    const accessToken = safeDecryptToken(microsoft.accessToken);
    const refreshToken = safeDecryptToken(microsoft.refreshToken);
    if (!accessToken || !refreshToken) {
        throw httpErr(MICROSOFT_NOT_CONNECTED_MESSAGE, 400);
    }

    const expiresAt = microsoft.expiresAt ? Date.parse(microsoft.expiresAt) : NaN;
    if (Number.isFinite(expiresAt) && expiresAt - MICROSOFT_TOKEN_EXPIRY_MARGIN_MS > Date.now()) {
        return accessToken;
    }

    const { clientId, clientSecret, tenantId } = resolveMicrosoftOAuthApp(
        company?.ssoConfig,
        company?.integrationsConfig
    );
    if (!clientId || !clientSecret) {
        throw httpErr('Microsoft 365 OAuth client is not configured for this company', 400);
    }

    const params = new URLSearchParams();
    params.append('client_id', clientId);
    params.append('client_secret', clientSecret);
    params.append('refresh_token', refreshToken);
    params.append('grant_type', 'refresh_token');
    if (Array.isArray(microsoft.scopes) && microsoft.scopes.length > 0) {
        params.append('scope', microsoft.scopes.join(' '));
    }

    let response: any;
    try {
        response = await axios.post(
            `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
            params,
            {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: TOKEN_REFRESH_TIMEOUT_MS,
            }
        );
    } catch (error: any) {
        const gatewayError = error?.response?.data?.error;
        console.error('[GraphToken] Microsoft 365 token refresh failed:', gatewayError || error?.message || 'unknown error');
        throw httpErr(`Microsoft 365 token refresh failed: ${gatewayError || error?.message || 'unknown error'}`, 502);
    }

    const newAccessToken = response?.data?.access_token;
    if (typeof newAccessToken !== 'string' || !newAccessToken) {
        throw httpErr('Microsoft 365 token refresh returned no access token', 502);
    }

    const rotatedRefreshToken =
        typeof response?.data?.refresh_token === 'string' && response.data.refresh_token
            ? response.data.refresh_token
            : refreshToken;

    const expiresIn = Number(response?.data?.expires_in);
    const nextExpiresAt =
        Number.isFinite(expiresIn) && expiresIn > 0
            ? new Date(Date.now() + expiresIn * 1000).toISOString()
            : new Date(Date.now() + DEFAULT_TOKEN_LIFETIME_MS).toISOString();

    const responseScope = typeof response?.data?.scope === 'string' ? response.data.scope.trim() : '';
    const nextScopes = responseScope
        ? responseScope.split(/\s+/).filter(Boolean)
        : Array.isArray(microsoft.scopes)
          ? microsoft.scopes
          : undefined;

    await persistMicrosoftTokens(companyId, {
        accessToken: newAccessToken,
        refreshToken: rotatedRefreshToken,
        expiresAt: nextExpiresAt,
        scopes: nextScopes,
        connectedAt: microsoft.connectedAt,
    });

    return newAccessToken;
};

/**
 * Returns a valid Microsoft Graph access token for the company, refreshing
 * (and persisting) it when expired. Concurrent calls for one company share
 * a single refresh request.
 */
export const getMicrosoftGraphToken = (companyId: string): Promise<string> => {
    if (typeof companyId !== 'string' || !companyId.trim()) {
        return Promise.reject(httpErr(MICROSOFT_NOT_CONNECTED_MESSAGE, 400));
    }

    const inFlight = tokenInFlight.get(companyId);
    if (inFlight) return inFlight;

    const request = refreshMicrosoftGraphToken(companyId).finally(() => {
        tokenInFlight.delete(companyId);
    });
    tokenInFlight.set(companyId, request);
    return request;
};

const refreshUserMicrosoftGraphToken = async (userId: string, companyId: string): Promise<string> => {
    const conn = await prisma.userMicrosoftConnection.findUnique({ where: { userId } });
    if (!conn || conn.companyId !== companyId) {
        throw httpErr(MICROSOFT_USER_NOT_CONNECTED_MESSAGE, 400);
    }

    const accessToken = safeDecryptToken(conn.accessToken);
    const refreshToken = safeDecryptToken(conn.refreshToken);
    if (!accessToken || !refreshToken) {
        throw httpErr(MICROSOFT_USER_NOT_CONNECTED_MESSAGE, 400);
    }

    const expiresAtMs = conn.expiresAt ? new Date(conn.expiresAt).getTime() : NaN;
    if (Number.isFinite(expiresAtMs) && expiresAtMs - MICROSOFT_TOKEN_EXPIRY_MARGIN_MS > Date.now()) {
        return accessToken;
    }

    const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { ssoConfig: true, integrationsConfig: true },
    });
    const { clientId, clientSecret, tenantId } = resolveMicrosoftOAuthApp(
        company?.ssoConfig,
        company?.integrationsConfig
    );
    if (!clientId) {
        throw httpErr('Microsoft 365 OAuth client is not configured for this company', 400);
    }

    const params = new URLSearchParams();
    params.append('client_id', clientId);
    if (clientSecret) params.append('client_secret', clientSecret);
    params.append('refresh_token', refreshToken);
    params.append('grant_type', 'refresh_token');

    let response: any;
    try {
        response = await axios.post(
            `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
            params,
            {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: TOKEN_REFRESH_TIMEOUT_MS,
            }
        );
    } catch (error: any) {
        const gatewayError = error?.response?.data?.error;
        console.error('[GraphToken] User Microsoft token refresh failed:', gatewayError || error?.message || 'unknown error');
        throw httpErr(`User Microsoft 365 token refresh failed: ${gatewayError || error?.message || 'unknown error'}`, 502);
    }

    const newAccessToken = response?.data?.access_token;
    if (typeof newAccessToken !== 'string' || !newAccessToken) {
        throw httpErr('User Microsoft 365 token refresh returned no access token', 502);
    }

    const rotatedRefreshToken =
        typeof response?.data?.refresh_token === 'string' && response.data.refresh_token
            ? response.data.refresh_token
            : refreshToken;

    const expiresIn = Number(response?.data?.expires_in);
    const nextExpiresAt =
        Number.isFinite(expiresIn) && expiresIn > 0
            ? new Date(Date.now() + expiresIn * 1000)
            : new Date(Date.now() + DEFAULT_TOKEN_LIFETIME_MS);

    const responseScope = typeof response?.data?.scope === 'string' ? response.data.scope.trim() : '';
    const nextScopes = responseScope
        ? normalizeShortGraphScopes(responseScope.split(/\s+/).filter(Boolean))
        : conn.scopes;

    const encryptedAccess = encryptPII(newAccessToken);
    const encryptedRefresh = encryptPII(rotatedRefreshToken);
    if (!encryptedAccess || !encryptedRefresh) {
        throw new Error('Failed to encrypt refreshed user Microsoft tokens');
    }

    await prisma.userMicrosoftConnection.update({
        where: { userId },
        data: {
            accessToken: encryptedAccess,
            refreshToken: encryptedRefresh,
            expiresAt: nextExpiresAt,
            scopes: nextScopes,
        },
    });

    return newAccessToken;
};

/** Returns a valid delegated Graph token for a specific employee (UserMicrosoftConnection). */
export const getUserMicrosoftGraphToken = (userId: string, companyId: string): Promise<string> => {
    if (!userId?.trim() || !companyId?.trim()) {
        return Promise.reject(httpErr(MICROSOFT_USER_NOT_CONNECTED_MESSAGE, 400));
    }

    const key = `${companyId}:${userId}`;
    const inFlight = userTokenInFlight.get(key);
    if (inFlight) return inFlight;

    const request = refreshUserMicrosoftGraphToken(userId, companyId).finally(() => {
        userTokenInFlight.delete(key);
    });
    userTokenInFlight.set(key, request);
    return request;
};

const fetchAppOnlyGraphToken = async (companyId: string, ignoreToggle = false): Promise<string> => {
    const cached = appOnlyCache.get(companyId);
    if (cached && cached.expiresAt - MICROSOFT_TOKEN_EXPIRY_MARGIN_MS > Date.now()) {
        return cached.token;
    }

    const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { ssoConfig: true, integrationsConfig: true },
    });

    const microsoft = getStoredMicrosoftConfig(company?.integrationsConfig);
    if (!ignoreToggle && !microsoft?.appOnlyEnabled) {
        throw httpErr('Microsoft 365 App-Only auto-detect is not enabled for this company', 400);
    }

    const { clientId, clientSecret, tenantId } = resolveMicrosoftOAuthApp(
        company?.ssoConfig,
        company?.integrationsConfig
    );
    if (!clientId || !clientSecret) {
        throw httpErr('Microsoft 365 Client ID and Client Secret are required for App-Only access', 400);
    }

    if (isGenericMicrosoftTenant(tenantId)) {
        throw httpErr(
            'Specific Azure Tenant ID is required for App-Only access. Click "Connect Microsoft 365" above once to capture your Tenant ID automatically, or configure Directory (Tenant) ID in Company SSO.',
            400
        );
    }

    const params = new URLSearchParams();
    params.append('client_id', clientId);
    params.append('client_secret', clientSecret);
    params.append('scope', 'https://graph.microsoft.com/.default');
    params.append('grant_type', 'client_credentials');

    let response: any;
    try {
        response = await axios.post(
            `https://login.microsoftonline.com/${encodeURIComponent(tenantId.trim())}/oauth2/v2.0/token`,
            params,
            {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: TOKEN_REFRESH_TIMEOUT_MS,
            }
        );
    } catch (error: any) {
        const gatewayError = error?.response?.data?.error;
        console.error('[GraphToken] App-Only token failed:', gatewayError || error?.message || 'unknown error');
        throw httpErr(`Microsoft 365 App-Only authentication failed: ${gatewayError || error?.message || 'unknown error'}`, 502);
    }

    const token = response?.data?.access_token;
    if (typeof token !== 'string' || !token) {
        throw httpErr('Microsoft 365 App-Only token response returned no access token', 502);
    }

    const expiresIn = Number(response?.data?.expires_in);
    const expiresAt =
        Number.isFinite(expiresIn) && expiresIn > 0
            ? Date.now() + expiresIn * 1000
            : Date.now() + DEFAULT_TOKEN_LIFETIME_MS;

    appOnlyCache.set(companyId, { token, expiresAt });
    return token;
};

/** Acquires an Entra ID App-Only token via client_credentials (for /users/{email}/...). */
export const getAppOnlyMicrosoftGraphToken = (
    companyId: string,
    options?: { ignoreToggle?: boolean }
): Promise<string> => {
    if (!companyId?.trim()) {
        return Promise.reject(httpErr(MICROSOFT_NOT_CONNECTED_MESSAGE, 400));
    }
    const ignoreToggle = Boolean(options?.ignoreToggle);
    if (ignoreToggle) {
        appOnlyCache.delete(companyId);
        return fetchAppOnlyGraphToken(companyId, true);
    }

    const inFlight = appOnlyInFlight.get(companyId);
    if (inFlight) return inFlight;

    const request = fetchAppOnlyGraphToken(companyId, false).finally(() => {
        appOnlyInFlight.delete(companyId);
    });
    appOnlyInFlight.set(companyId, request);
    return request;
};

/** Clear cached app-only token when tenant config changes. */
export const invalidateAppOnlyTokenCache = (companyId: string): void => {
    appOnlyCache.delete(companyId);
};

/**
 * Hybrid employee Graph access resolver:
 * 1) Per-user delegated token (`/me`) — full Inbox, Chats, Calendar, OneDrive, SharePoint ACLs.
 * 2) Org App-Only (`client_credentials`, `/users/{reqUser.email}`) when enabled — auto-detects by ERP email.
 * 3) Null when neither is configured.
 */
export const resolveUserGraphContext = async (user: {
    id: string;
    companyId: string;
    email: string;
}): Promise<ResolvedUserGraphContext | null> => {
    if (!user?.id || !user?.companyId) return null;

    const conn = await prisma.userMicrosoftConnection.findUnique({ where: { userId: user.id } });
    if (conn && conn.companyId === user.companyId) {
        const token = await getUserMicrosoftGraphToken(user.id, user.companyId);
        return {
            mode: 'delegated',
            accessToken: token,
            userPrefix: '/me',
            microsoftEmail: conn.microsoftEmail,
        };
    }

    const normalizedEmail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!normalizedEmail) return null;

    const company = await prisma.company.findUnique({
        where: { id: user.companyId },
        select: { integrationsConfig: true },
    });
    const microsoft = getStoredMicrosoftConfig(company?.integrationsConfig);
    if (!microsoft?.appOnlyEnabled) return null;

    const appToken = await getAppOnlyMicrosoftGraphToken(user.companyId);
    return {
        mode: 'app_only',
        accessToken: appToken,
        userPrefix: `/users/${encodeURIComponent(normalizedEmail)}`,
        microsoftEmail: normalizedEmail,
    };
};

/** Selects either shared company token or user's delegated token based on ProjectSharePointConfig.accessMode. */
export const getSharePointGraphToken = async (
    companyId: string,
    userId: string,
    accessMode: string
): Promise<string> => {
    if (accessMode === 'user_delegated') {
        return getUserMicrosoftGraphToken(userId, companyId);
    }
    return getMicrosoftGraphToken(companyId);
};

export const PORTAL_MICROSOFT_NOT_CONNECTED_MESSAGE =
    'Connect your Microsoft 365 account in Portal Profile to view shared files and Teams';

const portalTokenInFlight = new Map<string, Promise<string>>();

export interface PortalMicrosoftOwner {
    companyId: string;
    actorType: 'client' | 'client_member';
    clientId: string;
    memberId?: string;
}

const findPortalMicrosoftConnection = async (owner: PortalMicrosoftOwner) => {
    if (owner.actorType === 'client_member' && owner.memberId) {
        return prisma.portalMicrosoftConnection.findUnique({
            where: { clientTeamMemberId: owner.memberId },
        });
    }
    return prisma.portalMicrosoftConnection.findUnique({
        where: { clientId: owner.clientId },
    });
};

const refreshPortalMicrosoftGraphToken = async (owner: PortalMicrosoftOwner): Promise<string> => {
    const conn = await findPortalMicrosoftConnection(owner);
    if (!conn || conn.companyId !== owner.companyId) {
        throw httpErr(PORTAL_MICROSOFT_NOT_CONNECTED_MESSAGE, 400);
    }

    const accessToken = safeDecryptToken(conn.accessToken);
    const refreshToken = safeDecryptToken(conn.refreshToken);
    if (!accessToken || !refreshToken) {
        throw httpErr(PORTAL_MICROSOFT_NOT_CONNECTED_MESSAGE, 400);
    }

    const expMs = conn.expiresAt ? conn.expiresAt.getTime() : NaN;
    if (Number.isFinite(expMs) && expMs - MICROSOFT_TOKEN_EXPIRY_MARGIN_MS > Date.now()) {
        return accessToken;
    }

    const company = await prisma.company.findUnique({
        where: { id: owner.companyId },
        select: { ssoConfig: true, integrationsConfig: true },
    });
    const { clientId, clientSecret, tenantId } = resolveMicrosoftOAuthApp(
        company?.ssoConfig,
        company?.integrationsConfig
    );
    if (!clientId) {
        throw httpErr('Microsoft 365 OAuth client is not configured for this company', 400);
    }

    const params = new URLSearchParams();
    params.append('client_id', clientId);
    if (clientSecret) params.append('client_secret', clientSecret);
    params.append('refresh_token', refreshToken);
    params.append('grant_type', 'refresh_token');

    let response: any;
    try {
        response = await axios.post(
            `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
            params,
            {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: TOKEN_REFRESH_TIMEOUT_MS,
            }
        );
    } catch (error: any) {
        const gatewayError = error?.response?.data?.error;
        console.error('[GraphToken] Portal Microsoft token refresh failed:', gatewayError || error?.message || 'unknown error');
        throw httpErr(`Portal Microsoft 365 token refresh failed: ${gatewayError || error?.message || 'unknown error'}`, 502);
    }

    const newAccessToken = response?.data?.access_token;
    if (typeof newAccessToken !== 'string' || !newAccessToken) {
        throw httpErr('Portal Microsoft 365 token refresh returned no access token', 502);
    }

    const rotatedRefreshToken =
        typeof response?.data?.refresh_token === 'string' && response.data.refresh_token
            ? response.data.refresh_token
            : refreshToken;

    const expiresIn = Number(response?.data?.expires_in);
    const nextExpiresAt =
        Number.isFinite(expiresIn) && expiresIn > 0
            ? new Date(Date.now() + expiresIn * 1000)
            : new Date(Date.now() + DEFAULT_TOKEN_LIFETIME_MS);

    const responseScope = typeof response?.data?.scope === 'string' ? response.data.scope.trim() : '';
    const nextScopes = responseScope
        ? normalizeShortGraphScopes(responseScope.split(/\s+/).filter(Boolean))
        : conn.scopes;

    const encryptedAccess = encryptPII(newAccessToken);
    const encryptedRefresh = encryptPII(rotatedRefreshToken);
    if (!encryptedAccess || !encryptedRefresh) {
        throw new Error('Failed to encrypt refreshed portal Microsoft tokens');
    }

    await prisma.portalMicrosoftConnection.update({
        where: { id: conn.id },
        data: {
            accessToken: encryptedAccess,
            refreshToken: encryptedRefresh,
            expiresAt: nextExpiresAt,
            scopes: nextScopes,
        },
    });

    return newAccessToken;
};

/** Delegated Graph token exclusively from PortalMicrosoftConnection (zero company/app-only fallback). */
export const getPortalMicrosoftGraphToken = (owner: PortalMicrosoftOwner): Promise<string> => {
    if (!owner?.companyId || !owner?.clientId) {
        return Promise.reject(httpErr(PORTAL_MICROSOFT_NOT_CONNECTED_MESSAGE, 400));
    }
    const subjectKey =
        owner.actorType === 'client_member' && owner.memberId
            ? `member:${owner.memberId}`
            : `client:${owner.clientId}`;
    const key = `${owner.companyId}:${subjectKey}`;
    const inFlight = portalTokenInFlight.get(key);
    if (inFlight) return inFlight;

    const request = refreshPortalMicrosoftGraphToken(owner).finally(() => {
        portalTokenInFlight.delete(key);
    });
    portalTokenInFlight.set(key, request);
    return request;
};
