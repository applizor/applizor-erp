import { getOrSet, invalidate, TTL } from '@/utils/config-cache';

// Perf audit #6/#8: hot config reads (email/S3) TTL memo se serve hote hain,
// writes prefix invalidate karte hain, aur map 500 entries par bounded rehta hai.

describe('config-cache', () => {
    beforeEach(() => {
        invalidate(''); // poora store clear (har key kisi bhi prefix se start hoti hai)
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('miss par loader chalta hai, dusri call hit hoti hai', async () => {
        const loader = jest.fn().mockResolvedValue({ v: 1 });

        await expect(getOrSet('t:hit', 1_000, loader)).resolves.toEqual({ v: 1 });
        await expect(getOrSet('t:hit', 1_000, loader)).resolves.toEqual({ v: 1 });

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('TTL expire hone par loader dobara chalta hai', async () => {
        const loader = jest.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');

        await expect(getOrSet('t:expiry', 1_000, loader)).resolves.toBe('old');
        jest.advanceTimersByTime(1_001);
        await expect(getOrSet('t:expiry', 1_000, loader)).resolves.toBe('new');

        expect(loader).toHaveBeenCalledTimes(2);
    });

    it('null value bhi cache hoti hai (DB row na mile to dobara query nahi)', async () => {
        const loader = jest.fn().mockResolvedValue(null);

        await getOrSet('t:null', 1_000, loader);
        await getOrSet('t:null', 1_000, loader);

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('invalidate(prefix) sirf matching keys clear karta hai', async () => {
        const emailLoader = jest.fn().mockResolvedValue('email');
        const s3Loader = jest.fn().mockResolvedValue('s3');

        await getOrSet('email-config:c1', 1_000, emailLoader);
        await getOrSet('s3-config:c1', 1_000, s3Loader);

        invalidate('email-config:');

        await getOrSet('email-config:c1', 1_000, emailLoader);
        await getOrSet('s3-config:c1', 1_000, s3Loader);

        expect(emailLoader).toHaveBeenCalledTimes(2);
        expect(s3Loader).toHaveBeenCalledTimes(1);
    });

    it('max entries (500) par sabse purani entry evict hoti hai', async () => {
        for (let i = 0; i < 500; i++) {
            await getOrSet(`t:evict:${i}`, 60_000, jest.fn().mockResolvedValue(i));
        }

        // 501st entry → oldest (t:evict:0) evict
        await getOrSet('t:evict:extra', 60_000, jest.fn().mockResolvedValue('x'));

        const refetchOldest = jest.fn().mockResolvedValue(0);
        await getOrSet('t:evict:0', 60_000, refetchOldest);
        expect(refetchOldest).toHaveBeenCalledTimes(1);

        const hitRecent = jest.fn().mockResolvedValue(499);
        await getOrSet('t:evict:499', 60_000, hitRecent);
        expect(hitRecent).not.toHaveBeenCalled();
    });

    it('TTL constants 60s hain', () => {
        expect(TTL.EMAIL_CONFIG).toBe(60_000);
        expect(TTL.S3_CONFIG).toBe(60_000);
    });
});
