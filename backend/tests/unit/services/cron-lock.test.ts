import prisma from '@/prisma/client';
import { CronLockService } from '@/services/cron-lock.service';

// C-21: the advisory lock used to be a 60s transaction-level lock while the job
// itself wrote through the global client (outside the transaction). A job that
// outlived 60s lost the lock mid-flight and a second replica could start it.
// Fix: a session-level lock (pg_try_advisory_lock) acquired and released on the
// same pinned connection (Prisma interactive transaction), held for the whole
// job, with a per-job transaction timeout far above the old 60s.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { $transaction: jest.fn() },
}));

type TxMock = { $queryRaw: jest.Mock };
let tx: TxMock;

const sqlOf = (strings: TemplateStringsArray) => strings.join('?');

const wireTx = (options: { acquired?: boolean; onUnlock?: () => void } = {}) => {
    const { acquired = true, onUnlock } = options;
    tx.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
        const sql = sqlOf(strings);
        if (sql.includes('pg_try_advisory_lock')) return [{ acquired }];
        if (sql.includes('pg_advisory_unlock')) {
            onUnlock?.();
            return [{ unlocked: true }];
        }
        throw new Error(`Unexpected SQL: ${sql}`);
    });
    (prisma.$transaction as jest.Mock).mockImplementation(
        (cb: (txArg: TxMock) => Promise<unknown>, opts: unknown) => cb(tx)
    );
};

beforeEach(() => {
    tx = { $queryRaw: jest.fn() };
});

describe('CronLockService.withCronLock (C-21 session-level lock)', () => {
    it('holds the lock for the entire job and releases it afterwards', async () => {
        const events: string[] = [];
        wireTx({ onUnlock: () => events.push('unlock') });
        tx.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
            const sql = sqlOf(strings);
            if (sql.includes('pg_try_advisory_lock')) {
                events.push('acquire');
                return [{ acquired: true }];
            }
            if (sql.includes('pg_advisory_unlock')) {
                events.push('unlock');
                return [{ unlocked: true }];
            }
            throw new Error(`Unexpected SQL: ${sql}`);
        });

        const result = await CronLockService.withCronLock(
            'monthly_leave_accruals',
            async () => {
                // Lock must still be held while the job does its work.
                events.push('work');
                return 42;
            },
            { timeoutMs: 60 * 60 * 1000 }
        );

        expect(result).toBe(42);
        expect(events).toEqual(['acquire', 'work', 'unlock']);

        // Session-level lock, not the transaction-level variant.
        const acquireSql = sqlOf(tx.$queryRaw.mock.calls[0][0]);
        expect(acquireSql).toContain('pg_try_advisory_lock');
        expect(acquireSql).not.toContain('pg_try_advisory_xact_lock');

        // The transaction timeout is the per-job budget, not the old 60s cap.
        const txOptions = (prisma.$transaction as jest.Mock).mock.calls[0][1];
        expect(txOptions.timeout).toBe(60 * 60 * 1000);
        expect(txOptions.timeout).toBeGreaterThan(60000);
    });

    it('uses a >60s default timeout when none is given', async () => {
        wireTx();

        await CronLockService.withCronLock('quotation_reminders', async () => null);

        const txOptions = (prisma.$transaction as jest.Mock).mock.calls[0][1];
        expect(txOptions.timeout).toBeGreaterThan(60000);
    });

    it('skips the job (returns null, no work, no unlock) when another replica holds the lock', async () => {
        wireTx({ acquired: false });
        const fn = jest.fn(async () => 'never');

        const result = await CronLockService.withCronLock('recurring_invoices', fn);

        expect(result).toBeNull();
        expect(fn).not.toHaveBeenCalled();
        const unlockCalls = tx.$queryRaw.mock.calls.filter(
            (call: any[]) => sqlOf(call[0]).includes('pg_advisory_unlock')
        );
        expect(unlockCalls).toHaveLength(0);
    });

    it('releases the lock when the job throws, and rethrows the job error', async () => {
        wireTx();

        await expect(
            CronLockService.withCronLock('daily_crm_alerts', async () => {
                throw new Error('job exploded');
            })
        ).rejects.toThrow('job exploded');

        const unlockCalls = tx.$queryRaw.mock.calls.filter(
            (call: any[]) => sqlOf(call[0]).includes('pg_advisory_unlock')
        );
        expect(unlockCalls).toHaveLength(1);
    });
});
