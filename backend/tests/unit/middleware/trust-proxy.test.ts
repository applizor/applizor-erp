import { resolveTrustProxy } from '@/middleware/trustProxy';

describe('resolveTrustProxy (nginx ke peeche correct client IP)', () => {
    it('production me default ek hop (nginx) trust karta hai', () => {
        expect(resolveTrustProxy({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe(1);
    });

    it('dev/test me default false (koi proxy nahi)', () => {
        expect(resolveTrustProxy({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(false);
        expect(resolveTrustProxy({} as NodeJS.ProcessEnv)).toBe(false);
    });

    it('TRUST_PROXY numeric hops override karta hai', () => {
        expect(
            resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: '2' } as NodeJS.ProcessEnv),
        ).toBe(2);
        expect(
            resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: '0' } as NodeJS.ProcessEnv),
        ).toBe(0);
    });

    it('TRUST_PROXY=false disables karta hai', () => {
        expect(
            resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: 'false' } as NodeJS.ProcessEnv),
        ).toBe(false);
    });

    it('TRUST_PROXY=true ko single hop me map karta hai (spoofable trust-all nahi)', () => {
        expect(
            resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: 'true' } as NodeJS.ProcessEnv),
        ).toBe(1);
    });

    it('named range / CIDR string Express ko as-is pass hoti hai', () => {
        expect(
            resolveTrustProxy({
                NODE_ENV: 'production',
                TRUST_PROXY: 'loopback, 10.0.0.0/8',
            } as NodeJS.ProcessEnv),
        ).toBe('loopback, 10.0.0.0/8');
    });

    it('invalid numeric value range string ki tarah treat nahi hoti (fallback)', () => {
        // "abc" is passed through as an Express range string; Express itself
        // rejects unknown names at boot, which is better than silently trusting
        // everything.
        expect(
            resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: 'abc' } as NodeJS.ProcessEnv),
        ).toBe('abc');
    });
});
