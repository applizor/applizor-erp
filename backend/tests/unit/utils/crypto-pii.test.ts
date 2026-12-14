import { config } from '@/config/env';
import { encryptPII, decryptPII } from '@/utils/crypto.util';

// B1a-1: encryptPII fail-closed (production me key missing = throw, silent plaintext kabhi nahi)
// + malformed `enc:` payload decrypt par throw (silent raw/ciphertext return nahi).
describe('B1a-1 encryptPII fail-closed', () => {
    const original = { NODE_ENV: config.NODE_ENV, ENCRYPTION_KEY: config.ENCRYPTION_KEY };

    afterEach(() => {
        config.NODE_ENV = original.NODE_ENV;
        config.ENCRYPTION_KEY = original.ENCRYPTION_KEY;
    });

    it('production + ENCRYPTION_KEY missing: encrypt throws (no silent plaintext)', () => {
        config.NODE_ENV = 'production';
        config.ENCRYPTION_KEY = '';
        expect(() => encryptPII('123456789012')).toThrow(/ENCRYPTION_KEY/);
    });

    it('development + key missing: plaintext passthrough (dev convenience barqarar)', () => {
        config.NODE_ENV = 'development';
        config.ENCRYPTION_KEY = '';
        expect(encryptPII('123456789012')).toBe('123456789012');
    });

    it('key present: enc: payload round-trips', () => {
        config.NODE_ENV = 'production';
        config.ENCRYPTION_KEY = 'unit-test-key';
        const enc = encryptPII('ABCDE1234F');
        expect(String(enc).startsWith('enc:')).toBe(true);
        expect(decryptPII(enc)).toBe('ABCDE1234F');
    });

    it('malformed enc: payload decrypt throws (silent raw return nahi)', () => {
        config.ENCRYPTION_KEY = 'unit-test-key';
        expect(() => decryptPII('enc:only-two-parts')).toThrow();
    });

    it('invalid hex/authTag enc: payload decrypt throws', () => {
        config.ENCRYPTION_KEY = 'unit-test-key';
        expect(() => decryptPII('enc:zz:zz:zz')).toThrow();
    });

    it('enc: value + key missing: [ENCRYPTED] marker (existing behaviour)', () => {
        config.ENCRYPTION_KEY = '';
        expect(decryptPII('enc:aa:bb:cc')).toBe('[ENCRYPTED]');
    });

    it('non-encrypted value decrypt passthrough', () => {
        config.ENCRYPTION_KEY = '';
        expect(decryptPII('plain-value')).toBe('plain-value');
    });
});
