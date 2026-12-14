import prisma from '@/prisma/client';
import axios from 'axios';
import { sendEmail, processSingleQueuedEmail } from '@/services/email.service';
import { StorageService } from '@/services/storage.service';
import { QueueService } from '@/services/queue.service';

// B3 / audit SVC: attachments only lived in the queue payload, so the 30s sweep
// and every retry sent the email without its attachments (invoice PDF gone).
// Fix: sendEmail uploads attachment buffers to S3 under
// email-attachments/{logId}/{name} and stores the keys on EmailLog.attachments;
// the processor re-downloads them for every attempt.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        emailLog: {
            create: jest.fn(),
            update: jest.fn(),
            updateMany: jest.fn(),
            findUnique: jest.fn(),
            findMany: jest.fn(),
        },
        company: { findUnique: jest.fn(), findFirst: jest.fn() },
    },
}));

jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));

jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));

jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), getFileBuffer: jest.fn() },
}));

jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

const emailLog = prisma.emailLog as any;
const uploadFile = StorageService.uploadFile as jest.Mock;
const getFileBuffer = StorageService.getFileBuffer as jest.Mock;
const enqueueOrExecute = QueueService.enqueueOrExecute as jest.Mock;

type EmailRow = Record<string, any>;

const emailRow = (overrides: EmailRow = {}): EmailRow => ({
    id: 'log-1',
    companyId: 'company-1',
    recipient: 'client@example.com',
    sender: 'Applizor ERP',
    subject: 'Invoice',
    department: 'billing',
    status: 'pending',
    errorMessage: null,
    sentAt: new Date('2026-12-01T00:00:00Z'),
    body: '<p>Invoice attached</p>',
    attempts: 0,
    lastAttempt: null,
    cc: null,
    bcc: null,
    attachments: null,
    ...overrides,
});

const storedAttachment = {
    key: 'email-attachments/log-1/invoice.pdf',
    filename: 'invoice.pdf',
    contentType: 'application/pdf',
    size: 3,
};

let rows: EmailRow[] = [];

const matchesWhere = (row: EmailRow, where: Record<string, any> = {}): boolean =>
    Object.entries(where).every(([key, cond]) => {
        if (cond && typeof cond === 'object' && 'lt' in cond) return row[key] != null && row[key] < cond.lt;
        return row[key] === cond;
    });

const applyData = (row: EmailRow, data: Record<string, any>) => {
    for (const [key, value] of Object.entries(data)) {
        if (value && typeof value === 'object' && !Array.isArray(value) && 'increment' in value) {
            row[key] = (row[key] || 0) + (value as any).increment;
        } else {
            row[key] = value;
        }
    }
};

beforeEach(() => {
    rows = [];
    emailLog.create.mockResolvedValue({ id: 'log-1' });
    emailLog.update.mockImplementation(async ({ where, data }: any) => {
        const row = rows.find(r => r.id === where.id);
        if (row) applyData(row, data);
        return row ?? { id: where.id, ...data };
    });
    emailLog.updateMany.mockImplementation(async ({ where, data }: any) => {
        const targets = rows.filter(r => matchesWhere(r, where));
        targets.forEach(r => applyData(r, data));
        return { count: targets.length };
    });
    emailLog.findUnique.mockImplementation(async ({ where }: any) => {
        const row = rows.find(r => r.id === where.id);
        return row ? { ...row } : null;
    });
    enqueueOrExecute.mockResolvedValue(undefined);
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({
        emailConfig: {
            default: { provider: 'sendgrid', sendgridApiKey: 'test-key', defaultFrom: 'noreply@example.com' },
        },
    });
    (axios.post as jest.Mock).mockResolvedValue({ data: {} });
});

describe('sendEmail attachment persistence', () => {
    it('uploads attachments to S3 and stores their keys on the EmailLog', async () => {
        uploadFile.mockImplementation(async (_buf: Buffer, name: string) => `https://s3.example/bucket/company-1/${name}`);

        await sendEmail(
            'client@example.com',
            'Invoice',
            '<p>Invoice attached</p>',
            [{ filename: 'invoice.pdf', content: Buffer.from('pdf'), contentType: 'application/pdf' }],
            undefined,
            undefined,
            undefined,
            true,
            'company-1',
            'billing'
        );

        expect(uploadFile).toHaveBeenCalledWith(
            Buffer.from('pdf'),
            'email-attachments/log-1/invoice.pdf',
            'application/pdf',
            'company-1'
        );
        expect(emailLog.update).toHaveBeenCalledWith({
            where: { id: 'log-1' },
            data: {
                attachments: [
                    {
                        key: 'email-attachments/log-1/invoice.pdf',
                        filename: 'invoice.pdf',
                        contentType: 'application/pdf',
                        size: 3,
                    },
                ],
            },
        });
        // Queue payload still carries the in-memory attachments as a fallback.
        expect(enqueueOrExecute).toHaveBeenCalledWith(
            'email_dispatch',
            'email-log-1',
            expect.objectContaining({ logId: 'log-1' }),
            expect.any(Function)
        );
    });

    it('S3 not configured: logs a warning, keeps the current behavior (no stored keys, email still queued)', async () => {
        uploadFile.mockRejectedValue(new Error('S3 storage is not configured.'));
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        await sendEmail(
            'client@example.com',
            'Invoice',
            '<p>Invoice attached</p>',
            [{ filename: 'invoice.pdf', content: Buffer.from('pdf'), contentType: 'application/pdf' }],
            undefined,
            undefined,
            undefined,
            true,
            'company-1'
        );

        expect(emailLog.update).not.toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ attachments: expect.anything() }) })
        );
        expect(enqueueOrExecute).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});

describe('processSingleQueuedEmail attachment restore', () => {
    it('fetches stored attachment keys from S3 and passes the buffers to the provider', async () => {
        rows = [emailRow({ attachments: [storedAttachment] })];
        getFileBuffer.mockResolvedValue(Buffer.from('pdf'));

        await processSingleQueuedEmail('log-1');

        expect(getFileBuffer).toHaveBeenCalledWith('company-1/email-attachments/log-1/invoice.pdf', 'company-1');
        const body = (axios.post as jest.Mock).mock.calls[0][1];
        expect(body.attachments).toEqual([
            {
                content: Buffer.from('pdf').toString('base64'),
                filename: 'invoice.pdf',
                type: 'application/pdf',
                disposition: 'attachment',
            },
        ]);
        expect(rows[0].status).toBe('sent');
    });

    it('retry path: a failed attempt leaves the log pending and the next attempt re-fetches the attachment', async () => {
        rows = [emailRow({ attachments: [storedAttachment] })];
        getFileBuffer.mockResolvedValue(Buffer.from('pdf'));
        (axios.post as jest.Mock).mockRejectedValueOnce(new Error('provider down'));

        await processSingleQueuedEmail('log-1');
        expect(rows[0].status).toBe('pending');
        expect(rows[0].errorMessage).toBe('provider down');

        // Retry (e.g. the 30s sweep) runs without any in-memory attachments.
        await processSingleQueuedEmail('log-1');

        expect(getFileBuffer).toHaveBeenCalledTimes(2);
        const lastBody = (axios.post as jest.Mock).mock.calls[1][1];
        expect(lastBody.attachments[0].filename).toBe('invoice.pdf');
        expect(rows[0].status).toBe('sent');
    });
});
