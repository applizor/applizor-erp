import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { notifyUserEvent } from '@/services/notification-preference.service';
import { notifyTicketSlaBreach } from '@/services/email.service';
import {
    addReply,
    checkTicketSlaBreaches,
    createTicket,
    getTicketById,
    updateTicket,
} from '@/controllers/ticket.controller';

// D6-B6: SLA computation (§6.3) - create deadlines, priority recompute,
// first-response stamping (transaction), breach cron idempotency + notifications,
// aur detail response me attachments (§5.5).

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        ticket: {
            findFirst: jest.fn(),
            findUnique: jest.fn(),
            findMany: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            updateMany: jest.fn(),
        },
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
jest.mock('@/services/email.service', () => ({
    notifyNewTicket: jest.fn(),
    notifyTicketReply: jest.fn(),
    notifyTicketSlaBreach: jest.fn(),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const USER = { id: 'user-1', companyId: 'comp-1', firstName: 'Aarav', lastName: 'Sharma', roles: [] };
const req = (overrides: any = {}) => ({
    user: USER,
    userId: USER.id,
    params: { id: 'ticket-1' },
    body: {},
    ...overrides,
} as any);

const NOW = new Date('2026-12-19T10:00:00Z');
const MINUTE = 60 * 1000;

beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: false, added: false });
    (notifyUserEvent as jest.Mock).mockResolvedValue(undefined);
    (prisma.helpdeskSlaPolicy.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
});

afterEach(() => {
    jest.useRealTimers();
});

// ---------------------------------------------------------------------------
// Create: SLA deadlines
// ---------------------------------------------------------------------------

