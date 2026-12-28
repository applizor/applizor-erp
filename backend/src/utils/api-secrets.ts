/**
 * Single-source secret encryption, decryption, masking, and merge helpers
 * shared across api-workspace, api-execution, and api-collection-io controllers.
 *
 * Fixes:
 * - Targeted sensitive-header detection (does NOT falsely mask `Idempotency-Key`,
 *   `X-Sort-Key`, etc.).
 * - `enc:` check validates actual `enc:<iv>:<tag>:<cipher>` envelope instead of
 *   skipping any user plaintext starting with `enc:`.
 * - Merge helpers preserve existing DB ciphertext when incoming value equals
 *   `AUTH_SECRET_MASK` (`************`) — fixes permanent secret corruption on save!
 * - Prototype-pollution-safe object creation (`__proto__`, `constructor`, `prototype`).
 */

import { decryptPII, encryptPII } from './crypto.util';

export const AUTH_SECRET_MASK = '************';

const SENSITIVE_HEADER_NAMES = new Set([
    'authorization',
    'proxy-authorization',
    'cookie',
    'set-cookie',
    'x-api-key',
    'api-key',
    'apikey',
    'x-auth-token',
    'auth-token',
    'x-access-token',
    'access-token',
    'x-refresh-token',
    'x-csrf-token',
    'x-xsrf-token',
    'x-secret',
    'client-secret',
    'x-client-secret',
    'x-webhook-secret',
    'x-signature',
]);

const SENSITIVE_HEADER_PATTERN = /(?:^|[-_])(authorization|cookie|token|secret|password|passwd|apikey|api[-_]?key|private[-_]?key|signature)(?:$|[-_])/i;

const ENCRYPTED_ENVELOPE_PATTERN = /^enc:[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/i;

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const AUTH_SECRET_FIELDS: Record<string, readonly string[]> = {
    bearer: ['token'],
    basic: ['password'],
    apikey: ['value'],
    'api-key': ['value'],
    oauth2: ['accessToken', 'refreshToken', 'clientSecret', 'token'],
    digest: ['password'],
    awsv4: ['secretKey', 'sessionToken'],
};

export class SecretDecryptionError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'SecretDecryptionError';
    }
}

export function isUnsafeKey(key: string): boolean {
    return UNSAFE_KEYS.has(key);
}

export function isSensitiveHeader(name: string): boolean {
    if (!name || typeof name !== 'string') return false;
    const normalized = name.trim().toLowerCase();
    if (SENSITIVE_HEADER_NAMES.has(normalized)) return true;
    return SENSITIVE_HEADER_PATTERN.test(normalized);
}

export function isMaskedSecret(value: unknown): boolean {
    return typeof value === 'string' && value === AUTH_SECRET_MASK;
}

export function isEncryptedEnvelope(value: unknown): value is string {
    return typeof value === 'string' && ENCRYPTED_ENVELOPE_PATTERN.test(value);
}

export function encryptSecretValue(value: string): string {
    if (!value || isEncryptedEnvelope(value)) return value;
    return encryptPII(value) ?? value;
}

export function decryptSecretValue(value: string, label = 'secret'): string {
    if (!value) return value;
    if (!value.startsWith('enc:')) return value;
    try {
        const decrypted = decryptPII(value);
        if (!decrypted || decrypted === '[ENCRYPTED]') {
            throw new SecretDecryptionError(`Stored ${label} could not be decrypted (missing ENCRYPTION_KEY)`);
        }
        return decrypted;
    } catch (error) {
        if (error instanceof SecretDecryptionError) throw error;
        throw new SecretDecryptionError(`Stored ${label} could not be decrypted`);
    }
}

export function getAuthSecretFields(auth: Record<string, any>): readonly string[] {
    const type = typeof auth?.type === 'string' ? auth.type.toLowerCase() : '';
    return AUTH_SECRET_FIELDS[type] ?? [];
}

