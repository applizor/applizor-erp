import axios from 'axios';
import prisma from '../prisma/client';
import { decryptPII, encryptPII } from '../utils/crypto.util';

/**
 * Per-tenant Microsoft Graph access token provider.
 *
 * Tokens live in `Company.integrationsConfig.microsoft` (encrypted with encryptPII):
 * `{ accessToken: enc, refreshToken: enc, expiresAt: ISO, scopes: string[], connectedAt?: ISO }`.
 * Refresh uses the tenant OAuth app from `Company.ssoConfig.microsoft`
 * (clientId/clientSecret/tenantId) with environment variables as fallback.
 *
 * Single-flight per company: concurrent callers share one refresh request.
 * Microsoft rotates refresh tokens, so a rotated token is persisted back.
 */
export const MICROSOFT_NOT_CONNECTED_MESSAGE = 'Microsoft 365 is not connected for this company';
export const MICROSOFT_TOKEN_EXPIRY_MARGIN_MS = 60 * 1000;

const TOKEN_REFRESH_TIMEOUT_MS = 30000;
const DEFAULT_TOKEN_LIFETIME_MS = 55 * 60 * 1000;

const tokenInFlight = new Map<string, Promise<string>>();

interface MicrosoftGraphStoredConfig {
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: string;
    scopes?: string[];
    connectedAt?: string;
}

const asObject = (value: unknown): Record<string, any> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : null;

const getStoredMicrosoftConfig = (integrationsConfig: unknown): MicrosoftGraphStoredConfig | null => {
    const config = asObject(integrationsConfig);
    const microsoft = config ? asObject(config.microsoft) : null;
    return microsoft ? (microsoft as MicrosoftGraphStoredConfig) : null;
};

/** Tenant OAuth app: Company.ssoConfig.microsoft pehle (secret decrypt), phir env. */
const resolveMicrosoftOAuthApp = (ssoConfig: unknown) => {
    const sso = asObject(ssoConfig) || {};
    const microsoft = asObject(sso.microsoft) || {};

    let storedSecret = '';
    if (typeof microsoft.clientSecret === 'string' && microsoft.clientSecret) {
        try {
            const decrypted = decryptPII(microsoft.clientSecret);
            if (typeof decrypted === 'string' && decrypted !== '[ENCRYPTED]') storedSecret = decrypted;
        } catch {
            // Malformed ciphertext: fall back to env instead of crashing the send.
        }
    }

    return {
        clientId: microsoft.clientId || process.env.MICROSOFT_CLIENT_ID || '',
        clientSecret: storedSecret || process.env.MICROSOFT_CLIENT_SECRET || '',
        tenantId: microsoft.tenantId || process.env.MICROSOFT_TENANT_ID || 'common',
    };
};

/**
 * JSON-merge the refreshed tokens into `integrationsConfig.microsoft`,
 * preserving every other key (slack etc.). Re-reads before writing so a
 * concurrent change to another provider is not clobbered.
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
        throw new Error(MICROSOFT_NOT_CONNECTED_MESSAGE);
    }

    const accessToken = decryptPII(microsoft.accessToken);
    const refreshToken = decryptPII(microsoft.refreshToken);
    if (typeof accessToken !== 'string' || !accessToken || typeof refreshToken !== 'string' || !refreshToken) {
        throw new Error(MICROSOFT_NOT_CONNECTED_MESSAGE);
    }

    // Still valid outside the 60s expiry margin: no refresh needed.
    const expiresAt = microsoft.expiresAt ? Date.parse(microsoft.expiresAt) : NaN;
    if (Number.isFinite(expiresAt) && expiresAt - MICROSOFT_TOKEN_EXPIRY_MARGIN_MS > Date.now()) {
        return accessToken;
    }

    const { clientId, clientSecret, tenantId } = resolveMicrosoftOAuthApp(company?.ssoConfig);
    if (!clientId || !clientSecret) {
        throw new Error('Microsoft 365 OAuth client is not configured for this company');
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
        // Only the gateway error code, never the payload or tokens.
        const gatewayError = error?.response?.data?.error;
        console.error('[GraphToken] Microsoft 365 token refresh failed:', gatewayError || error?.message || 'unknown error');
        throw new Error(`Microsoft 365 token refresh failed: ${gatewayError || error?.message || 'unknown error'}`);
    }

    const newAccessToken = response?.data?.access_token;
    if (typeof newAccessToken !== 'string' || !newAccessToken) {
        throw new Error('Microsoft 365 token refresh returned no access token');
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
        return Promise.reject(new Error(MICROSOFT_NOT_CONNECTED_MESSAGE));
    }

    const inFlight = tokenInFlight.get(companyId);
    if (inFlight) return inFlight;

    const request = refreshMicrosoftGraphToken(companyId).finally(() => {
        tokenInFlight.delete(companyId);
    });
    tokenInFlight.set(companyId, request);
    return request;
};