describe('createTicket SLA deadlines', () => {
    beforeEach(() => {
        (prisma.ticket.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'ticket-1', ...data }));
    });

    it('active policy ho to createdAt + minutes se due timestamps set hote hain', async () => {
        (prisma.helpdeskSlaPolicy.findUnique as jest.Mock).mockResolvedValue({
            companyId: 'comp-1', priority: 'high', firstResponseMinutes: 240, resolutionMinutes: 1440, isActive: true,
        });
        const res = mockRes();

        await createTicket(req({ body: { subject: 'Printer broken', description: 'Not printing', priority: 'high' } }), res);

        expect(prisma.helpdeskSlaPolicy.findUnique).toHaveBeenCalledWith({
            where: { companyId_priority: { companyId: 'comp-1', priority: 'high' } },
        });
        const data = (prisma.ticket.create as jest.Mock).mock.calls[0][0].data;
        expect(data.createdAt).toEqual(NOW);
        expect(data.firstResponseDueAt.getTime()).toBe(NOW.getTime() + 240 * MINUTE);
        expect(data.resolutionDueAt.getTime()).toBe(NOW.getTime() + 1440 * MINUTE);
    });

    it('policy na ho to due timestamps null rehte hain', async () => {
        const res = mockRes();

        await createTicket(req({ body: { subject: 'Printer broken', description: 'Not printing' } }), res);

        const data = (prisma.ticket.create as jest.Mock).mock.calls[0][0].data;
        expect(data.firstResponseDueAt).toBeNull();
        expect(data.resolutionDueAt).toBeNull();
    });

    it('inactive policy ignore hoti hai', async () => {
        (prisma.helpdeskSlaPolicy.findUnique as jest.Mock).mockResolvedValue({
            companyId: 'comp-1', priority: 'medium', firstResponseMinutes: 480, resolutionMinutes: 2880, isActive: false,
        });
        const res = mockRes();

        await createTicket(req({ body: { subject: 'Printer broken', description: 'Not printing' } }), res);

        const data = (prisma.ticket.create as jest.Mock).mock.calls[0][0].data;
        expect(data.firstResponseDueAt).toBeNull();
        expect(data.resolutionDueAt).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// Update: priority change recompute
// ---------------------------------------------------------------------------

describe('updateTicket SLA recompute', () => {
    const CREATED_AT = new Date('2026-12-01T00:00:00Z');
    const setupExisting = (overrides: any = {}) => (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({
        id: 'ticket-1',
        companyId: 'comp-1',
        status: 'open',
        priority: 'low',
        createdAt: CREATED_AT,
        resolvedAt: null,
        firstRespondedAt: null,
        assignedToId: null,
        ...overrides,
    });

    beforeEach(() => {
        setupExisting();
        (prisma.ticket.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'ticket-1', ...data }));
        (prisma.helpdeskSlaPolicy.findUnique as jest.Mock).mockResolvedValue({
            companyId: 'comp-1', priority: 'urgent', firstResponseMinutes: 60, resolutionMinutes: 480, isActive: true,
        });
    });

    it('unresolved ticket par dono deadlines new policy se recompute hoti hain', async () => {
        const res = mockRes();

        await updateTicket(req({ body: { priority: 'urgent' } }), res);

        const data = (prisma.ticket.update as jest.Mock).mock.calls[0][0].data;
        expect(data.firstResponseDueAt.getTime()).toBe(CREATED_AT.getTime() + 60 * MINUTE);
        expect(data.resolutionDueAt.getTime()).toBe(CREATED_AT.getTime() + 480 * MINUTE);
    });

    it('first response ke baad sirf resolutionDueAt recompute hota hai', async () => {
        setupExisting({ firstRespondedAt: new Date('2026-12-02T00:00:00Z') });
        const res = mockRes();

        await updateTicket(req({ body: { priority: 'urgent' } }), res);

        const data = (prisma.ticket.update as jest.Mock).mock.calls[0][0].data;
        expect(data.firstResponseDueAt).toBeUndefined();
        expect(data.resolutionDueAt.getTime()).toBe(CREATED_AT.getTime() + 480 * MINUTE);
    });

    it('resolved/closed ticket par priority change deadlines ko touch nahi karta', async () => {
        setupExisting({ status: 'resolved', resolvedAt: new Date('2026-12-05T00:00:00Z') });
        const res = mockRes();

        await updateTicket(req({ body: { priority: 'urgent' } }), res);

        const data = (prisma.ticket.update as jest.Mock).mock.calls[0][0].data;
        expect(data.firstResponseDueAt).toBeUndefined();
        expect(data.resolutionDueAt).toBeUndefined();
    });

    it('reopen breach timestamps ko clear nahi karta', async () => {
        setupExisting({
            status: 'resolved',
            resolvedAt: new Date('2026-12-05T00:00:00Z'),
            firstResponseBreachedAt: new Date('2026-12-04T00:00:00Z'),
            resolutionBreachedAt: new Date('2026-12-05T00:00:00Z'),
        });
        const res = mockRes();

        await updateTicket(req({ body: { status: 'open' } }), res);

        const data = (prisma.ticket.update as jest.Mock).mock.calls[0][0].data;
        expect(data).toEqual({ status: 'open', resolvedAt: null });
    });

    it('assignee change naye assignee ko ticket_assigned notify karta hai', async () => {
        (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: 'user-2' });
        const res = mockRes();

        await updateTicket(req({ body: { assignedToId: 'user-2' } }), res);

        expect(notifyUserEvent).toHaveBeenCalledWith('user-2', 'ticket_assigned', expect.objectContaining({
            link: '/helpdesk/ticket-1',
        }));
    });
});

// ---------------------------------------------------------------------------
// Reply: first-response stamping (transaction)
// ---------------------------------------------------------------------------

