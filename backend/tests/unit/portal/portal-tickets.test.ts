import prisma from '@/prisma/client';
import { StorageService } from '@/services/storage.service';
import { notifyUserEvent } from '@/services/notification-preference.service';
import { notifyTicketReply } from '@/services/email.service';
import {
    createPortalTicket,
    downloadPortalTicketAttachment,
    getPortalTicketById,
    getPortalTickets,
    replyPortalTicket,
    uploadPortalTicketAttachments,
} from '@/controllers/portal.ticket.controller';

// D6-B8: portal ticket endpoints (§5.3) - { companyId, clientId } scope har query par,
// internal data kabhi serialize nahi, isInternal API par reject.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        ticket: {
            findFirst: jest.fn(),
            findMany: jest.fn(),
            count: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
        },
        ticketMessage: { findFirst: jest.fn(), create: jest.fn() },
        ticketAttachment: { findFirst: jest.fn(), count: jest.fn(), create: jest.fn() },
        helpdeskSlaPolicy: { findUnique: jest.fn() },
        user: { findMany: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), getFileStream: jest.fn(), deleteFile: jest.fn() },
}));

jest.mock('@/services/notification-preference.service', () => ({ notifyUserEvent: jest.fn() }));
jest.mock('@/services/email.service', () => ({
    notifyNewTicket: jest.fn(),
    notifyTicketReply: jest.fn(),
    notifyTicketSlaBreach: jest.fn(),
}));
jest.mock('@/services/notification.service', () => ({ NotificationService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const CLIENT_ACTOR = {
    actorType: 'client' as const,
    clientId: 'client-1',
    companyId: 'comp-1',
};

const req = (overrides: any = {}) => ({
    portalActor: CLIENT_ACTOR,
    client: { id: 'client-1', name: 'Acme Corp', email: 'acme@x.com' },
    clientTeamMember: null,
    params: {},
    body: {},
    query: {},
    files: [],
    ...overrides,
} as any);

beforeEach(() => {
    (StorageService.uploadFile as jest.Mock).mockResolvedValue('https://s3.example/comp-1/tickets/ticket-1/uuid-file.pdf');
    (StorageService.getFileStream as jest.Mock).mockResolvedValue({ pipe: jest.fn() });
    (StorageService.deleteFile as jest.Mock).mockResolvedValue(undefined);
    (notifyUserEvent as jest.Mock).mockResolvedValue(undefined);
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.helpdeskSlaPolicy.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.ticket.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.ticket.count as jest.Mock).mockResolvedValue(0);
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
});

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

describe('getPortalTickets', () => {
    it('scope { companyId, clientId } aur envelope deta hai', async () => {
        const rows = [{
            id: 'ticket-1', subject: 'Printer', priority: 'high', status: 'open', source: 'portal',
            createdAt: new Date('2026-12-01T10:00:00Z'), updatedAt: new Date('2026-12-02T10:00:00Z'),
            resolutionDueAt: null, messages: [],
        }];
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue(rows);
        (prisma.ticket.count as jest.Mock).mockResolvedValue(7);
        const res = mockRes();

        await getPortalTickets(req({ query: { page: '2', pageSize: '5' } }), res);

        expect(prisma.ticket.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'comp-1', clientId: 'client-1' },
            skip: 5,
            take: 5,
        }));
        expect(res.json).toHaveBeenCalledWith({
            data: [expect.objectContaining({ id: 'ticket-1', messageCount: 0, lastMessageAt: null })],
            total: 7,
            page: 2,
            pageSize: 5,
        });
    });

    it('messageCount/lastMessageAt sirf public messages se aate hain', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([{
            id: 'ticket-1', subject: 'S', priority: 'low', status: 'open', source: 'portal',
            createdAt: new Date(), updatedAt: new Date(), resolutionDueAt: null,
            messages: [{ createdAt: new Date('2026-12-02T00:00:00Z') }],
        }]);
        const res = mockRes();

        await getPortalTickets(req(), res);

        const call = (prisma.ticket.findMany as jest.Mock).mock.calls[0][0];
        expect(call.select.messages.where).toEqual({ isInternal: false });

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.data[0].messageCount).toBe(1);
        expect(payload.data[0].lastMessageAt).toEqual(new Date('2026-12-02T00:00:00Z'));
        expect(payload.data[0]).not.toHaveProperty('messages');
    });

    it('status in_progress normalize hota hai aur all filter nahi lagata', async () => {
        const res = mockRes();
        await getPortalTickets(req({ query: { status: 'in_progress' } }), res);
        expect((prisma.ticket.findMany as jest.Mock).mock.calls[0][0].where.status).toBe('in-progress');

        await getPortalTickets(req({ query: { status: 'all' } }), res);
        expect((prisma.ticket.findMany as jest.Mock).mock.calls[1][0].where.status).toBeUndefined();
    });

    it('invalid pageSize 400 deta hai', async () => {
        const res = mockRes();

        await getPortalTickets(req({ query: { pageSize: '500' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid page or pageSize' });
    });
});

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

describe('createPortalTicket', () => {
    it('portal source, null creator, client scope aur SLA deadlines set karta hai', async () => {
        (prisma.helpdeskSlaPolicy.findUnique as jest.Mock).mockResolvedValue({
            companyId: 'comp-1', priority: 'high', firstResponseMinutes: 240, resolutionMinutes: 1440, isActive: true,
        });
        (prisma.ticket.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'ticket-1', ...data }));
        const res = mockRes();

        await createPortalTicket(req({
            body: { subject: 'Printer broken', description: 'Not printing', priority: 'high' },
        }), res);

        const data = (prisma.ticket.create as jest.Mock).mock.calls[0][0].data;
        expect(data).toEqual(expect.objectContaining({
            companyId: 'comp-1',
            clientId: 'client-1',
            clientMemberId: null,
            source: 'portal',
            createdById: null,
            status: 'open',
            priority: 'high',
        }));
        expect(data.resolutionDueAt.getTime() - data.createdAt.getTime()).toBe(1440 * 60 * 1000);
        expect(data.firstResponseDueAt.getTime() - data.createdAt.getTime()).toBe(240 * 60 * 1000);
        expect(res.status).toHaveBeenCalledWith(201);
        expect((res.json as jest.Mock).mock.calls[0][0].clientCreator).toEqual({
            name: 'Acme Corp', email: 'acme@x.com',
        });
    });

    it('member token par clientMemberId set hota hai aur member ka naam creator hota hai', async () => {
        (prisma.ticket.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'ticket-2', ...data }));
        const res = mockRes();

        await createPortalTicket(req({
            portalActor: { actorType: 'client_member', clientId: 'client-1', memberId: 'member-1', companyId: 'comp-1' },
            clientTeamMember: { id: 'member-1', name: 'Rita', email: 'rita@x.com' },
            body: { subject: 'Printer broken', description: 'Not printing' },
        }), res);

        const data = (prisma.ticket.create as jest.Mock).mock.calls[0][0].data;
        expect(data.clientMemberId).toBe('member-1');
        expect((res.json as jest.Mock).mock.calls[0][0].clientCreator.name).toBe('Rita');
    });

    it('validation: subject/description/priority', async () => {
        const res = mockRes();

        await createPortalTicket(req({ body: { subject: 'ab', description: 'D' } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Subject must be 3-200 characters' });

        await createPortalTicket(req({ body: { subject: 'Printer broken' } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Description is required' });

        await createPortalTicket(req({ body: { subject: 'Printer broken', description: 'D', priority: 'critical' } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Invalid priority' });
        expect(prisma.ticket.create).not.toHaveBeenCalled();
    });

    it('support users ko ticket_created notify karta hai', async () => {
        (prisma.ticket.create as jest.Mock).mockResolvedValue({ id: 'ticket-1', subject: 'Printer', companyId: 'comp-1' });
        (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'agent-1', email: 'agent@x.com' }]);
        const res = mockRes();

        await createPortalTicket(req({ body: { subject: 'Printer broken', description: 'Not printing' } }), res);

        expect(notifyUserEvent).toHaveBeenCalledWith('agent-1', 'ticket_created', expect.objectContaining({
            link: '/helpdesk/ticket-1',
        }));
    });
});

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

describe('getPortalTicketById', () => {
    it('cross-client ticket 404 (scope query me hota hai)', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await getPortalTicketById(req({ params: { id: 'ticket-x' } }), res);

        expect(prisma.ticket.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'ticket-x', companyId: 'comp-1', clientId: 'client-1' },
        }));
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Ticket not found' });
    });

    it('internal messages exclude, clientCreator aur assignee sirf name deta hai', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({
            id: 'ticket-1',
            subject: 'Printer',
            description: 'Not printing',
            priority: 'high',
            status: 'open',
            source: 'portal',
            createdAt: new Date(), updatedAt: new Date(), resolvedAt: null,
            firstResponseDueAt: null, resolutionDueAt: null, firstRespondedAt: null,
            firstResponseBreachedAt: null, resolutionBreachedAt: null,
            client: { id: 'client-1', name: 'Acme Corp', email: 'acme@x.com' },
            clientMember: null,
            assignee: { firstName: 'Asha', lastName: 'Rao' },
            attachments: [],
            messages: [{
                id: 'm1', content: 'Hello', senderType: 'user', sender: { firstName: 'Asha', lastName: 'Rao' },
                client: null, clientMember: null, createdAt: new Date(), attachments: [],
            }],
        });
        const res = mockRes();

        await getPortalTicketById(req({ params: { id: 'ticket-1' } }), res);

        const call = (prisma.ticket.findFirst as jest.Mock).mock.calls[0][0];
        expect(call.include.messages.where).toEqual({ isInternal: false });

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.clientCreator).toEqual({ name: 'Acme Corp', email: 'acme@x.com' });
        expect(payload.assignee).toEqual({ name: 'Asha Rao' });
        expect(payload.messages[0]).toEqual(expect.objectContaining({ senderName: 'Asha Rao' }));
        expect(payload.messages[0]).not.toHaveProperty('isInternal');
        expect(JSON.stringify(payload)).not.toContain('isInternal');
    });
});

