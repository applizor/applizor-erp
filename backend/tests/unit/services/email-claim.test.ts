import prisma from '@/prisma/client';
import axios from 'axios';
import { processSingleQueuedEmail, processEmailQueue } from '@/services/email.service';

// T12 (Phase A, audit C-20): the email outbox is drained by three processors at
// once (BullMQ worker, inline fallback, 30s sweep). Without an atomic claim two
// processors can send the same row and burn attempts in a race. The claim is a
// single conditional updateMany({ id, status: 'pending' }); only one may win.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        emailLog: {
            updateMany: jest.fn(),
            findUnique: jest.fn(),
            findMany: jest.fn(),
            update: jest.fn(),
        },
        company: { findUnique: jest.fn() },
    },
}));

jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));

jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));

jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

type EmailRow = Record<string, any>;
let rows: EmailRow[];

const clone = (row: EmailRow): EmailRow => ({ ...row });

// Minimal Prisma where-clause evaluator: equality, Date equality, { lt }, { in }.
const matchesWhere = (row: EmailRow, where: Record<string, any> = {}): boolean =>
    Object.entries(where).every(([key, cond]) => {
        if (cond instanceof Date) return row[key] instanceof Date && row[key].getTime() === cond.getTime();
        if (cond && typeof cond === 'object') {
            if ('lt' in cond) return row[key] != null && row[key] < cond.lt;
            if ('in' in cond) return (cond.in as any[]).includes(row[key]);
            throw new Error(`Unsupported where operator on ${key}: ${JSON.stringify(cond)}`);
        }
        return row[key] === cond;
    });

const applyData = (row: EmailRow, data: Record<string, any>) => {
    for (const [key, value] of Object.entries(data)) {
        if (value && typeof value === 'object' && 'increment' in value) {
            row[key] = (row[key] || 0) + (value as any).increment;
        } else {
            row[key] = value;
        }
    }
};

const wirePrismaMock = () => {
    const emailLog = prisma.emailLog as any;
    emailLog.updateMany.mockImplementation(async ({ where, data }: any) => {
        const targets = rows.filter(r => matchesWhere(r, where));
        targets.forEach(r => applyData(r, data));
        return { count: targets.length };
    });
    emailLog.findUnique.mockImplementation(async ({ where }: any) => {
        const row = rows.find(r => r.id === where.id);
        return row ? clone(row) : null;
    });
    emailLog.findMany.mockImplementation(async ({ where, take }: any) => {
        const found = rows.filter(r => matchesWhere(r, where));
        return (take ? found.slice(0, take) : found).map(clone);
    });
    emailLog.update.mockImplementation(async ({ where, data }: any) => {
        const row = rows.find(r => r.id === where.id);
        if (!row) throw new Error(`EmailLog ${where.id} not found`);
        applyData(row, data);
        return clone(row);
    });
};

const emailRow = (overrides: EmailRow = {}): EmailRow => ({
    id: 'log-1',
    companyId: 'company-1',
    recipient: 'client@example.com',
    sender: 'Applizor ERP',
    subject: 'Test email',
    department: 'default',
    status: 'pending',
    errorMessage: null,
    sentAt: new Date('2026-12-01T00:00:00Z'),
    body: '<p>Hello</p>',
    attempts: 0,
    lastAttempt: null,
    cc: null,
    bcc: null,
    ...overrides,
});

beforeEach(() => {
    rows = [];
    wirePrismaMock();
    (prisma.company.findUnique as unknown as jest.Mock).mockResolvedValue({
        emailConfig: {
            default: { provider: 'sendgrid', sendgridApiKey: 'test-key', defaultFrom: 'noreply@example.com' },
        },
    });
    (axios.post as unknown as jest.Mock).mockResolvedValue({ data: {} });
});

describe('processSingleQueuedEmail atomic claim (T12)', () => {
    it('claims a pending log once: second sequential process call does not send again', async () => {
        rows = [emailRow()];

        await processSingleQueuedEmail('log-1');

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(rows[0].status).toBe('sent');
        expect(rows[0].attempts).toBe(1);
        expect(rows[0].errorMessage).toBeNull();

        await processSingleQueuedEmail('log-1');

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(rows[0].attempts).toBe(1);

        const firstClaim = (prisma.emailLog.updateMany as jest.Mock).mock.calls[0][0];
        expect(firstClaim.where).toEqual({ id: 'log-1', status: 'pending' });
        expect(firstClaim.data.status).toBe('processing');
        expect(firstClaim.data.lastAttempt).toBeInstanceOf(Date);
        // Second processor hit the claim and lost (count 0) instead of sending.
        expect(prisma.emailLog.updateMany).toHaveBeenCalledTimes(2);
    });

    it('failure: claimed attempts + 1 >= 5 → failed, otherwise → pending', async () => {
        (axios.post as unknown as jest.Mock).mockRejectedValue(new Error('provider down'));

        rows = [emailRow({ id: 'log-4', attempts: 4 })];
        await processSingleQueuedEmail('log-4');

        expect(rows[0].status).toBe('failed');
        expect(rows[0].attempts).toBe(5);
        expect(rows[0].errorMessage).toBe('provider down');
        expect(rows[0].lastAttempt).toBeInstanceOf(Date);

        rows = [emailRow({ id: 'log-0', attempts: 0 })];
        await processSingleQueuedEmail('log-0');

        expect(rows[0].status).toBe('pending');
        expect(rows[0].attempts).toBe(1);
        expect(rows[0].errorMessage).toBe('provider down');
    });

    it('reaper: stuck processing row older than 10 min → pending (attempts unchanged), recent one untouched', async () => {
        const now = Date.now();
        rows = [
            emailRow({ id: 'stuck', status: 'processing', attempts: 2, lastAttempt: new Date(now - 20 * 60 * 1000) }),
            emailRow({ id: 'fresh', status: 'processing', attempts: 1, lastAttempt: new Date(now - 60 * 1000) }),
        ];

        await processEmailQueue();

        const stuck = rows.find(r => r.id === 'stuck')!;
        const fresh = rows.find(r => r.id === 'fresh')!;

        // Reaped to pending, then picked up and sent by the same sweep.
        expect(stuck.status).toBe('sent');
        expect(stuck.attempts).toBe(3);

        // Recent processing row is not reaped and not sent.
        expect(fresh.status).toBe('processing');
        expect(fresh.attempts).toBe(1);

        const reaperCall = (prisma.emailLog.updateMany as jest.Mock).mock.calls[0][0];
        expect(reaperCall.where.status).toBe('processing');
        expect(reaperCall.where.lastAttempt.lt).toBeInstanceOf(Date);
        expect(reaperCall.data).toEqual({ status: 'pending' });
    });
});
