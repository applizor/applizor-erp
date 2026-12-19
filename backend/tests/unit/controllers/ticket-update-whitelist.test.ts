import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { updateTicket } from '@/controllers/ticket.controller';

// PM-5b item 6: updateTicket mass-assignment band. Sirf whitelisted fields update
// hote hain; assignedToId same company ka user hona chahiye.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        ticket: { findFirst: jest.fn(), update: jest.fn() },
        user: { findFirst: jest.fn() },
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getScopedWhereClause: jest.fn() },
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

const req = (body: any) => ({
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    userId: 'user-1',
    params: { id: 'ticket-1' },
    body,
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1', companyId: 'comp-1' });
    (prisma.ticket.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'ticket-1', ...data }));
    (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: 'user-2' });
});

describe('updateTicket whitelist (PM-5b item 6)', () => {
    it('companyId/createdById jaise fields ignore hote hain, sirf whitelist update hoti hai', async () => {
        const res = mockRes();
        await updateTicket(req({
            subject: 'New subject',
            companyId: 'evil-company',
            createdById: 'evil-user',
            id: 'evil-id',
        }), res);

        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: { subject: 'New subject' },
        });
    });

    it('saare allowed fields pass hote hain (assignee company-scoped)', async () => {
        const res = mockRes();
        await updateTicket(req({
            subject: 'S',
            description: 'D',
            priority: 'high',
            status: 'closed',
            category: 'Billing',
            assignedToId: 'user-2',
        }), res);

        expect(prisma.user.findFirst).toHaveBeenCalledWith({
            where: { id: 'user-2', companyId: 'comp-1' },
            select: { id: true },
        });
        expect(prisma.ticket.update).toHaveBeenCalledWith({
            where: { id: 'ticket-1' },
            data: {
                subject: 'S',
                description: 'D',
                priority: 'high',
                status: 'closed',
                category: 'Billing',
                assignedToId: 'user-2',
                // D6-B2: close par resolvedAt lifecycle set hota hai.
                resolvedAt: expect.any(Date),
            },
        });
    });

    it('foreign company ka assignee 400 aur koi update nahi', async () => {
        (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await updateTicket(req({ assignedToId: 'user-foreign' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.ticket.update).not.toHaveBeenCalled();
    });

    it('unknown fields alone bheje jayein to koi update nahi', async () => {
        const res = mockRes();
        await updateTicket(req({ companyId: 'evil-company' }), res);

        expect(prisma.ticket.update).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 'ticket-1' }));
    });
});
