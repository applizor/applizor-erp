import IORedis from 'ioredis';
import {
    IncrementResponse,
    MemoryStore,
    Options as RateLimitOptions,
    Store,
} from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { config } from '../config/env';
import { logger } from '../utils/logger';

/**
 * Rate-limit store selection (audit A10).
 *
 * The API is multi-instance capable (docker-compose.prod.yml), so an in-memory
 * limiter per container would multiply the effective limit by the instance
 * count. When `REDIS_URL` is configured (Redis is already part of the stack for
 * BullMQ) counters live in Redis, shared by every instance.
 *
 * Graceful degradation: if Redis is unreachable at startup the default
 * in-memory store is used; if it fails at runtime the store logs once and falls
 * back to in-memory for the rest of the process lifetime instead of failing
 * requests.
 */

/** Minimal shape shared by RedisStore and test doubles. */
export interface RateLimitBackend {
    init?: (options: RateLimitOptions) => void;
    increment: (key: string) => Promise<IncrementResponse> | IncrementResponse;
    decrement: (key: string) => Promise<void> | void;
    resetKey: (key: string) => Promise<void> | void;
}

/**
 * Store wrapper: Redis first, in-memory fallback on any Redis failure.
 * `localKeys` is intentionally left undefined (false): keys are shared when
 * Redis is active, and a misleading localKeys=true would trip the
 * express-rate-limit double-count validation.
 */
export class FallbackStore implements Store {
    private readonly memory: MemoryStore;
    private redis?: RateLimitBackend;
    private redisDisabled = false;

    constructor(redis?: RateLimitBackend) {
        this.memory = new MemoryStore();
        this.redis = redis;
    }

    init(options: RateLimitOptions): void {
        this.memory.init(options);
        this.redis?.init?.(options);
    }

    private disableRedis(op: string, key: string, err: unknown): void {
        if (!this.redisDisabled) {
            this.redisDisabled = true;
            logger.warn('rate-limit redis store failed; using in-memory fallback', {
                op,
                key,
                error: err instanceof Error ? err.message : String(err),
            });
        }
        this.redis = undefined;
    }

    async increment(key: string): Promise<IncrementResponse> {
        if (this.redis) {
            try {
                return await this.redis.increment(key);
            } catch (err) {
                this.disableRedis('increment', key, err);
            }
        }
        return this.memory.increment(key);
    }

    async decrement(key: string): Promise<void> {
        if (this.redis) {
            try {
                await this.redis.decrement(key);
                return;
            } catch (err) {
                this.disableRedis('decrement', key, err);
            }
        }
        await this.memory.decrement(key);
    }

    async resetKey(key: string): Promise<void> {
        if (this.redis) {
            try {
                await this.redis.resetKey(key);
                return;
            } catch (err) {
                this.disableRedis('resetKey', key, err);
            }
        }
        await this.memory.resetKey(key);
    }

    shutdown(): void {
        this.memory.shutdown();
    }
}

let sharedClient: IORedis | null = null;

/** Shared ioredis client for rate limiting (null when Redis is not configured). */
export function getRateLimitRedisClient(): IORedis | null {
    if (!config.REDIS_URL) return null;
    if (sharedClient) return sharedClient;

    try {
        const client = new IORedis(config.REDIS_URL, {
            lazyConnect: true,
            // Fail fast instead of queueing commands while disconnected, so the
            // FallbackStore can degrade to in-memory immediately.
            enableOfflineQueue: false,
            maxRetriesPerRequest: 1,
            connectTimeout: 2000,
        });
        client.on('error', (err: Error) => {
            logger.warn('rate-limit redis connection error', { error: err.message });
        });
        client.connect().catch((err: Error) => {
            logger.warn('rate-limit redis connect failed; in-memory limiter active', {
                error: err.message,
            });
        });
        sharedClient = client;
    } catch (err) {
        logger.warn('rate-limit redis client could not be created; in-memory limiter active', {
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
    return sharedClient;
}

/**
 * Returns a Redis-backed store when Redis is configured, otherwise undefined
 * so express-rate-limit keeps its default in-memory store.
 */
export function createRateLimitStore(prefix: string): Store | undefined {
    const client = getRateLimitRedisClient();
    if (!client) return undefined;

    try {
        const redisStore = new RedisStore({
            prefix,
            sendCommand: (...args: string[]) =>
                client.call(args[0], ...args.slice(1)) as Promise<never>,
        });
        return new FallbackStore(redisStore);
    } catch (err) {
        logger.warn('rate-limit redis store could not be created; in-memory limiter active', {
            error: err instanceof Error ? err.message : String(err),
        });
        return undefined;
    }
}

/** Close the shared Redis client (graceful shutdown). */
export async function closeRateLimitRedis(): Promise<void> {
    if (!sharedClient) return;
    const client = sharedClient;
    sharedClient = null;
    try {
        await client.quit();
    } catch {
        client.disconnect();
    }
}
