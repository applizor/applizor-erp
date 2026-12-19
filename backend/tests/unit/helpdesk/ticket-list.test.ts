import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { exportTickets, getTickets } from '@/controllers/ticket.controller';
import { REPORT_EXPORT_ROW_CAP } from '@/utils/report';

// D6-B3: ticket list pagination/search/sort + CSV export (§5.1).
// Envelope `{ data, total, page, pageSize }`; export same filters ke saath
// utils/report.ts helpers se CSV bhejta hai (cap + X-Export-Truncated).

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        ticket: { findMany: jest.fn(), count: jest.fn() },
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
    res.setHeader = jest.fn();
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const USER = { id: 'user-1', companyId: 'comp-1', roles: [] };
const req = (query: any = {}) => ({ user: USER, userId: USER.id, query } as any);

const ticketRow = (overrides: any = {}) => ({
    id: 'ticket-1',
    subject: 'Printer broken',
    category: 'General',
    priority: 'medium',
    status: 'open',
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-02T10:00:00Z'),
    resolvedAt: null,
    creator: { id: 'creator-1', firstName: 'Chirag', lastName: 'Mehta', email: 'chirag@x.com' },
    assignee: null,
    _count: { messages: 2 },
    ...overrides,
});

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (prisma.ticket.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.ticket.count as jest.Mock).mockResolvedValue(0);
});

// ---------------------------------------------------------------------------
// List: envelope, pagination, filters
// ---------------------------------------------------------------------------

describe('getTickets', () => {
    it('envelope { data, total, page, pageSize } deta hai aur default page/pageSize apply karta hai', async () => {
        const rows = [ticketRow()];
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue(rows);
        (prisma.ticket.count as jest.Mock).mockResolvedValue(25);
        const res = mockRes();

        await getTickets(req(), res);

        expect(prisma.ticket.findMany).toHaveBeenCalledWith(expect.objectContaining({
            skip: 0,
            take: 20,
            orderBy: { createdAt: 'desc' },
        }));
        expect(res.json).toHaveBeenCalledWith({ data: rows, total: 25, page: 1, pageSize: 20 });
    });

    it('saare filters parse karta hai: status in_progress normalize, priority, assignee, mine, q trim+cap, sort, pagination', async () => {
        const res = mockRes();

        await getTickets(req({
            status: 'in_progress',
            priority: 'high',
            assignedToId: 'user-9',
            mine: 'true',
            q: `  ${'a'.repeat(150)}  `,
            sort: 'updatedAt:asc',
            page: '2',
            pageSize: '5',
        }), res);

        const call = (prisma.ticket.findMany as jest.Mock).mock.calls[0][0];
        const filters = call.where.AND[0];
        expect(filters.status).toBe('in-progress');
        expect(filters.priority).toBe('high');
        expect(filters.assignedToId).toBe('user-9');
        expect(filters.OR).toEqual([{ createdById: 'user-1' }, { assignedToId: 'user-1' }]);
        expect(filters.subject).toEqual({ contains: 'a'.repeat(100), mode: 'insensitive' });
        expect(call.orderBy).toEqual({ updatedAt: 'asc' });
        expect(call.skip).toBe(5);
        expect(call.take).toBe(5);
    });

    it('status=all filter lagata nahi hai', async () => {
        const res = mockRes();

        await getTickets(req({ status: 'all' }), res);

        const filters = (prisma.ticket.findMany as jest.Mock).mock.calls[0][0].where.AND[0];
        expect(filters.status).toBeUndefined();
    });

    it('invalid sort default createdAt:desc par gir jata hai', async () => {
        const res = mockRes();

        await getTickets(req({ sort: 'bogus:sideways' }), res);

        expect(prisma.ticket.findMany).toHaveBeenCalledWith(expect.objectContaining({
            orderBy: { createdAt: 'desc' },
        }));
    });

    it.each([['page', '0'], ['page', 'abc'], ['pageSize', '101'], ['pageSize', '0']])(
        'invalid %s=%s → 400 Invalid page or pageSize',
        async (key, value) => {
            const res = mockRes();

            await getTickets(req({ [key]: value }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(res.json).toHaveBeenCalledWith({ error: 'Invalid page or pageSize' });
            expect(prisma.ticket.findMany).not.toHaveBeenCalled();
        }
    );

    it('read permission ke bina 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();

        await getTickets(req(), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.ticket.findMany).not.toHaveBeenCalled();
    });

    it('priority sort semantic order (urgent → low for desc) in-memory hota hai', async () => {
        const rows = [
            ticketRow({ id: 't-low', priority: 'low' }),
            ticketRow({ id: 't-urgent', priority: 'urgent' }),
            ticketRow({ id: 't-medium', priority: 'medium' }),
            ticketRow({ id: 't-high', priority: 'high' }),
        ];
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue(rows);
        const res = mockRes();

        await getTickets(req({ sort: 'priority' }), res);

        const call = (prisma.ticket.findMany as jest.Mock).mock.calls[0][0];
        expect(call.skip).toBeUndefined();
        expect(call.take).toBeUndefined();
        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.data.map((t: any) => t.id)).toEqual(['t-urgent', 't-high', 't-medium', 't-low']);
        expect(payload.total).toBe(4);
    });

    it('priority sort ke saath pagination slice hota hai', async () => {
        const rows = [
            ticketRow({ id: 't-low', priority: 'low' }),
            ticketRow({ id: 't-urgent', priority: 'urgent' }),
            ticketRow({ id: 't-high', priority: 'high' }),
        ];
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue(rows);
        const res = mockRes();

        await getTickets(req({ sort: 'priority', page: '2', pageSize: '2' }), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.data.map((t: any) => t.id)).toEqual(['t-low']);
        expect(payload.total).toBe(3);
    });

    it('slaState filter in-memory chalta hai (breached vs on_track)', async () => {
        const future = new Date(Date.now() + 3600_000).toISOString();
        const past = new Date(Date.now() - 3600_000).toISOString();
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([
            ticketRow({ id: 't-on-track', resolutionDueAt: future }),
            ticketRow({ id: 't-breached', resolutionDueAt: past }),
        ]);
        const res = mockRes();

        await getTickets(req({ slaState: 'breached' }), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.data.map((t: any) => t.id)).toEqual(['t-breached']);
        expect(payload.total).toBe(1);
    });
});

