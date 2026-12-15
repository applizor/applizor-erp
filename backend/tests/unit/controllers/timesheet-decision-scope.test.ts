import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { approveTimesheets, rejectTimesheets } from '@/controllers/timesheet.controller';

// PM-1 fix 1: `Timesheet.update` basic permission ko "global" nahi maana jata.
// Global sirf tab hai jab getPermissionScope(...).all ho; warna per-entry
// project manager/admin membership check hi lagta hai.
jest.mock('@/prisma/client', () => ({
    timesheet: { findMany: jest.fn(), updateMany: jest.fn() },
    projectMember: { findMany: jest.fn() },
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
const req = (body: any = {}) => ({
    params: {}, body, query: {},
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
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true });
    (prisma.timesheet.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([]);
});

describe('timesheet approve/reject global scope', () => {
    it('owned-scope user dusre employee ki timesheet approve nahi kar sakta (denied)', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([ts({ id: 'ts1', employeeId: 'emp-2' })]);

        const res = mockRes();
        await approveTimesheets(req({ ids: ['ts1'] }), res);

        expect(prisma.timesheet.updateMany).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ approved: [], denied: ['ts1'] }));
    });

    it('owned-scope user dusre employee ki timesheet reject nahi kar sakta (denied)', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([ts({ id: 'ts1', employeeId: 'emp-2' })]);

        const res = mockRes();
        await rejectTimesheets(req({ ids: ['ts1'], reason: 'wrong hours' }), res);

        expect(prisma.timesheet.updateMany).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ rejected: [], denied: ['ts1'] }));
    });

    it('owned-scope project manager apne project ki timesheet approve kar sakta hai', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([ts({ id: 'ts1', employeeId: 'emp-2', projectId: 'p1' })]);
        (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([{ projectId: 'p1' }]);

        const res = mockRes();
        await approveTimesheets(req({ ids: ['ts1'] }), res);

        expect(prisma.timesheet.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: { in: ['ts1'] }, status: 'submitted' }),
        }));
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ approved: ['ts1'] }));
    });

    it('all-scope user (global) dusre employee ki timesheet bina membership approve kar sakta hai', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: false });
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([ts({ id: 'ts1', employeeId: 'emp-2', projectId: 'p-other' })]);

        const res = mockRes();
        await approveTimesheets(req({ ids: ['ts1'] }), res);

        expect(prisma.projectMember.findMany).not.toHaveBeenCalled();
        expect(prisma.timesheet.updateMany).toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ approved: ['ts1'] }));
    });
});
