/**
 * Client Team in-app notifications (Phase 2.5).
 *
 * Covers:
 * - NotificationService.createNotification polymorphic recipient
 *   (user | client_member | client) + per-recipient socket room emit.
 * - socket room joins: `client:{id}` / `client_member:{id}` self-only
 *   (handshake actor ke hisaab se), staff `join-user` unchanged.
 * - Portal notification API self-scoping: prisma "where-honouring" mock hai,
 *   isliye dropped company/client/member filter shape-only test se nahi bachega.
 */
import prisma from '@/prisma/client';
import { getIO, handleJoinClient, handleJoinClientMember, handleJoinUser } from '@/socket';
import { NotificationService } from '@/services/notification.service';
import {
    getPortalNotifications,
    getPortalUnreadNotificationCount,
    markPortalNotificationRead,
    markAllPortalNotificationsRead,
} from '@/controllers/portal-notification.controller';
import { reviewPortalMilestone } from '@/controllers/portal.controller';
import { reviewDocument } from '@/controllers/document.controller';
import { PermissionService } from '@/services/permission.service';
import type { PortalActor } from '@/utils/portal-access';

jest.mock('@/prisma/client', () => ({
    notification: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
    },
    clientTeamMember: { findMany: jest.fn() },
    milestone: { findFirst: jest.fn(), update: jest.fn() },
    project: { findFirst: jest.fn(), findUnique: jest.fn() },
    projectMember: { findMany: jest.fn() },
    document: { findFirst: jest.fn(), update: jest.fn() },
}));