describe('addReply first response stamping', () => {
    const setupReply = (ticketOverrides: any = {}) => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({
            id: 'ticket-1',
            companyId: 'comp-1',
            createdById: 'creator-1',
            firstRespondedAt: null,
            ...ticketOverrides,
        });
        (prisma.ticket.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.ticketMessage.create as jest.Mock).mockResolvedValue({ id: 'msg-1', content: 'Hi' });
        (prisma.ticket.update as jest.Mock).mockResolvedValue({ id: 'ticket-1' });
    };

    it('pehla public staff reply firstRespondedAt stamp karta hai (message insert ke saath ek transaction)', async () => {
        setupReply();
        const res = mockRes();

        await addReply(req({ body: { content: 'Looking into it' } }), res);

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: expect.objectContaining({ firstRespondedAt: NOW }),
        });
    });

    it('already responded ticket par dobara stamp nahi hota', async () => {
        setupReply({ firstRespondedAt: new Date('2026-12-10T00:00:00Z') });
        const res = mockRes();

        await addReply(req({ body: { content: 'Again' } }), res);

        const data = (prisma.ticket.update as jest.Mock).mock.calls[0][0].data;
        expect(data.firstRespondedAt).toBeUndefined();
    });

    it('internal note first response stamp nahi karta', async () => {
        setupReply();
        const res = mockRes();

        await addReply(req({ body: { content: 'Note', isInternal: true } }), res);

        const data = (prisma.ticket.update as jest.Mock).mock.calls[0][0].data;
        expect(data.firstRespondedAt).toBeUndefined();
    });

    it('creator ka apna reply first response nahi hai', async () => {
        setupReply({ createdById: USER.id });
        const res = mockRes();

        await addReply(req({ body: { content: 'Self reply' } }), res);

        const data = (prisma.ticket.update as jest.Mock).mock.calls[0][0].data;
        expect(data.firstRespondedAt).toBeUndefined();
    });

    it('portal ticket (createdById null) par koi bhi staff public reply counts', async () => {
        setupReply({ createdById: null });
        const res = mockRes();

        await addReply(req({ body: { content: 'Staff reply' } }), res);

        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: expect.objectContaining({ firstRespondedAt: NOW }),
        });
    });
});

// ---------------------------------------------------------------------------
// Breach cron
// ---------------------------------------------------------------------------

describe('checkTicketSlaBreaches', () => {
    const PAST = new Date(NOW.getTime() - 60 * MINUTE);

    it('resolved/closed exclude karta hai aur batch 200 hai', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([]);

        await checkTicketSlaBreaches();

        expect(prisma.ticket.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ status: { notIn: ['resolved', 'closed'] } }),
            take: 200,
        }));
    });

    it('first response breach stamp + assignee notification; rows count return', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([{
            id: 'ticket-1', subject: 'Printer', companyId: 'comp-1',
            firstResponseDueAt: PAST, firstRespondedAt: null, firstResponseBreachedAt: null,
            resolutionDueAt: null, resolutionBreachedAt: null,
            assignee: { id: 'agent-1', email: 'agent@x.com' },
        }]);
        (prisma.ticket.updateMany as jest.Mock).mockResolvedValue({ count: 1 });

        const processed = await checkTicketSlaBreaches();

        expect(prisma.ticket.updateMany).toHaveBeenCalledWith({
            where: {
                id: 'ticket-1',
                firstResponseBreachedAt: null,
                firstRespondedAt: null,
                firstResponseDueAt: { lt: NOW },
            },
            data: { firstResponseBreachedAt: NOW },
        });
        expect(notifyUserEvent).toHaveBeenCalledWith('agent-1', 'ticket_sla_breach', expect.objectContaining({
            link: '/helpdesk/ticket-1',
        }));
        expect(processed).toBe(1);
    });

    it('resolution breach stamp hota hai', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([{
            id: 'ticket-1', subject: 'Printer', companyId: 'comp-1',
            firstResponseDueAt: null, firstRespondedAt: null, firstResponseBreachedAt: null,
            resolutionDueAt: PAST, resolutionBreachedAt: null,
            assignee: null,
        }]);
        (prisma.ticket.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
        (prisma.user.findMany as jest.Mock).mockResolvedValue([{ id: 'support-1', email: 's@x.com' }]);

        const processed = await checkTicketSlaBreaches();

        expect(prisma.ticket.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            data: { resolutionBreachedAt: NOW },
        }));
        expect(notifyUserEvent).toHaveBeenCalledWith('support-1', 'ticket_sla_breach', expect.anything());
        expect(processed).toBe(1);
    });

    it('idempotent: updateMany count 0 → koi notification nahi, processed 0', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([{
            id: 'ticket-1', subject: 'Printer', companyId: 'comp-1',
            firstResponseDueAt: PAST, firstRespondedAt: null, firstResponseBreachedAt: null,
            resolutionDueAt: null, resolutionBreachedAt: null,
            assignee: { id: 'agent-1', email: 'agent@x.com' },
        }]);
        (prisma.ticket.updateMany as jest.Mock).mockResolvedValue({ count: 0 });

        const processed = await checkTicketSlaBreaches();

        expect(notifyUserEvent).not.toHaveBeenCalled();
        expect(processed).toBe(0);
    });

    it('emailSender breach ticket ko notifyTicketSlaBreach tak pahunchata hai', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([{
            id: 'ticket-1', subject: 'Printer', companyId: 'comp-1',
            firstResponseDueAt: PAST, firstRespondedAt: null, firstResponseBreachedAt: null,
            resolutionDueAt: null, resolutionBreachedAt: null,
            assignee: { id: 'agent-1', email: 'agent@x.com' },
        }]);
        (prisma.ticket.updateMany as jest.Mock).mockResolvedValue({ count: 1 });

        await checkTicketSlaBreaches();
        const event = (notifyUserEvent as jest.Mock).mock.calls[0][2];
        await event.emailSender('agent@x.com');

        expect(notifyTicketSlaBreach).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'ticket-1', firstResponseBreachedAt: NOW }),
            'agent@x.com'
        );
    });
});

