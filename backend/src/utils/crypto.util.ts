import crypto from 'crypto';
import { config } from '../config/env';

const ALGORITHM = 'aes-256-gcm';

function getEncryptionKey(): Buffer | null {
    const rawKey = config.ENCRYPTION_KEY;
    if (!rawKey) return null;
    return crypto.createHash('sha256').update(rawKey).digest();
}

/**
 * Encrypts a PII string using AES-256-GCM.
 * Output format: "enc:ivHex:authTagHex:encryptedHex"
 * Fail-closed: in production a missing ENCRYPTION_KEY throws instead of silently
 * storing plaintext. Outside production the value is returned unchanged when no
 * key is configured (development convenience only).
 */
export function encryptPII(value: string | null | undefined): string | null | undefined {
    if (!value) return value;
    const key = getEncryptionKey();
    if (!key) {
        if (config.NODE_ENV === 'production') {
            throw new Error('ENCRYPTION_KEY is required to encrypt PII in production');
        }
        return value; // Development convenience only
    }

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    
    let encrypted = cipher.update(value, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    
    const authTag = cipher.getAuthTag().toString('hex');
    
    return `enc:${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * Decrypts a PII string that was encrypted with encryptPII.
 * - Non-encrypted values are returned as-is.
 * - If ENCRYPTION_KEY is missing, returns "[ENCRYPTED]" (never leaks raw ciphertext).
 * - A malformed or tampered "enc:" payload throws instead of silently returning
 *   the raw ciphertext or a placeholder.
 */
export function decryptPII(value: string | null | undefined): string | null | undefined {
    if (!value) return value;
    if (!value.startsWith('enc:')) return value; // Not encrypted

    const key = getEncryptionKey();
    if (!key) {
        console.warn('[Crypto] Encryption key not configured; cannot decrypt PII field.');
        return '[ENCRYPTED]';
    }

    const parts = value.split(':');
    if (parts.length !== 4) {
        throw new Error('Malformed encrypted PII payload');
    }
    const [_, ivHex, authTagHex, encryptedHex] = parts;

    try {
        const iv = Buffer.from(ivHex, 'hex');
        const authTag = Buffer.from(authTagHex, 'hex');
        const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
        decipher.setAuthTag(authTag);

        let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        
        return decrypted;
    } catch (err) {
        // Never log the payload or plaintext; fail loudly instead of masking the error.
        console.error('[Crypto] Decryption failed for PII field.');
        throw new Error('Failed to decrypt PII value');
    }
}