jest.mock('@/services/email.service', () => ({ notifyDocumentStatus: jest.fn() }));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn() } }));
jest.mock('@/services/document.service', () => ({ DocumentGenerationService: {} }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockEmit = jest.fn();
const mockTo = jest.fn();

jest.mock('@/socket', () => ({
    ...jest.requireActual('@/socket'),
    getIO: jest.fn(),
}));

// ─── Helpers ────────────────────────────────────────────────────────────────

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const jsonPayload = (res: any) => res.json.mock.calls[0][0];

const reqFor = (actor: PortalActor, extra: any = {}) =>
    ({
        portalActor: actor,
        clientId: actor.clientId,
        client: { id: actor.clientId, name: 'Acme', companyId: actor.companyId },
        headers: {},
        params: {},
        query: {},
        body: {},
        ...extra,
    } as any);

const mainClient: PortalActor = { actorType: 'client', clientId: 'client-1', companyId: 'co-1' };
const teamMember: PortalActor = {
    actorType: 'client_member',
    clientId: 'client-1',
    memberId: 'tm-1',
    companyId: 'co-1',
};

const makeSocket = (data: any) => ({ handshake: {}, data, join: jest.fn() });

// ─── Where-honouring prisma mock helpers ───────────────────────────────────

const scalarMatch = (value: any, cond: any): boolean => {
    if (cond === undefined) return true;
    if (cond === null) return value === null || value === undefined;
    if (typeof cond !== 'object') return value === cond;
    if (cond.equals !== undefined) {
        const a = String(value ?? '');
        const b = String(cond.equals);
        return cond.mode === 'insensitive' ? a.toLowerCase() === b.toLowerCase() : a === b;
    }
    if (Array.isArray(cond.in)) return cond.in.includes(value);
    if (Array.isArray(cond.notIn)) return !cond.notIn.includes(value);
    if (cond.not !== undefined) return value !== cond.not;
    return true;
};

const matchesWhere = (row: any, where: any = {}): boolean => {
    for (const key of Object.keys(where)) {
        const cond = where[key];
        if (key === 'OR') {
            if (!cond.some((branch: any) => matchesWhere(row, branch))) return false;
            continue;
        }
        if (key === 'AND') {
            const branches = Array.isArray(cond) ? cond : [cond];
            if (!branches.every((branch: any) => matchesWhere(row, branch))) return false;
            continue;
        }
        const value = row?.[key];
        if (value && typeof value === 'object' && !(value instanceof Date) && cond && typeof cond === 'object') {
            if (!matchesWhere(value, cond)) return false;
            continue;
        }
        if (!scalarMatch(value, cond)) return false;
    }
    return true;
};

const applyOrderBy = (rows: any[], orderBy: any) => {
    if (!orderBy) return rows;
    const keys = Object.keys(orderBy);
    return [...rows].sort((a, b) => {
        for (const key of keys) {
            const dir = orderBy[key] === 'desc' ? -1 : 1;
            const av = a[key] instanceof Date ? a[key].getTime() : a[key];
            const bv = b[key] instanceof Date ? b[key].getTime() : b[key];
            if (av < bv) return -1 * dir;
            if (av > bv) return 1 * dir;
        }
        return 0;
    });
};

// ─── Notification fixtures ─────────────────────────────────────────────────

const baseNotification = (over: any) => ({
    userId: null,
    clientId: null,
    clientTeamMemberId: null,
    type: 'info',
    link: null,
    isRead: false,
    ...over,
});

const makeNotificationRows = () => [
    baseNotification({
        id: 'n-c1',
        companyId: 'co-1',
        recipientType: 'client',
        clientId: 'client-1',
        title: 'Client 1 unread',
        createdAt: new Date('2026-12-17T07:00:00Z'),
    }),
    baseNotification({
        id: 'n-c1-read',
        companyId: 'co-1',
        recipientType: 'client',
        clientId: 'client-1',
        title: 'Client 1 read',
        isRead: true,
        createdAt: new Date('2026-12-17T06:00:00Z'),
    }),
    baseNotification({
        id: 'n-m1',
        companyId: 'co-1',
        recipientType: 'client_member',
        clientTeamMemberId: 'tm-1',
        title: 'Member 1',
        createdAt: new Date('2026-12-17T05:00:00Z'),
    }),
    baseNotification({
        id: 'n-m2',
        companyId: 'co-1',
        recipientType: 'client_member',
        clientTeamMemberId: 'tm-2',
        title: 'Member 2',
        createdAt: new Date('2026-12-17T04:00:00Z'),
    }),
    baseNotification({
        id: 'n-c2',
        companyId: 'co-1',
        recipientType: 'client',
        clientId: 'client-2',
        title: 'Client 2',
        createdAt: new Date('2026-12-17T03:00:00Z'),
    }),
    baseNotification({
        id: 'n-staff',
        companyId: 'co-1',
        recipientType: 'user',
        userId: 'u-1',
        title: 'Staff user',
        createdAt: new Date('2026-12-17T02:00:00Z'),
    }),
    baseNotification({
        id: 'n-other-co',
        companyId: 'co-2',
        recipientType: 'client',
        clientId: 'client-1',
        title: 'Same client id, other company',
        createdAt: new Date('2026-12-17T01:00:00Z'),
    }),
];

let notificationRows: any[];

beforeEach(() => {
    notificationRows = makeNotificationRows();

    mockTo.mockReturnValue({ emit: mockEmit });
    (getIO as jest.Mock).mockReturnValue({ to: mockTo });

    (prisma.notification.create as jest.Mock).mockImplementation(async ({ data }: any) => ({
        id: `n-${data.recipientType}`,
        isRead: false,
        createdAt: new Date('2026-12-17T10:00:00Z'),
        ...data,
    }));

    (prisma.notification.findMany as jest.Mock).mockImplementation(async ({ where, orderBy, take }: any) => {
        const rows = applyOrderBy(notificationRows.filter((row) => matchesWhere(row, where)), orderBy);
        return take ? rows.slice(0, take) : rows;
    });
    (prisma.notification.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        notificationRows.find((row) => matchesWhere(row, where)) ?? null,
    );
    (prisma.notification.count as jest.Mock).mockImplementation(async ({ where }: any) =>
        notificationRows.filter((row) => matchesWhere(row, where)).length,
    );
    (prisma.notification.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
        const row = notificationRows.find((r) => r.id === where.id);
        if (!row) throw new Error('record not found');
        Object.assign(row, data);
        return row;
    });
    (prisma.notification.updateMany as jest.Mock).mockImplementation(async ({ where, data }: any) => {
        let count = 0;
        for (const row of notificationRows) {
            if (matchesWhere(row, where)) {
                Object.assign(row, data);
                count += 1;
            }
        }
        return { count };
    });

    // Emitter fixtures (milestone review / document status).
    (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.project.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.milestone.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.milestone.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'ms-1', ...data }));
    (prisma.document.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.document.update as jest.Mock).mockResolvedValue(null);
    (prisma.clientTeamMember.findMany as jest.Mock).mockResolvedValue([]);
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
});

