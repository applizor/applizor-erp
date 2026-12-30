import crypto from 'crypto';

/**
 * Signed OAuth state for SSO / integration callbacks.
 *
 * Format: `payload.nonce.exp.sig`
 * - payload: base64url(JSON `{ companyId?, provider, returnTo? }`)
 * - nonce:   base64url(random 16 bytes) — replay guard key
 * - exp:     expiry epoch ms (default 10 min)
 * - sig:     base64url(HMAC-SHA256(`${payload}.${nonce}.${exp}`, secret))
 *
 * verifyOAuthState signature + expiry check ke baad nonce ko in-memory
 * Set/Map me record karta hai, isliye ek hi state dobara use nahi ho sakti.
 */

export interface OAuthStatePayload {
    companyId?: string;
    userId?: string;
    actorType?: 'client' | 'client_member';
    clientId?: string;
    memberId?: string | null;
    provider: string;
    returnTo?: string;
}

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

// In-memory nonce replay guard: nonce -> expiry epoch ms.
const usedNonces = new Map<string, number>();

export const getOAuthStateSecret = (): string => {
    const secret = process.env.OAUTH_STATE_SECRET || process.env.JWT_SECRET;
    if (!secret) throw new Error('OAUTH_STATE_SECRET or JWT_SECRET is required');
    return secret;
};

const base64url = (value: Buffer | string): string =>
    Buffer.from(value)
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=/g, '');

const fromBase64url = (value: string): Buffer =>
    Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

const sign = (data: string, secret: string): string =>
    base64url(crypto.createHmac('sha256', secret).update(data).digest());

const purgeExpiredNonces = (now: number) => {
    for (const [nonce, exp] of usedNonces) {
        if (exp <= now) usedNonces.delete(nonce);
    }
};

export function signOAuthState(
    payload: OAuthStatePayload,
    secret: string = getOAuthStateSecret(),
    ttlMs: number = OAUTH_STATE_TTL_MS
): string {
    const now = Date.now();
    purgeExpiredNonces(now);

    const nonce = base64url(crypto.randomBytes(16));
    const exp = now + ttlMs;
    const body = base64url(
        JSON.stringify({
            companyId: payload.companyId,
            userId: payload.userId,
            provider: payload.provider,
            returnTo: payload.returnTo,
        })
    );

    return `${body}.${nonce}.${exp}.${sign(`${body}.${nonce}.${exp}`, secret)}`;
}

/** Returns the original payload, or null for malformed/tampered/expired/replayed state. */
export function verifyOAuthState(
    state: string,
    secret: string = getOAuthStateSecret()
): OAuthStatePayload | null {
    if (!state || typeof state !== 'string') return null;

    const parts = state.split('.');
    if (parts.length !== 4) return null;
    const [payloadB64, nonce, expRaw, sig] = parts;

    const exp = Number(expRaw);
    if (!Number.isFinite(exp)) return null;

    const expected = sign(`${payloadB64}.${nonce}.${expRaw}`, secret);
    const given = Buffer.from(sig);
    const expectedBuf = Buffer.from(expected);
    if (given.length !== expectedBuf.length || !crypto.timingSafeEqual(given, expectedBuf)) {
        return null;
    }

    const now = Date.now();
    purgeExpiredNonces(now);
    if (exp <= now) return null; // expired
    if (usedNonces.has(nonce)) return null; // replay

    let parsed: any;
    try {
        parsed = JSON.parse(fromBase64url(payloadB64).toString('utf8'));
    } catch {
        return null;
    }
    if (!parsed || typeof parsed.provider !== 'string') return null;

    usedNonces.set(nonce, exp);

    const result: OAuthStatePayload = { provider: parsed.provider };
    if (typeof parsed.companyId === 'string') result.companyId = parsed.companyId;
    if (typeof parsed.userId === 'string') result.userId = parsed.userId;
    if (typeof parsed.returnTo === 'string') result.returnTo = parsed.returnTo;
    return result;
}