/**
 * Encrypts sensitive headers on create / import.
 * Supports both object-map (`{ Authorization: 'Bearer x' }`) and array-pair
 * (`[{ key, value, enabled, description }]`) formats!
 */
export function encryptRequestHeaders(headers: any): any {
    if (!headers) return headers;
    if (Array.isArray(headers)) {
        return headers.map((entry) => {
            if (!entry || typeof entry !== 'object') return entry;
            const key = typeof entry.key === 'string' ? entry.key : '';
            const val = typeof entry.value === 'string' ? entry.value : '';
            if (isSensitiveHeader(key) && val && !isMaskedSecret(val)) {
                return { ...entry, value: encryptSecretValue(val) };
            }
            return { ...entry };
        });
    }
    if (typeof headers === 'object') {
        const out: Record<string, any> = Object.create(null);
        for (const [key, val] of Object.entries(headers)) {
            if (isUnsafeKey(key)) continue;
            if (isSensitiveHeader(key) && typeof val === 'string' && val && !isMaskedSecret(val)) {
                out[key] = encryptSecretValue(val);
            } else {
                out[key] = val;
            }
        }
        return { ...out };
    }
    return headers;
}

/**
 * Merges incoming headers with existing DB headers on update:
 * - If incoming value is `AUTH_SECRET_MASK`, preserves the existing encrypted value.
 * - Otherwise encrypts sensitive non-empty values.
 * Supports object-map and array-pair shapes!
 */
export function mergeRequestHeaders(existingHeaders: any, incomingHeaders: any): any {
    if (incomingHeaders === undefined) return existingHeaders;
    if (incomingHeaders === null) return null;

    const existingLookup = new Map<string, string>();
    if (Array.isArray(existingHeaders)) {
        for (const entry of existingHeaders) {
            if (entry && typeof entry === 'object' && typeof entry.key === 'string' && typeof entry.value === 'string') {
                existingLookup.set(entry.key.trim().toLowerCase(), entry.value);
            }
        }
    } else if (existingHeaders && typeof existingHeaders === 'object') {
        for (const [k, v] of Object.entries(existingHeaders)) {
            if (!isUnsafeKey(k) && typeof v === 'string') {
                existingLookup.set(k.trim().toLowerCase(), v);
            }
        }
    }

    if (Array.isArray(incomingHeaders)) {
        return incomingHeaders.map((entry) => {
            if (!entry || typeof entry !== 'object') return entry;
            const key = typeof entry.key === 'string' ? entry.key : '';
            const norm = key.trim().toLowerCase();
            const val = typeof entry.value === 'string' ? entry.value : '';
            if (isSensitiveHeader(key)) {
                if (isMaskedSecret(val)) {
                    return { ...entry, value: existingLookup.get(norm) ?? '' };
                }
                if (val) return { ...entry, value: encryptSecretValue(val) };
            }
            return { ...entry };
        });
    }

    if (typeof incomingHeaders === 'object') {
        const out: Record<string, any> = Object.create(null);
        for (const [key, val] of Object.entries(incomingHeaders)) {
            if (isUnsafeKey(key)) continue;
            const norm = key.trim().toLowerCase();
            if (isSensitiveHeader(key) && typeof val === 'string') {
                if (isMaskedSecret(val)) {
                    const prev = existingLookup.get(norm);
                    if (prev !== undefined) out[key] = prev;
                    continue;
                }
                out[key] = val ? encryptSecretValue(val) : '';
            } else {
                out[key] = val;
            }
        }
        return { ...out };
    }

    return incomingHeaders;
}

export function maskHeaders(headers: any): any {
    if (!headers) return headers;
    if (Array.isArray(headers)) {
        return headers.map((entry) => {
            if (!entry || typeof entry !== 'object') return entry;
            const key = typeof entry.key === 'string' ? entry.key : '';
            const val = typeof entry.value === 'string' ? entry.value : '';
            if (isSensitiveHeader(key) && val) {
                return { ...entry, value: AUTH_SECRET_MASK };
            }
            return { ...entry };
        });
    }
    if (typeof headers === 'object') {
        const out: Record<string, any> = Object.create(null);
        for (const [key, val] of Object.entries(headers)) {
            if (isUnsafeKey(key)) continue;
            out[key] = isSensitiveHeader(key) && typeof val === 'string' && val ? AUTH_SECRET_MASK : val;
        }
        return { ...out };
    }
    return headers;
}

