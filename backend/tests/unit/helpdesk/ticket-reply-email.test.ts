import prisma from '@/prisma/client';
import { QueueService } from '@/services/queue.service';
import { notifyTicketReply } from '@/services/email.service';

// D6-B2: notifyTicketReply TicketMessage ka `content` field padhe (pehle
// `reply.message` padh raha tha jo TicketMessage par exist nahi karta) aur
// optional link override support kare (default staff link).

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

const TICKET = { id: 'ticket-1', subject: 'Printer broken', companyId: 'comp-1' };

const lastEmailBody = (): string => (prisma.emailLog.create as jest.Mock).mock.calls[0][0].data.body;

beforeEach(() => {
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ name: 'Co', email: 'co@x.com' });
    (prisma.emailTemplate.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.emailLog.create as jest.Mock).mockResolvedValue({ id: 'log-1' });
    (QueueService.enqueueOrExecute as jest.Mock).mockResolvedValue(undefined);
    process.env.FRONTEND_URL = 'https://app.example.com';
});

describe('notifyTicketReply', () => {
    it('reply.message ki jagah reply.content use karta hai (crash nahi)', async () => {
        // TicketMessage shape: message field nahi hota.
        await notifyTicketReply(TICKET, { id: 'msg-1', content: 'Yeh <b>reply</b> hai' }, 'to@x.com');

        const body = lastEmailBody();
        expect(body).toContain('Yeh reply hai');
        expect(body).not.toContain('<b>reply</b>');
    });

    it('default link staff helpdesk detail hota hai', async () => {
        await notifyTicketReply(TICKET, { id: 'msg-1', content: 'Hi' }, 'to@x.com');

        expect(lastEmailBody()).toContain('href="https://app.example.com/helpdesk/ticket-1"');
    });

    it('optional link override (portal) use hota hai', async () => {
        await notifyTicketReply(TICKET, { id: 'msg-1', content: 'Hi' }, 'to@x.com', '/portal/tickets/ticket-1');

        expect(lastEmailBody()).toContain('href="https://app.example.com/portal/tickets/ticket-1"');
    });
});