// ─── 1. NotificationService polymorphic recipient ─────────────────────────

describe('NotificationService.createNotification polymorphic recipient', () => {
    it('userId => recipientType user, row + `user:{id}` room', async () => {
        const created = await NotificationService.createNotification({
            companyId: 'co-1',
            userId: 'u-1',
            title: 'Task assigned',
            message: 'You got a task',
        });

        expect(prisma.notification.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'co-1',
                userId: 'u-1',
                clientTeamMemberId: null,
                clientId: null,
                recipientType: 'user',
            }),
        });
        expect(mockTo).toHaveBeenCalledWith('user:u-1');
        expect(mockEmit).toHaveBeenCalledWith('notification', expect.objectContaining({ id: expect.any(String) }));
        expect(created).not.toBeNull();
    });

    it('clientTeamMemberId => recipientType client_member, row + `client_member:{id}` room', async () => {
        await NotificationService.createNotification({
            companyId: 'co-1',
            clientTeamMemberId: 'tm-1',
            title: 'Task assigned',
            message: 'You got a task',
        });

        expect(prisma.notification.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                userId: null,
                clientTeamMemberId: 'tm-1',
                clientId: null,
                recipientType: 'client_member',
            }),
        });
        expect(mockTo).toHaveBeenCalledWith('client_member:tm-1');
        expect(mockEmit).toHaveBeenCalledWith('notification', expect.any(Object));
    });

    it('clientId => recipientType client, row + `client:{id}` room', async () => {
        await NotificationService.createNotification({
            companyId: 'co-1',
            clientId: 'client-1',
            title: 'Document approved',
            message: 'Your document was approved',
        });

        expect(prisma.notification.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                userId: null,
                clientTeamMemberId: null,
                clientId: 'client-1',
                recipientType: 'client',
            }),
        });
        expect(mockTo).toHaveBeenCalledWith('client:client-1');
    });

    it('userId wins when multiple recipient ids are passed', async () => {
        await NotificationService.createNotification({
            companyId: 'co-1',
            userId: 'u-1',
            clientTeamMemberId: 'tm-1',
            clientId: 'client-1',
            title: 'T',
            message: 'M',
        });

        expect(prisma.notification.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                userId: 'u-1',
                clientTeamMemberId: null,
                clientId: null,
                recipientType: 'user',
            }),
        });
        expect(mockTo).toHaveBeenCalledWith('user:u-1');
    });

    it('no recipient => no row, no emit, returns null', async () => {
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        const created = await NotificationService.createNotification({
            companyId: 'co-1',
            title: 'T',
            message: 'M',
        } as any);

        expect(created).toBeNull();
        expect(prisma.notification.create).not.toHaveBeenCalled();
        expect(mockTo).not.toHaveBeenCalled();
        errorSpy.mockRestore();
    });
});

// ─── 2. Socket room authorization ─────────────────────────────────────────

describe('socket client/member rooms are self-only', () => {
    it('main client joins only its own `client:` room', () => {
        const socket = makeSocket({ actorType: 'client', clientId: 'client-1', companyId: 'co-1' });
        const ack = jest.fn();

        expect(handleJoinClient(socket, 'client-1', ack)).toBe(true);
        expect(handleJoinClient(socket, 'client-2', ack)).toBe(false);

        expect(socket.join).toHaveBeenCalledWith('client:client-1');
        expect(socket.join).not.toHaveBeenCalledWith('client:client-2');
        expect(ack).toHaveBeenCalledWith({ error: 'Not allowed' });
    });

    it('member joins only its own `client_member:` room', () => {
        const socket = makeSocket({ actorType: 'client_member', memberId: 'tm-1', clientId: 'client-1', companyId: 'co-1' });
        const ack = jest.fn();

        expect(handleJoinClientMember(socket, 'tm-1', ack)).toBe(true);
        expect(handleJoinClientMember(socket, 'tm-2', ack)).toBe(false);

        expect(socket.join).toHaveBeenCalledWith('client_member:tm-1');
        expect(socket.join).not.toHaveBeenCalledWith('client_member:tm-2');
        expect(ack).toHaveBeenCalledWith({ error: 'Not allowed' });
    });

    it('member cannot join the parent client room or another member room', () => {
        const socket = makeSocket({ actorType: 'client_member', memberId: 'tm-1', clientId: 'client-1', companyId: 'co-1' });

        expect(handleJoinClient(socket, 'client-1')).toBe(false);
        expect(handleJoinClientMember(socket, 'tm-2')).toBe(false);
        expect(socket.join).not.toHaveBeenCalled();
    });

    it('main client cannot join member rooms', () => {
        const socket = makeSocket({ actorType: 'client', clientId: 'client-1', companyId: 'co-1' });

        expect(handleJoinClientMember(socket, 'tm-1')).toBe(false);
        expect(socket.join).not.toHaveBeenCalled();
    });

    it('staff join-user stays self-only and staff cannot join client rooms', () => {
        const socket = makeSocket({ actorType: 'staff', userId: 'u-1', companyId: 'co-1' });

        expect(handleJoinUser(socket, 'u-1')).toBe(true);
        expect(handleJoinUser(socket, 'u-2')).toBe(false);
        expect(handleJoinClient(socket, 'client-1')).toBe(false);
        expect(handleJoinClientMember(socket, 'tm-1')).toBe(false);

        expect(socket.join).toHaveBeenCalledWith('user:u-1');
        expect(socket.join).toHaveBeenCalledTimes(1);
    });
});