export function encryptAuthSecrets(auth: any): any {
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return auth;
    const out: Record<string, any> = Object.create(null);
    for (const [k, v] of Object.entries(auth)) {
        if (!isUnsafeKey(k)) out[k] = v;
    }
    const secretFields = getAuthSecretFields(out);
    for (const field of secretFields) {
        const val = out[field];
        if (typeof val === 'string' && val && !isMaskedSecret(val)) {
            out[field] = encryptSecretValue(val);
        }
    }
    return { ...out };
}

export function mergeAuthSecrets(existingAuth: any, incomingAuth: any): any {
    if (incomingAuth === undefined) return existingAuth;
    if (incomingAuth === null) return null;
    if (typeof incomingAuth !== 'object' || Array.isArray(incomingAuth)) return incomingAuth;

    const existingObj =
        existingAuth && typeof existingAuth === 'object' && !Array.isArray(existingAuth)
            ? (existingAuth as Record<string, any>)
            : {};
    const out: Record<string, any> = Object.create(null);
    for (const [k, v] of Object.entries(incomingAuth)) {
        if (!isUnsafeKey(k)) out[k] = v;
    }

    const secretFields = getAuthSecretFields(out);
    const sameType =
        typeof existingObj.type === 'string' &&
        typeof out.type === 'string' &&
        existingObj.type.toLowerCase() === out.type.toLowerCase();

    for (const field of secretFields) {
        const val = out[field];
        if (isMaskedSecret(val)) {
            out[field] = sameType && typeof existingObj[field] === 'string' ? existingObj[field] : '';
        } else if (typeof val === 'string' && val) {
            out[field] = encryptSecretValue(val);
        }
    }
    return { ...out };
}

export function maskAuthSecrets(auth: any): any {
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return auth;
    const out: Record<string, any> = Object.create(null);
    for (const [k, v] of Object.entries(auth)) {
        if (!isUnsafeKey(k)) out[k] = v;
    }
    const secretFields = getAuthSecretFields(out);
    for (const field of secretFields) {
        if (typeof out[field] === 'string' && out[field]) {
            out[field] = AUTH_SECRET_MASK;
        }
    }
    return { ...out };
}

export function decryptAuthSecrets(auth: any): any {
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return auth;
    const out: Record<string, any> = Object.create(null);
    for (const [k, v] of Object.entries(auth)) {
        if (!isUnsafeKey(k)) out[k] = v;
    }
    const secretFields = getAuthSecretFields(out);
    for (const field of secretFields) {
        if (typeof out[field] === 'string' && out[field]) {
            out[field] = decryptSecretValue(out[field], `auth.${field}`);
        }
    }
    return { ...out };
}

export function decryptHeadersForExport(headers: any): any {
    if (!headers) return headers;
    if (Array.isArray(headers)) {
        return headers.map((entry) => {
            if (!entry || typeof entry !== 'object') return entry;
            const key = typeof entry.key === 'string' ? entry.key : '';
            const val = typeof entry.value === 'string' ? entry.value : '';
            if (isSensitiveHeader(key) && val) {
                return { ...entry, value: decryptSecretValue(val, `header.${key}`) };
            }
            return { ...entry };
        });
    }
    if (typeof headers === 'object') {
        const out: Record<string, any> = Object.create(null);
        for (const [key, val] of Object.entries(headers)) {
            if (isUnsafeKey(key)) continue;
            out[key] =
                isSensitiveHeader(key) && typeof val === 'string' && val
                    ? decryptSecretValue(val, `header.${key}`)
                    : val;
        }
        return { ...out };
    }
    return headers;
}
