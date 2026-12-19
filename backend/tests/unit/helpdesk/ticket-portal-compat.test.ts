import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import {
    createTicket,
    exportTickets,
    getTicketById,
    getTickets,
} from '@/controllers/ticket.controller';

// D6-B7: portal ticket schema ke baad staff side compatible rahe -
// creator null ho sakta hai, client/clientMember serialize hote hain,
// message sender client/client_member bhi ho sakta hai.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        ticket: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn() },
        helpdeskSlaPolicy: { findUnique: jest.fn() },
        user: { findMany: jest.fn() },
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
const req = (overrides: any = {}) => ({ user: USER, params: {}, body: {}, query: {}, ...overrides } as any);

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: false, added: false });
    (prisma.ticket.count as jest.Mock).mockResolvedValue(0);
    (prisma.ticket.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.helpdeskSlaPolicy.findUnique as jest.Mock).mockResolvedValue(null);
});

describe('staff detail compatibility (creator null)', () => {
    it('portal ticket par creator null hota hai aur client/clientMember dikhte hain', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({
            id: 'ticket-1',
            companyId: 'comp-1',
            assignedToId: null,
            creator: null,
            client: { id: 'client-1', name: 'Acme Corp' },
            clientMember: { id: 'member-1', name: 'Rita' },
            attachments: [],
            messages: [],
        });
        const res = mockRes();

        await getTicketById(req({ params: { id: 'ticket-1' } }), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.creator).toBeNull();
        expect(payload.client).toEqual({ id: 'client-1', name: 'Acme Corp' });
        expect(payload.clientMember).toEqual({ id: 'member-1', name: 'Rita' });
    });

    it('message sender staff, client ya clientMember ho sakta hai (§5.5 shape)', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({
            id: 'ticket-1',
            companyId: 'comp-1',
            assignedToId: null,
            creator: null,
            client: { id: 'client-1', name: 'Acme Corp' },
            clientMember: null,
            attachments: [],
            messages: [
                {
                    id: 'm-client', isInternal: false, sender: null,
                    client: { id: 'client-1', name: 'Acme Corp' }, clientMember: null, attachments: [],
                },
                {
                    id: 'm-member', isInternal: false, sender: null,
                    client: null, clientMember: { id: 'member-1', name: 'Rita' }, attachments: [],
                },
                {
                    id: 'm-staff', isInternal: false,
                    sender: { id: 'user-1', firstName: 'Aarav', lastName: 'Sharma' }, client: null, clientMember: null, attachments: [],
                },
            ],
        });
        const res = mockRes();

        await getTicketById(req({ params: { id: 'ticket-1' } }), res);

        const [clientMessage, memberMessage, staffMessage] = (res.json as jest.Mock).mock.calls[0][0].messages;
        expect(clientMessage.clientSender).toEqual({ id: 'client-1', name: 'Acme Corp' });
        expect(clientMessage.client).toBeUndefined();
        expect(memberMessage.memberSender).toEqual({ id: 'member-1', name: 'Rita' });
        expect(staffMessage.sender).toEqual({ id: 'user-1', firstName: 'Aarav', lastName: 'Sharma' });
        expect(staffMessage.clientSender).toBeNull();
        expect(staffMessage.memberSender).toBeNull();
    });
});

describe('staff list/export compatibility', () => {
    it('list include me client/clientMember hai aur creator null safe hai', async () => {
        const rows = [{ id: 'ticket-1', creator: null, client: { id: 'client-1', name: 'Acme Corp' }, clientMember: null }];
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue(rows);
        const res = mockRes();

        await getTickets(req(), res);

        expect(prisma.ticket.findMany).toHaveBeenCalledWith(expect.objectContaining({
            include: expect.objectContaining({
                client: { select: { id: true, name: true } },
                clientMember: { select: { id: true, name: true } },
            }),
        }));
        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.data[0].creator).toBeNull();
        expect(payload.data[0].client).toEqual({ id: 'client-1', name: 'Acme Corp' });
    });

    it('CSV export portal ticket ka client name likhta hai aur creator null par crash nahi karta', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([{
            id: 'ticket-1',
            subject: 'Portal issue',
            category: 'General',
            priority: 'medium',
            status: 'open',
            source: 'portal',
            creator: null,
            assignee: null,
            client: { id: 'client-1', name: 'Acme Corp' },
            createdAt: new Date('2026-12-19T10:00:00Z'),
            resolvedAt: null,
        }]);
        const res = mockRes();

        await exportTickets(req(), res);

        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv).toContain('"Acme Corp"');
        expect(csv).toContain('"portal"');
    });

    it('staff create ab bhi createdById set karta hai (column ab nullable hai)', async () => {
        (prisma.ticket.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'ticket-1', ...data }));
        const res = mockRes();

        await createTicket(req({ body: { subject: 'Printer broken', description: 'Not printing' } }), res);

        const data = (prisma.ticket.create as jest.Mock).mock.calls[0][0].data;
        expect(data.createdById).toBe('user-1');
    });
});
