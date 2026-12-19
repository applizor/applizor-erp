import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { notifyUserEvent } from '@/services/notification-preference.service';
import { notifyTicketReply } from '@/services/email.service';
import { addReply, createTicket, getTicketById, updateTicket } from '@/controllers/ticket.controller';

// D6-B2: ticket core hardening — scope re-check on detail/update/reply,
// reply permission + content validation, internal-note privilege,
// status/priority validation, resolvedAt lifecycle.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        ticket: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
        ticketMessage: { create: jest.fn() },
        helpdeskSlaPolicy: { findUnique: jest.fn() },
        user: { findFirst: jest.fn(), findMany: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getScopedWhereClause: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));

jest.mock('@/services/notification.service', () => ({ NotificationService: {} }));
jest.mock('@/services/notification-preference.service', () => ({ notifyUserEvent: jest.fn() }));
jest.mock('@/services/email.service', () => ({ notifyNewTicket: jest.fn(), notifyTicketReply: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const USER = { id: 'user-1', companyId: 'comp-1', firstName: 'Aarav', lastName: 'Sharma', roles: [] };

const req = (body: any = {}, params: any = { id: 'ticket-1' }) => ({
    user: USER,
    userId: USER.id,
    params,
    body,
} as any);

/** hasBasicPermission: sirf diye gaye actions allowed. */
const allowActions = (...actions: string[]) => {
    (PermissionService.hasBasicPermission as jest.Mock).mockImplementation(
        (_user: any, _module: string, action: string) => actions.includes(action)
    );
};

const ticketWithMessages = (overrides: any = {}) => ({
    id: 'ticket-1',
    companyId: 'comp-1',
    assignedToId: null,
    resolvedAt: null,
    messages: [
        { id: 'm-public', isInternal: false },
        { id: 'm-internal', isInternal: true },
    ],
    ...overrides,
});

beforeEach(() => {
    allowActions('create', 'read', 'update');
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: false, added: false });
    (notifyUserEvent as jest.Mock).mockResolvedValue(undefined);
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.helpdeskSlaPolicy.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
    (prisma.ticketMessage.create as jest.Mock).mockResolvedValue({
        id: 'msg-1',
        content: 'Hello',
        sender: { id: USER.id, firstName: 'Aarav', lastName: 'Sharma' },
    });
    (prisma.ticket.update as jest.Mock).mockResolvedValue({ id: 'ticket-1' });
});

// ---------------------------------------------------------------------------
// Detail: scope re-check + internal-note visibility (§3.2)
// ---------------------------------------------------------------------------

describe('getTicketById', () => {
    it('scope filter where clause me AND hota hai aur bahar wala ticket 404', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await getTicketById(req(), res);

        expect(prisma.ticket.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { AND: [{ id: 'ticket-1', companyId: 'comp-1' }, { companyId: 'comp-1' }] },
        }));
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Ticket not found' });
    });

    it('read permission ke bina 403', async () => {
        allowActions('update');
        const res = mockRes();

        await getTicketById(req(), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.ticket.findFirst).not.toHaveBeenCalled();
    });

    it('update scope all wale ko internal notes dikhte hain', async () => {
        allowActions('read', 'update');
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: false, added: false });
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(ticketWithMessages({ assignedToId: 'other' }));
        const res = mockRes();

        await getTicketById(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.messages).toHaveLength(2);
    });

    it('update permission ke bina internal notes filter ho jate hain', async () => {
        allowActions('read');
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(ticketWithMessages({ assignedToId: USER.id }));
        const res = mockRes();

        await getTicketById(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.messages.map((m: any) => m.id)).toEqual(['m-public']);
    });

    it('update added scope + non-assignee ko internal notes nahi dikhte', async () => {
        allowActions('read', 'update');
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: true });
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(ticketWithMessages({ assignedToId: 'other' }));
        const res = mockRes();

        await getTicketById(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.messages.map((m: any) => m.id)).toEqual(['m-public']);
    });

    it('assignee ko added scope ke saath bhi internal notes dikhte hain', async () => {
        allowActions('read', 'update');
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: true });
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(ticketWithMessages({ assignedToId: USER.id }));
        const res = mockRes();

        await getTicketById(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.messages).toHaveLength(2);
    });
});