// ---------------------------------------------------------------------------
// Reply
// ---------------------------------------------------------------------------

describe('replyPortalTicket', () => {
    const setupTicket = () => (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({
        id: 'ticket-1',
        subject: 'Printer',
        companyId: 'comp-1',
        clientId: 'client-1',
        creator: { id: 'creator-1', email: 'creator@x.com' },
        assignee: { id: 'agent-1', email: 'agent@x.com' },
    });

    it('cross-client ticket 404', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await replyPortalTicket(req({ params: { id: 'ticket-x' }, body: { content: 'Hi' } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.ticketMessage.create).not.toHaveBeenCalled();
    });

    it('isInternal body me ho to 400 Internal notes are not allowed', async () => {
        setupTicket();
        const res = mockRes();

        await replyPortalTicket(req({ params: { id: 'ticket-1' }, body: { content: 'Hi', isInternal: true } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Internal notes are not allowed' });
        expect(prisma.ticketMessage.create).not.toHaveBeenCalled();
    });

    it('isInternal false bhi reject hota hai (spec: isInternal in body → 400)', async () => {
        setupTicket();
        const res = mockRes();

        await replyPortalTicket(req({ params: { id: 'ticket-1' }, body: { content: 'Hi', isInternal: false } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Internal notes are not allowed' });
        expect(prisma.ticketMessage.create).not.toHaveBeenCalled();
    });

    it('empty content aur >20000 content 400 dete hain', async () => {
        setupTicket();
        const res = mockRes();

        await replyPortalTicket(req({ params: { id: 'ticket-1' }, body: { content: '  ' } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Message content is required' });

        await replyPortalTicket(req({ params: { id: 'ticket-1' }, body: { content: 'a'.repeat(20001) } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Message content must be at most 20000 characters' });
    });

    it('client reply senderType client ke saath banti hai aur staff ko notify karti hai', async () => {
        setupTicket();
        (prisma.ticketMessage.create as jest.Mock).mockResolvedValue({ id: 'msg-1', content: 'Fixed?', senderType: 'client', createdAt: new Date() });
        const res = mockRes();

        await replyPortalTicket(req({ params: { id: 'ticket-1' }, body: { content: 'Fixed?' } }), res);

        expect(prisma.ticketMessage.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                ticketId: 'ticket-1',
                senderId: null,
                senderType: 'client',
                clientId: 'client-1',
                clientMemberId: null,
                isInternal: false,
            }),
        });
        expect(notifyUserEvent).toHaveBeenCalledWith('agent-1', 'ticket_reply', expect.objectContaining({
            link: '/helpdesk/ticket-1',
        }));
        expect(notifyUserEvent).toHaveBeenCalledWith('creator-1', 'ticket_reply', expect.anything());

        const event = (notifyUserEvent as jest.Mock).mock.calls.find((call: any[]) => call[0] === 'creator-1')[2];
        await event.emailSender('creator@x.com');
        expect(notifyTicketReply).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'ticket-1' }),
            expect.objectContaining({ content: 'Fixed?' }),
            'creator@x.com'
        );
    });

    it('member reply senderType client_member aur clientMemberId set karta hai', async () => {
        setupTicket();
        (prisma.ticketMessage.create as jest.Mock).mockResolvedValue({ id: 'msg-1', content: 'Hi', senderType: 'client_member', createdAt: new Date() });
        const res = mockRes();

        await replyPortalTicket(req({
            portalActor: { actorType: 'client_member', clientId: 'client-1', memberId: 'member-1', companyId: 'comp-1' },
            params: { id: 'ticket-1' },
            body: { content: 'Hi' },
        }), res);

        expect(prisma.ticketMessage.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ senderType: 'client_member', clientMemberId: 'member-1' }),
        });
    });
});

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

describe('portal ticket attachments', () => {
    const pdfFile = (overrides: any = {}) => ({
        originalname: 'invoice.pdf',
        mimetype: 'application/pdf',
        size: 1234,
        buffer: Buffer.from('pdf'),
        ...overrides,
    });

    it('cross-client ticket par upload 404', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await uploadPortalTicketAttachments(req({
            params: { id: 'ticket-x' }, files: [pdfFile()],
        }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(StorageService.uploadFile).not.toHaveBeenCalled();
    });

    it('bad extension 400 File type not allowed', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1' });
        const res = mockRes();

        await uploadPortalTicketAttachments(req({
            params: { id: 'ticket-1' }, files: [pdfFile({ originalname: 'run.exe' })],
        }), res);

        expect(res.json).toHaveBeenCalledWith({ error: 'File type not allowed' });
    });

    it('success: uploadedById null aur portal downloadUrl', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1' });
        (prisma.ticketAttachment.count as jest.Mock).mockResolvedValue(0);
        (prisma.ticketAttachment.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'att-1', ...data }));
        const res = mockRes();

        await uploadPortalTicketAttachments(req({
            params: { id: 'ticket-1' }, files: [pdfFile()],
        }), res);

        expect(prisma.ticketAttachment.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                ticketId: 'ticket-1',
                uploadedById: null,
            }),
        });
        expect((res.json as jest.Mock).mock.calls[0][0].attachments[0].downloadUrl)
            .toBe('/api/portal/tickets/ticket-1/attachments/att-1');
    });

    it('internal message ki attachment download 404 (no leak)', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1' });
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue({
            id: 'att-1', fileName: 'a.pdf', filePath: 'key', mimeType: 'application/pdf', message: { isInternal: true },
        });
        const res = mockRes();

        await downloadPortalTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Attachment not found' });
        expect(StorageService.getFileStream).not.toHaveBeenCalled();
    });

    it('download safe headers ke saath stream karta hai', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1' });
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue({
            id: 'att-1', fileName: 'a.pdf', filePath: 'key', mimeType: 'application/pdf', message: null,
        });
        const stream = { pipe: jest.fn() };
        (StorageService.getFileStream as jest.Mock).mockResolvedValue(stream);
        const res = mockRes();

        await downloadPortalTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/pdf');
        expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', expect.stringContaining('attachment; filename="a.pdf"'));
        expect(res.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
        expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
        expect(stream.pipe).toHaveBeenCalledWith(res);
    });
});
