import prisma from '@/prisma/client';
import { QueueService } from '@/services/queue.service';
import { notifyTaskAssigned, notifyMention } from '@/services/email.service';

// Fix pass: task notification HTML templates me user-supplied values escape honi chahiye.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn(), findFirst: jest.fn() },
    emailLog: { create: jest.fn() },
}));
jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), getFileBuffer: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));

const COMPANY_ID = 'comp-1';
const PROJECT = { id: 'p1', name: 'Proj', companyId: COMPANY_ID };

const lastEmailBody = (): string => {
    const call = (prisma.emailLog.create as jest.Mock).mock.calls[0][0];
    return call.data.body;
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ name: 'Co', email: 'co@x.com' });
    (prisma.company.findFirst as jest.Mock).mockResolvedValue({ name: 'Co', email: 'co@x.com' });
    (prisma.emailLog.create as jest.Mock).mockResolvedValue({ id: 'log-1' });
    (QueueService.enqueueOrExecute as jest.Mock).mockResolvedValue(undefined);
});

describe('email template escaping', () => {
    it('notifyTaskAssigned task title ko escape karta hai', async () => {
        await notifyTaskAssigned(
            'to@x.com',
            { id: 't1', title: '<script>alert(1)</script>', priority: 'high', status: 'todo' },
            PROJECT
        );

        const body = lastEmailBody();
        expect(body).toContain('&lt;script&gt;');
        expect(body).not.toContain('<script>alert(1)</script>');
    });

    it('notifyMention comment text aur author ko escape karta hai', async () => {
        await notifyMention(
            { email: 'to@x.com', firstName: '<b>Recipient</b>' },
            '<script>alert(2)</script>',
            { id: 't1', title: '<i>Task</i>' },
            PROJECT,
            '<script>alert(3)</script>'
        );

        const body = lastEmailBody();
        expect(body).not.toContain('<script>alert(2)</script>');
        expect(body).not.toContain('<script>alert(3)</script>');
        expect(body).not.toContain('<b>Recipient</b>');
        expect(body).toContain('&lt;script&gt;');
    });
});
