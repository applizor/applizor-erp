/**
 * Normalizes BACKEND_URL so OAuth redirect URIs never contain double slashes
 * (e.g. `https://api.example.com/` -> `https://api.example.com`,
 * `https://api.example.com/api/` -> `https://api.example.com`).
 */
export const getBackendBaseUrl = (fallback: string = 'http://localhost:5000'): string => {
    const raw = (process.env.BACKEND_URL || fallback).trim();
    return raw.replace(/\/+$/, '').replace(/\/api$/i, '').replace(/\/+$/, '') || fallback;
};

/**
 * Checks whether an error came from missing ENCRYPTION_KEY in production.
 */
export const isMissingEncryptionKeyError = (error: unknown): boolean => {
    const msg = error instanceof Error ? error.message : String(error ?? '');
    return msg.includes('ENCRYPTION_KEY is required');
};

export const MISSING_ENCRYPTION_KEY_MESSAGE =
    'Server encryption is not configured (ENCRYPTION_KEY is missing in production environment). Please set ENCRYPTION_KEY on the backend server and restart.';
