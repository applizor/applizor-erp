import prisma from '../prisma/client';

/**
 * Simple string hash to 32-bit signed integer.
 * Ensures consistent lock keys across replicas.
 */
function hashStringToInt32(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash |= 0; // Convert to 32bit integer
    }
    return hash;
}

export interface CronLockOptions {
    /**
     * How long the pinned connection may stay open while the job runs.
     * Must comfortably exceed the job's worst-case duration (C-21: the old
     * 60s transaction timeout aborted long jobs mid-flight).
     */
    timeoutMs?: number;
}

export class CronLockService {
    /** Default job budget: 15 minutes. Long jobs pass a larger value. */
    static readonly DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

    /**
     * Executes `fn` only if this replica can acquire the PostgreSQL advisory lock
     * for `lockKey`, and holds the lock for the ENTIRE job duration (C-21).
     *
     * Uses a session-level `pg_try_advisory_lock` acquired and released on the
     * same pinned connection (a Prisma interactive transaction pins one pool
     * connection for the whole callback). The job itself keeps using the global
     * client, so its writes are committed independently of the lock holder; the
     * lock only serializes replicas and is no longer tied to a short transaction
     * budget. Release runs in a `finally`, so a throwing job still unlocks.
     *
     * Residual risk: if the connection is force-closed (process crash) Postgres
     * releases the session lock automatically; if the transaction itself is
     * aborted by the configured timeout the unlock cannot run on that connection.
     * The timeout is therefore deliberately generous and per-job.
     */
    static async withCronLock<T>(
        lockKey: string,
        fn: () => Promise<T>,
        options: CronLockOptions = {}
    ): Promise<T | null> {
        const lockId = hashStringToInt32(lockKey);
        const timeoutMs = options.timeoutMs ?? CronLockService.DEFAULT_TIMEOUT_MS;

        try {
            return await prisma.$transaction(async (tx) => {
                const result = await tx.$queryRaw<{ acquired: boolean }[]>`
                    SELECT pg_try_advisory_lock(${lockId}) AS acquired
                `;

                const isAcquired = result[0]?.acquired ?? false;

                if (!isAcquired) {
                    console.log(`[CronLock] Skipping task "${lockKey}" - lock already held by another replica.`);
                    return null;
                }

                console.log(`[CronLock] Acquired session lock for task "${lockKey}" (lockId: ${lockId}, timeout: ${timeoutMs}ms)`);
                try {
                    return await fn();
                } finally {
                    try {
                        await tx.$queryRaw`SELECT pg_advisory_unlock(${lockId})`;
                        console.log(`[CronLock] Released session lock for task "${lockKey}"`);
                    } catch (unlockError) {
                        // Never mask the job error; the lock is also freed when
                        // the underlying connection closes.
                        console.error(`[CronLock] Failed to release session lock for task "${lockKey}":`, unlockError);
                    }
                }
            }, {
                timeout: timeoutMs,
                maxWait: 10000,
            });
        } catch (error) {
            console.error(`[CronLock] Error executing task "${lockKey}" under session lock:`, error);
            throw error;
        }
    }
}