// ---------------------------------------------------------------------------
// Detail response: attachments (§5.5)
// ---------------------------------------------------------------------------

describe('getTicketById attachments', () => {
    it('ticket-level aur per-message attachments downloadUrl ke saath aate hain; internal message hidden', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockImplementation(
            (_u: any, _m: string, action: string) => action === 'read'
        );
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({
            id: 'ticket-1',
            companyId: 'comp-1',
            assignedToId: null,
            attachments: [{ id: 'att-ticket', fileName: 'a.pdf', fileSize: 10, mimeType: 'application/pdf' }],
            messages: [
                {
                    id: 'm-public', isInternal: false,
                    attachments: [{ id: 'att-public', fileName: 'b.png', fileSize: 20, mimeType: 'image/png' }],
                },
                {
                    id: 'm-internal', isInternal: true,
                    attachments: [{ id: 'att-internal', fileName: 'c.txt', fileSize: 30, mimeType: 'text/plain' }],
                },
            ],
        });
        const res = mockRes();

        await getTicketById(req(), res);

        // Ticket-level attachments sirf messageId null wali query se.
        expect(prisma.ticket.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            include: expect.objectContaining({
                attachments: expect.objectContaining({ where: { messageId: null } }),
                messages: expect.objectContaining({
                    include: expect.objectContaining({ attachments: expect.anything() }),
                }),
            }),
        }));

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.attachments).toEqual([{
            id: 'att-ticket', fileName: 'a.pdf', fileSize: 10, mimeType: 'application/pdf',
            downloadUrl: '/api/tickets/ticket-1/attachments/att-ticket',
        }]);
        expect(payload.messages).toHaveLength(1);
        expect(payload.messages[0].attachments).toEqual([{
            id: 'att-public', fileName: 'b.png', fileSize: 20, mimeType: 'image/png',
            downloadUrl: '/api/tickets/ticket-1/attachments/att-public',
        }]);
        expect(JSON.stringify(payload)).not.toContain('att-internal');
    });
});