// ---------------------------------------------------------------------------
// Export: CSV via utils/report.ts helpers, cap + truncation header
// ---------------------------------------------------------------------------

describe('exportTickets', () => {
    it('CSV headers, BOM, values aur cap+1 fetch deta hai', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([
            ticketRow({
                assignee: { id: 'agent-1', firstName: 'Asha', lastName: 'Rao' },
                resolvedAt: new Date('2026-12-03T09:00:00Z'),
            }),
        ]);
        const res = mockRes();

        await exportTickets(req(), res);

        expect(prisma.ticket.findMany).toHaveBeenCalledWith(expect.objectContaining({
            take: REPORT_EXPORT_ROW_CAP + 1,
            orderBy: { createdAt: 'desc' },
        }));
        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('attachment; filename="tickets.csv"')
        );

        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv.startsWith('\uFEFF')).toBe(true);
        expect(csv).toContain('"id","subject","category","priority","status","source","assignee","creator","client","createdAt","resolvedAt","firstResponseDueAt","resolutionDueAt","slaState"');
        expect(csv).toContain('"ticket-1","Printer broken"');
        expect(csv).toContain('"Asha Rao"');
        expect(csv).toContain('"2026-12-03T09:00:00.000Z"');
        expect(csv).toContain('"none"'); // SLA columns abhi nahi → none
    });

    it('same filters export par bhi lagte hain', async () => {
        const res = mockRes();

        await exportTickets(req({ status: 'resolved', q: 'printer' }), res);

        const call = (prisma.ticket.findMany as jest.Mock).mock.calls[0][0];
        expect(call.where.AND[0]).toEqual(expect.objectContaining({
            status: 'resolved',
            subject: { contains: 'printer', mode: 'insensitive' },
        }));
    });

    it('cap se zyada rows par X-Export-Truncated header aur 5000 data rows', async () => {
        const rows = Array.from({ length: REPORT_EXPORT_ROW_CAP + 1 }, (_, i) =>
            ticketRow({ id: `ticket-${i}`, subject: `Subject ${i}` })
        );
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue(rows);
        const res = mockRes();

        await exportTickets(req(), res);

        expect(res.setHeader).toHaveBeenCalledWith('X-Export-Truncated', 'true');
        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        // 1 header line + 5000 data lines.
        expect(csv.split('\n')).toHaveLength(REPORT_EXPORT_ROW_CAP + 1);
    });

    it('cap ke andar truncation header nahi lagta', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([ticketRow()]);
        const res = mockRes();

        await exportTickets(req(), res);

        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', 'true');
    });

    it('CSV formula injection escape hota hai', async () => {
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([ticketRow({ subject: '=SUM(A1)' })]);
        const res = mockRes();

        await exportTickets(req(), res);

        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv).toContain(`"'=SUM(A1)"`);
    });

    it('read permission ke bina 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();

        await exportTickets(req(), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.send).not.toHaveBeenCalled();
    });

    it('slaState filter export me bhi in-memory apply hota hai', async () => {
        const past = new Date(Date.now() - 3600_000).toISOString();
        (prisma.ticket.findMany as jest.Mock).mockResolvedValue([
            ticketRow({ id: 't-ok', resolutionDueAt: new Date(Date.now() + 3600_000).toISOString() }),
            ticketRow({ id: 't-bad', resolutionDueAt: past }),
        ]);
        const res = mockRes();

        await exportTickets(req({ slaState: 'breached' }), res);

        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv).toContain('"t-bad"');
        expect(csv).not.toContain('"t-ok"');
    });
});