// ---------------------------------------------------------------------------
// Reply: read scope, content validation, internal privilege
// ---------------------------------------------------------------------------

describe('addReply', () => {
    const setupReply = () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1', companyId: 'comp-1' });
        (prisma.ticket.findUnique as jest.Mock).mockResolvedValue({
            id: 'ticket-1',
            subject: 'Printer broken',
            creator: { id: 'creator-1', email: 'creator@x.com', firstName: 'Chirag' },
            assignee: null,
        });
    };

    it('read permission ke bina 403', async () => {
        allowActions('update');
        const res = mockRes();

        await addReply(req({ content: 'Hi' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
        expect(prisma.ticketMessage.create).not.toHaveBeenCalled();
    });

    it('cross-scope ticket par 404 (company check ke saath scope bhi)', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await addReply(req({ content: 'Hi' }), res);

        expect(prisma.ticket.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { AND: [{ id: 'ticket-1', companyId: 'comp-1' }, { companyId: 'comp-1' }] },
        }));
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Ticket not found' });
        expect(prisma.ticketMessage.create).not.toHaveBeenCalled();
    });

    it('empty content 400 deta hai', async () => {
        setupReply();
        const res = mockRes();

        await addReply(req({ content: '   ' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Message content is required' });
        expect(prisma.ticketMessage.create).not.toHaveBeenCalled();
    });

    it('missing content 400 deta hai', async () => {
        setupReply();
        const res = mockRes();

        await addReply(req({}), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Message content is required' });
    });

    it('20000 se lamba content 400 deta hai', async () => {
        setupReply();
        const res = mockRes();

        await addReply(req({ content: 'a'.repeat(20001) }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Message content must be at most 20000 characters' });
        expect(prisma.ticketMessage.create).not.toHaveBeenCalled();
    });

    it('internal note bina update permission 403 deta hai', async () => {
        setupReply();
        allowActions('read');
        const res = mockRes();

        await addReply(req({ content: 'Internal', isInternal: true }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied: cannot post internal notes' });
        expect(prisma.ticketMessage.create).not.toHaveBeenCalled();
    });

    it('internal note update permission ke saath create hota hai aur koi notification nahi jata', async () => {
        setupReply();
        const res = mockRes();

        await addReply(req({ content: 'Internal', isInternal: true }), res);

        expect(prisma.ticketMessage.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ content: 'Internal', isInternal: true }),
        }));
        expect(notifyUserEvent).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalled();
    });

    it('public reply par notification aur emailSender message (content) ke saath chalta hai', async () => {
        setupReply();
        const res = mockRes();

        await addReply(req({ content: 'Hello' }), res);

        expect(prisma.ticketMessage.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ content: 'Hello', isInternal: false }),
        }));
        expect(notifyUserEvent).toHaveBeenCalledWith(
            'creator-1',
            'ticket_reply',
            expect.objectContaining({ link: '/helpdesk/ticket-1' })
        );

        const event = (notifyUserEvent as jest.Mock).mock.calls[0][2];
        await event.emailSender('creator@x.com');

        expect(notifyTicketReply).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'ticket-1' }),
            expect.objectContaining({ id: 'msg-1', content: 'Hello' }),
            'creator@x.com'
        );
    });
});

// ---------------------------------------------------------------------------
// Update: scope, status/priority validation, resolvedAt lifecycle
// ---------------------------------------------------------------------------

