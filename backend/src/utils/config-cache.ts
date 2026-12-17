/**
 * In-memory TTL memo for hot, rarely-changing config reads.
 *
 * Perf audit (#6/#8): auth/config/S3 lookups har request/op par DB round-trip
 * karte the. Ye cache un reads ko TTL ke andar serve karta hai; config writes
 * `invalidate(prefix)` se turant fresh kar dete hain.
 *
 * Bounded: max ~500 entries, oldest-first eviction (Map insertion order).
 * Single-process only (per Node instance) — config stale hone ka max window TTL hai.
 */

type CacheEntry = {
    value: unknown;
    expiresAt: number;
};

const MAX_ENTRIES = 500;

const store = new Map<string, CacheEntry>();

/** Shared TTLs (ms) for the config families that use this cache. */
export const TTL = {
    EMAIL_CONFIG: 60_000,
    S3_CONFIG: 60_000,
} as const;

/**
 * Return the cached value for `key`, or run `loader` once and cache its result
 * (including `null`) for `ttlMs` milliseconds.
 */
export const getOrSet = async <T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    const cached = store.get(key);

    if (cached && cached.expiresAt > now) {
        return cached.value as T;
    }
    if (cached) {
        store.delete(key);
    }

    const value = await loader();

    store.delete(key); // re-insert to keep insertion-order = recency
    store.set(key, { value, expiresAt: Date.now() + ttlMs });

    while (store.size > MAX_ENTRIES) {
        const oldestKey = store.keys().next().value;
        if (oldestKey === undefined) break;
        store.delete(oldestKey);
    }

    return value;
};

/** Drop every entry whose key starts with `prefix` (e.g. `email-config:`). */
export const invalidate = (prefix: string): void => {
    for (const key of store.keys()) {
        if (key.startsWith(prefix)) {
            store.delete(key);
        }
    }
};
