import prisma from '@/prisma/client';
import { QueueService } from '@/services/queue.service';
import { notifyTicketSlaBreach } from '@/services/email.service';

// D6-B6: SLA breach email (§7) - breach label, ticket info aur staff link.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        emailLog: { create: jest.fn() },
        emailTemplate: { findFirst: jest.fn() },
        company: { findUnique: jest.fn(), findFirst: jest.fn() },
    },
}));

jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

const lastEmailBody = (): string => (prisma.emailLog.create as jest.Mock).mock.calls[0][0].data.body;

beforeEach(() => {
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ name: 'Co', email: 'co@x.com' });
    (prisma.emailTemplate.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.emailLog.create as jest.Mock).mockResolvedValue({ id: 'log-1' });
    (QueueService.enqueueOrExecute as jest.Mock).mockResolvedValue(undefined);
    process.env.FRONTEND_URL = 'https://app.example.com';
});

describe('notifyTicketSlaBreach', () => {
    it('first response + resolution breach label aur due times render karta hai', async () => {
        await notifyTicketSlaBreach({
            id: 'ticket-1',
            subject: 'Printer broken',
            companyId: 'comp-1',
            priority: 'high',
            firstResponseDueAt: new Date('2026-12-19T09:00:00Z'),
            resolutionDueAt: new Date('2026-12-19T12:00:00Z'),
            firstResponseBreachedAt: new Date('2026-12-19T10:00:00Z'),
            resolutionBreachedAt: new Date('2026-12-19T13:00:00Z'),
        }, 'to@x.com');

        const body = lastEmailBody();
        expect(body).toContain('First response & Resolution');
        expect(body).toContain('Printer broken');
        expect(body).toContain('2026-12-19T09:00:00.000Z');
        expect(body).toContain('href="https://app.example.com/helpdesk/ticket-1"');
    });

    it('sirf resolution breach ho to label resolution hota hai', async () => {
        await notifyTicketSlaBreach({
            id: 'ticket-1',
            subject: 'Printer broken',
            companyId: 'comp-1',
            priority: 'medium',
            resolutionDueAt: new Date('2026-12-19T12:00:00Z'),
            resolutionBreachedAt: new Date('2026-12-19T13:00:00Z'),
        }, 'to@x.com');

        expect(lastEmailBody()).toContain('Resolution');
    });
});