describe('updateTicket', () => {
    beforeEach(() => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1', companyId: 'comp-1', resolvedAt: null });
    });

    it('scope re-check update action ke saath hota hai aur bahar wala 404', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await updateTicket(req({ status: 'resolved' }), res);

        expect(PermissionService.getScopedWhereClause).toHaveBeenCalledWith(
            USER, 'Ticket', 'update', 'Ticket', 'createdById', 'assignedToId'
        );
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.ticket.update).not.toHaveBeenCalled();
    });

    it('invalid status 400 deta hai', async () => {
        const res = mockRes();

        await updateTicket(req({ status: 'pending' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid status' });
        expect(prisma.ticket.update).not.toHaveBeenCalled();
    });

    it('invalid priority 400 deta hai', async () => {
        const res = mockRes();

        await updateTicket(req({ priority: 'critical' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid priority' });
        expect(prisma.ticket.update).not.toHaveBeenCalled();
    });

    it('in_progress write par in-progress store hota hai', async () => {
        const res = mockRes();

        await updateTicket(req({ status: 'in_progress' }), res);

        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: { status: 'in-progress', resolvedAt: null },
        });
    });

    it('resolve karne par resolvedAt set hota hai (agar null ho)', async () => {
        const res = mockRes();

        await updateTicket(req({ status: 'resolved' }), res);

        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: { status: 'resolved', resolvedAt: expect.any(Date) },
        });
    });

    it('close karne par bhi resolvedAt set hota hai', async () => {
        const res = mockRes();

        await updateTicket(req({ status: 'closed' }), res);

        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: { status: 'closed', resolvedAt: expect.any(Date) },
        });
    });

    it('pehle se resolvedAt ho to dobara set nahi hota', async () => {
        const resolvedAt = new Date('2026-01-01T00:00:00Z');
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1', companyId: 'comp-1', resolvedAt });
        const res = mockRes();

        await updateTicket(req({ status: 'closed' }), res);

        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: { status: 'closed' },
        });
    });

    it('reopen (open/in-progress) resolvedAt clear karta hai', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({
            id: 'ticket-1', companyId: 'comp-1', resolvedAt: new Date('2026-01-01T00:00:00Z'),
        });
        const res = mockRes();

        await updateTicket(req({ status: 'open' }), res);

        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: { status: 'open', resolvedAt: null },
        });
    });

    it('body se resolvedAt mass-assign nahi hota', async () => {
        const existing = { id: 'ticket-1', companyId: 'comp-1', resolvedAt: null };
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(existing);
        const res = mockRes();

        await updateTicket(req({ resolvedAt: '2026-01-01T00:00:00Z', companyId: 'evil' }), res);

        expect(prisma.ticket.update).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(existing);
    });
});

// ---------------------------------------------------------------------------
// Create: validation (§5.1)
// ---------------------------------------------------------------------------

describe('createTicket validation', () => {
    beforeEach(() => {
        (prisma.ticket.create as jest.Mock).mockResolvedValue({ id: 'ticket-1', subject: 'Printer broken' });
    });

    it.each([
        [{ description: 'D' }, 'Subject is required'],
        [{ subject: 'ab', description: 'D' }, 'Subject must be 3-200 characters'],
        [{ subject: 'a'.repeat(201), description: 'D' }, 'Subject must be 3-200 characters'],
        [{ subject: 'Printer broken' }, 'Description is required'],
        [{ subject: 'Printer broken', description: 'a'.repeat(20001) }, 'Description must be at most 20000 characters'],
        [{ subject: 'Printer broken', description: 'D', priority: 'critical' }, 'Invalid priority'],
        [{ subject: 'Printer broken', description: 'D', category: 'a'.repeat(51) }, 'Invalid category'],
    ])('invalid payload %# → %s', async (body, message) => {
        const res = mockRes();

        await createTicket(req(body), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: message });
        expect(prisma.ticket.create).not.toHaveBeenCalled();
    });

    it('valid payload par default priority medium, category General aur status open', async () => {
        const res = mockRes();

        await createTicket(req({ subject: 'Printer broken', description: 'Not printing' }), res);

        expect(prisma.ticket.create).toHaveBeenCalledWith({
            data: {
                companyId: 'comp-1',
                subject: 'Printer broken',
                description: 'Not printing',
                priority: 'medium',
                category: 'General',
                status: 'open',
                createdById: USER.id,
                createdAt: expect.any(Date),
                firstResponseDueAt: null,
                resolutionDueAt: null,
            },
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });
});
