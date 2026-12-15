import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { NotificationService } from '@/services/notification.service';
import { approveTimesheets, rejectTimesheets, startTimer, resumeTimer } from '@/controllers/timesheet.controller';

// Flow-fix batch: per-entry approval results, batched membership checks,
// status-guarded updates, self-approval ban, timer start race.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    activeTimer: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), create: jest.fn(), delete: jest.fn() },
    timesheet: { findMany: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
    projectMember: { findMany: jest.fn(), findUnique: jest.fn() },
    employee: { findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), createNotification: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (params: any = {}, body: any = {}) => ({
    params, body, query: {},
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-caller' }, roles: [] },
    ip: '127.0.0.1', headers: {},
} as any);

const ts = (over: any = {}) => ({
    id: 'ts1', companyId: 'comp-1', employeeId: 'emp-2', projectId: 'p1',
    taskId: null, status: 'submitted', hours: 2, ...over,
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
    (prisma.timesheet.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([]);
});

describe('timesheet approve/reject results', () => {
    it('approve: self-approval denied hota hai (updateMany nahi chalta) aur result me denied aata hai', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([ts({ id: 'ts-self', employeeId: 'emp-caller' })]);

        const res = mockRes();
        await approveTimesheets(req({}, { ids: ['ts-self'] }), res);

        expect(prisma.timesheet.updateMany).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ approved: [], denied: ['ts-self'], ignored: [] }));
    });

    it('approve: updateMany status:submitted condition use karta hai', async () => {
        // PM-1: global approval sirf scope.all par (basic permission kaafi nahi)
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([ts({ id: 'ts1' })]);

        const res = mockRes();
        await approveTimesheets(req({}, { ids: ['ts1'] }), res);

        expect(prisma.timesheet.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: { in: ['ts1'] }, status: 'submitted' }),
            data: expect.objectContaining({ status: 'approved' }),
        }));
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ approved: ['ts1'] }));
    });

    it('approve: non-manager membership checks ek hi findMany se hoti hain (N+1 band)', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([
            ts({ id: 'ts1', employeeId: 'emp-2', projectId: 'p1' }),
            ts({ id: 'ts2', employeeId: 'emp-3', projectId: 'p1' }),
        ]);
        (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([{ projectId: 'p1' }]);

        const res = mockRes();
        await approveTimesheets(req({}, { ids: ['ts1', 'ts2'] }), res);

        expect(prisma.projectMember.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.projectMember.findUnique).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ approved: ['ts1', 'ts2'] }));
    });

    it('approve: already-approved entry ignored hoti hai (silent 404 nahi)', async () => {
        const all = [ts({ id: 'ts3', status: 'approved' })];
        (prisma.timesheet.findMany as jest.Mock).mockImplementation(async ({ where }: any) =>
            all.filter(t => !where.status || t.status === where.status));

        const res = mockRes();
        await approveTimesheets(req({}, { ids: ['ts3'] }), res);

        expect(prisma.timesheet.updateMany).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ approved: [], denied: [], ignored: ['ts3'] }));
    });

    it('reject: self-approval denied aur status guard', async () => {
        // PM-1: global reject sirf scope.all par
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([
            ts({ id: 'ts-self', employeeId: 'emp-caller' }),
            ts({ id: 'ts-ok', employeeId: 'emp-2' }),
        ]);

        const res = mockRes();
        await rejectTimesheets(req({}, { ids: ['ts-self', 'ts-ok'], reason: 'wrong hours' }), res);

        expect(prisma.timesheet.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: { in: ['ts-ok'] }, status: 'submitted' }),
            data: expect.objectContaining({ status: 'rejected', rejectionReason: 'wrong hours' }),
        }));
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.denied).toEqual(['ts-self']);
        expect(body.rejected).toEqual(['ts-ok']);
    });

    it('approve/reject project socket event emit karte hain', async () => {
        // PM-1: global approval sirf scope.all par
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([ts({ id: 'ts1' })]);
        const res = mockRes();
        await approveTimesheets(req({}, { ids: ['ts1'] }), res);

        expect(NotificationService.emitProjectUpdate).toHaveBeenCalledWith(
            'p1', 'TIMESHEET_APPROVED', expect.objectContaining({ ids: ['ts1'] }), 'comp-1'
        );
    });
});

describe('startTimer concurrency', () => {
    it('concurrent create race (P2002) par 200 + existing running timer, 500 nahi', async () => {
        const winner = {
            id: 't-winner', employeeId: 'emp-caller', companyId: 'comp-1', projectId: 'p1',
            taskId: 'tk1', isPaused: false, accumulatedTime: 0, startTime: new Date(),
        };
        const tx = {
            $executeRaw: jest.fn().mockResolvedValue(0),
            activeTimer: {
                findMany: jest.fn().mockResolvedValue([]),
                findFirst: jest.fn().mockResolvedValue(null), // sirf existing-timer lookup
                create: jest.fn().mockRejectedValue({ code: 'P2002' }),
                update: jest.fn(),
            },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
        // P2002 outer catch me winner ko outer client se re-read karta hai (aborted tx me nahi)
        (prisma.activeTimer.findFirst as jest.Mock).mockResolvedValue(winner);

        const res = mockRes();
        await startTimer(req({}, { projectId: 'p1', taskId: 'tk1' }), res);

        expect(tx.$executeRaw).toHaveBeenCalled();
        expect(tx.activeTimer.findFirst).toHaveBeenCalledTimes(1); // aborted-tx path mock nahi
        expect(prisma.activeTimer.findFirst).toHaveBeenCalledWith({ where: { employeeId: 'emp-caller', isPaused: false } });
        expect(res.status).toHaveBeenCalledWith(200);
        expect((res.json as jest.Mock).mock.calls[0][0]).toEqual(expect.objectContaining({ id: 't-winner' }));
    });

    it('resumeTimer bhi per-employee advisory lock leta hai (resume-vs-start race)', async () => {
        (prisma.activeTimer.findFirst as jest.Mock).mockResolvedValue({
            id: 't-mine', employeeId: 'emp-caller', companyId: 'comp-1', projectId: 'p1',
            taskId: 'tk1', isPaused: true, accumulatedTime: 600, startTime: new Date(Date.now() - 3600 * 1000),
        });
        const tx = {
            $executeRaw: jest.fn().mockResolvedValue(0),
            activeTimer: {
                findMany: jest.fn().mockResolvedValue([]),
                update: jest.fn().mockResolvedValue({ id: 't-mine', isPaused: false }),
            },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await resumeTimer(req({ id: 't-mine' }), res);

        expect(tx.$executeRaw).toHaveBeenCalled();
        expect(tx.activeTimer.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 't-mine' }, data: expect.objectContaining({ isPaused: false }),
        }));
        expect((res.json as jest.Mock).mock.calls[0][0]).toEqual(expect.objectContaining({ id: 't-mine' }));
    });
});
