// NOTE: config/env pehle import karo taaki dotenv JWT_SECRET load kare.
import '@/config/env';
import jwt from 'jsonwebtoken';
import { config } from '@/config/env';
import { tenantKeyGenerator } from '@/middleware/rateLimiter';
import {
    FallbackStore,
    RateLimitBackend,
    createRateLimitStore,
} from '@/middleware/rateLimitStore';

describe('tenantKeyGenerator (rate-limit key function)', () => {
    it('valid JWT se tenant:<companyId>:user:<userId> banata hai', () => {
        const token = jwt.sign({ id: 'user-1', companyId: 'company-9' }, config.JWT_SECRET);
        const req: any = { headers: { authorization: `Bearer ${token}` }, ip: '203.0.113.7' };

        expect(tenantKeyGenerator(req)).toBe('tenant:company-9:user:user-1');
    });

    it('auth header na ho to IP key par fallback karta hai', () => {
        const req: any = { headers: {}, ip: '203.0.113.7' };
        expect(tenantKeyGenerator(req)).toBe('203.0.113.7');
    });

    it('invalid token par IP key par fallback karta hai', () => {
        const req: any = {
            headers: { authorization: 'Bearer not-a-jwt' },
            ip: '203.0.113.7',
        };
        expect(tenantKeyGenerator(req)).toBe('203.0.113.7');
    });
});

describe('FallbackStore (redis + in-memory graceful fallback)', () => {
    const initOptions: any = { windowMs: 60_000 };

    const redisBackend = (overrides: Partial<RateLimitBackend> = {}): RateLimitBackend => ({
        init: jest.fn(),
        increment: jest.fn().mockResolvedValue({ totalHits: 7, resetTime: new Date(Date.now() + 60_000) }),
        decrement: jest.fn().mockResolvedValue(undefined),
        resetKey: jest.fn().mockResolvedValue(undefined),
        ...overrides,
    });

    it('redis available ho to counters wahi se aate hain', async () => {
        const redis = redisBackend();
        const store = new FallbackStore(redis);
        store.init(initOptions);

        const info = await store.increment('k1');

        expect(redis.increment).toHaveBeenCalledWith('k1');
        expect(info.totalHits).toBe(7);
        expect(redis.init).toHaveBeenCalledWith(initOptions);
    });

    it('redis failure par in-memory par fallback hota hai aur dobara redis try nahi karta', async () => {
        const increment = jest.fn().mockRejectedValue(new Error('redis down'));
        const redis = redisBackend({ increment });
        const store = new FallbackStore(redis);
        store.init(initOptions);

        const first = await store.increment('k1');
        const second = await store.increment('k1');

        expect(first.totalHits).toBe(1);
        expect(second.totalHits).toBe(2);
        expect(increment).toHaveBeenCalledTimes(1); // disabled after first failure
    });

    it('decrement/resetKey bhi fallback par memory use karte hain', async () => {
        const redis = redisBackend({
            decrement: jest.fn().mockRejectedValue(new Error('down')),
            resetKey: jest.fn().mockRejectedValue(new Error('down')),
        });
        const store = new FallbackStore(redis);
        store.init(initOptions);

        await store.increment('k1');
        await expect(store.decrement('k1')).resolves.toBeUndefined();
        await expect(store.resetKey('k1')).resolves.toBeUndefined();
    });

    it('redis backend na ho to seedha memory store chalta hai', async () => {
        const store = new FallbackStore();
        store.init(initOptions);

        const info = await store.increment('k1');
        expect(info.totalHits).toBe(1);
    });
});

describe('createRateLimitStore (env-based selection)', () => {
    it('REDIS_URL na ho to undefined (express-rate-limit default in-memory)', () => {
        if (config.REDIS_URL) {
            // Developer machine par Redis configured ho sakta hai; real
            // connection attempt se bachne ke liye test sirf unconfigured
            // environment me assert karta hai.
            expect(createRateLimitStore('rl:test:')).toBeDefined();
            return;
        }
        expect(createRateLimitStore('rl:test:')).toBeUndefined();
    });
});