// ─── 3. Portal notification API ───────────────────────────────────────────

describe('portal notification API', () => {
    it('main client list: sirf apne client rows (dusre client/member/staff/company ke nahi)', async () => {
        const res = mockRes();
        await getPortalNotifications(reqFor(mainClient), res);

        const ids = jsonPayload(res).data.map((n: any) => n.id);
        expect(ids).toEqual(['n-c1', 'n-c1-read']);
        expect(jsonPayload(res).unreadCount).toBe(1);
    });

    it('member list: sirf apne member rows, parent client ke rows nahi', async () => {
        const res = mockRes();
        await getPortalNotifications(reqFor(teamMember), res);

        expect(jsonPayload(res).data.map((n: any) => n.id)).toEqual(['n-m1']);
        expect(jsonPayload(res).unreadCount).toBe(1);
    });

    it('list is company-scoped (same clientId in another company never leaks)', async () => {
        const res = mockRes();
        await getPortalNotifications(reqFor(mainClient), res);

        expect(jsonPayload(res).data.map((n: any) => n.id)).not.toContain('n-other-co');
    });

    it('unread count is self + company scoped', async () => {
        const clientRes = mockRes();
        await getPortalUnreadNotificationCount(reqFor(mainClient), clientRes);
        expect(jsonPayload(clientRes)).toEqual({ count: 1 });

        const memberRes = mockRes();
        await getPortalUnreadNotificationCount(reqFor(teamMember), memberRes);
        expect(jsonPayload(memberRes)).toEqual({ count: 1 });
    });

    it('mark read: apni row update hoti hai', async () => {
        const res = mockRes();
        await markPortalNotificationRead(reqFor(teamMember, { params: { id: 'n-m1' } }), res);

        expect(prisma.notification.update).toHaveBeenCalledWith({ where: { id: 'n-m1' }, data: { isRead: true } });
        expect(notificationRows.find((n) => n.id === 'n-m1')!.isRead).toBe(true);
        expect(jsonPayload(res).isRead).toBe(true);
    });

    it('mark read: dusre member/client/company ki row => 404, no update', async () => {
        const foreignMember = mockRes();
        await markPortalNotificationRead(reqFor(teamMember, { params: { id: 'n-m2' } }), foreignMember);
        expect(foreignMember.status).toHaveBeenCalledWith(404);

        const foreignClient = mockRes();
        await markPortalNotificationRead(reqFor(mainClient, { params: { id: 'n-m2' } }), foreignClient);
        expect(foreignClient.status).toHaveBeenCalledWith(404);

        const otherCompany = mockRes();
        await markPortalNotificationRead(reqFor(mainClient, { params: { id: 'n-other-co' } }), otherCompany);
        expect(otherCompany.status).toHaveBeenCalledWith(404);

        expect(prisma.notification.update).not.toHaveBeenCalled();
    });

    it('mark-all-read: sirf apni unread rows', async () => {
        const res = mockRes();
        await markAllPortalNotificationsRead(reqFor(mainClient), res);

        expect(prisma.notification.updateMany).toHaveBeenCalledWith({
            where: expect.objectContaining({
                companyId: 'co-1',
                recipientType: 'client',
                clientId: 'client-1',
                isRead: false,
            }),
            data: { isRead: true },
        });
        expect(jsonPayload(res)).toEqual({ success: true, count: 1 });

        expect(notificationRows.find((n) => n.id === 'n-c1')!.isRead).toBe(true);
        expect(notificationRows.find((n) => n.id === 'n-m1')!.isRead).toBe(false);
        expect(notificationRows.find((n) => n.id === 'n-c2')!.isRead).toBe(false);
        expect(notificationRows.find((n) => n.id === 'n-other-co')!.isRead).toBe(false);
    });

    it('invalid limit => 400', async () => {
        const res = mockRes();
        await getPortalNotifications(reqFor(mainClient, { query: { limit: 'abc' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.notification.findMany).not.toHaveBeenCalled();
    });
});

// ─── 4. Emitter paths (Phase 2.5) ──────────────────────────────────────────

describe('client/member notification emitters', () => {
    it('member milestone review => main client ko client-room notification', async () => {
        (prisma.milestone.findFirst as jest.Mock).mockResolvedValue({
            id: 'ms-1',
            projectId: 'p-1',
            title: 'Phase 1',
            description: null,
            status: 'pending',
            project: { id: 'p-1', name: 'Portal Redesign', companyId: 'co-1' },
        });
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            id: 'p-1',
            companyId: 'co-1',
            clientMembers: [{ id: 'pcm-1', canReviewMilestones: true }],
        });

        const res = mockRes();
        await reviewPortalMilestone(
            reqFor(teamMember, {
                params: { id: 'ms-1' },
                body: { action: 'approve' },
                clientTeamMember: { id: 'tm-1', name: 'Mia Member' },
            }),
            res,
        );

        expect(res.status).not.toHaveBeenCalled();
        expect(prisma.notification.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'co-1',
                recipientType: 'client',
                clientId: 'client-1',
                title: 'Milestone Approved',
                message: expect.stringContaining('Mia Member'),
            }),
        });
        expect(mockTo).toHaveBeenCalledWith('client:client-1');
    });

    it('main client milestone review => no self client notification', async () => {
        (prisma.milestone.findFirst as jest.Mock).mockResolvedValue({
            id: 'ms-1',
            projectId: 'p-1',
            title: 'Phase 1',
            description: null,
            status: 'pending',
            project: { id: 'p-1', name: 'Portal Redesign', companyId: 'co-1' },
        });
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p-1', companyId: 'co-1' });

        const res = mockRes();
        await reviewPortalMilestone(
            reqFor(mainClient, { params: { id: 'ms-1' }, body: { action: 'approve' } }),
            res,
        );

        expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('document status change => main client + active members notified', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue({ id: 'd-1', companyId: 'co-1', clientId: 'client-1' });
        (prisma.document.update as jest.Mock).mockResolvedValue({
            id: 'd-1',
            name: 'PAN Card',
            companyId: 'co-1',
            clientId: 'client-1',
            status: 'approved',
            employee: null,
            client: { id: 'client-1', companyId: 'co-1', email: 'admin@acme.com' },
        });
        (prisma.clientTeamMember.findMany as jest.Mock).mockResolvedValue([{ id: 'tm-1' }, { id: 'tm-2' }]);

        const res = mockRes();
        await reviewDocument(
            { user: { id: 'u-1', companyId: 'co-1' }, params: { id: 'd-1' }, body: { status: 'approved' } } as any,
            res,
        );

        expect(prisma.notification.create).toHaveBeenCalledTimes(3);
        expect(prisma.notification.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ recipientType: 'client', clientId: 'client-1', companyId: 'co-1' }),
        });
        expect(prisma.notification.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ recipientType: 'client_member', clientTeamMemberId: 'tm-1' }),
        });
        expect(prisma.notification.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ recipientType: 'client_member', clientTeamMemberId: 'tm-2' }),
        });
        expect(mockTo).toHaveBeenCalledWith('client:client-1');
        expect(mockTo).toHaveBeenCalledWith('client_member:tm-1');
        expect(res.json).toHaveBeenCalled();
    });
});
