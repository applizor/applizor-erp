import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { pauseTimer, resumeTimer, stopTimer } from '@/controllers/timesheet.controller';
import { getComments, addComment } from '@/controllers/task.controller';

// T4b (Phase A): timer ownership + resume accumulation + task comment scope/parent validation.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    activeTimer: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn(), delete: jest.fn() },
    timesheet: { create: jest.fn() },
    employee: { findUnique: jest.fn() },
    task: { findFirst: jest.fn(), findUnique: jest.fn() },
    taskComment: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), findMany: jest.fn() },
    taskHistory: { findMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), handleMentions: jest.fn(), createNotification: jest.fn() },
}));
jest.mock('@/services/automation.service', () => ({ AutomationService: { evaluateRules: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const staffReq = (params: any, body: any = {}) => ({
    params, body, query: {},
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-caller' }, roles: [] },
    ip: '127.0.0.1', headers: {},
} as any);

const OTHER_TIMER = {
    id: 't-other', employeeId: 'emp-other', companyId: 'comp-1', projectId: 'p1', taskId: 'tk1',
    isPaused: false, accumulatedTime: 0, startTime: new Date(),
    task: { title: 'Task' }, project: { name: 'P', isBillable: true },
};

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
    (prisma.activeTimer.update as jest.Mock).mockResolvedValue({ ...OTHER_TIMER });
    (prisma.activeTimer.findMany as jest.Mock).mockResolvedValue([]);
});

describe('timer ownership (T4b)', () => {
    it('dusre employee ka timer pause par 403', async () => {
        (prisma.activeTimer.findFirst as jest.Mock).mockResolvedValue({ ...OTHER_TIMER });
        const res = mockRes();
        await pauseTimer(staffReq({ id: 't-other' }), res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.activeTimer.update).not.toHaveBeenCalled();
    });

    it('dusre employee ka timer resume par 403', async () => {
        (prisma.activeTimer.findFirst as jest.Mock).mockResolvedValue({ ...OTHER_TIMER, isPaused: true });
        const res = mockRes();
        await resumeTimer(staffReq({ id: 't-other' }), res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.activeTimer.update).not.toHaveBeenCalled();
    });

    it('resume par dusre running timers ke seconds accumulate hote hain (kho nahi jate)', async () => {
        const hourAgo = new Date(Date.now() - 3600 * 1000);
        (prisma.activeTimer.findFirst as jest.Mock).mockResolvedValue({
            id: 't-mine', employeeId: 'emp-caller', companyId: 'comp-1', projectId: 'p1', taskId: 'tk1',
            isPaused: true, accumulatedTime: 600, startTime: hourAgo,
        });
        (prisma.activeTimer.findMany as jest.Mock).mockResolvedValue([
            { id: 't-run', employeeId: 'emp-caller', companyId: 'comp-1', projectId: 'p1', taskId: 'tk2', isPaused: false, accumulatedTime: 100, startTime: hourAgo },
        ]);
        (prisma.activeTimer.update as jest.Mock).mockResolvedValue({ id: 't-mine' });
        // resumeTimer ab advisory lock ke andar chalta hai
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb({
            $executeRaw: jest.fn().mockResolvedValue(0),
            activeTimer: { findMany: prisma.activeTimer.findMany, update: prisma.activeTimer.update },
        }));
        const res = mockRes();
        await resumeTimer(staffReq({ id: 't-mine' }), res);
        const pauseCall = (prisma.activeTimer.update as jest.Mock).mock.calls.find((c: any[]) => c[0]?.where?.id === 't-run');
        expect(pauseCall).toBeDefined();
        expect(pauseCall[0].data.isPaused).toBe(true);
        expect(pauseCall[0].data.accumulatedTime).toBeGreaterThanOrEqual(3600);
    });

    it('dusre employee ka timer stop par 403, timesheet nahi banti', async () => {
        (prisma.activeTimer.findFirst as jest.Mock).mockResolvedValue({ ...OTHER_TIMER });
        const res = mockRes();
        await stopTimer(staffReq({ id: 't-other' }), res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.timesheet.create).not.toHaveBeenCalled();
    });
});

describe('task comment scope (T4b)', () => {
    const taskRow = (members: any[] = []) => ({
        id: 'tk1', projectId: 'p1', createdById: 'u-other', assignedToId: null,
        project: { companyId: 'comp-1', members },
        assignees: [], watchers: [], creator: { companyId: 'comp-1' },
    });

    it('getComments: non-member same-company user ko 404', async () => {
        (prisma.task.findFirst as jest.Mock).mockImplementation(async ({ where, include }: any) => {
            if (include) return taskRow([]); // naya visibility helper full task mangta hai
            return { id: 'tk1' }; // purana taskExists check
        });
        (prisma.taskComment.findMany as jest.Mock).mockResolvedValue([]);
        const res = mockRes();
        await getComments(staffReq({ id: 'tk1' }), res);
        expect(res.status).toHaveBeenCalledWith(404);
    });

    it('addComment: dusre task ka parentId par 400, comment create nahi hota', async () => {
        (prisma.task.findFirst as jest.Mock).mockImplementation(async ({ where, include }: any) => {
            if (include) return taskRow([{ employeeId: 'emp-caller' }]);
            return { id: 'tk1' };
        });
        const foreignParent = { id: 'c-other', taskId: 'tk-other', parentId: null };
        (prisma.taskComment.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
            where.taskId === 'tk1' ? null : foreignParent);
        (prisma.taskComment.findUnique as jest.Mock).mockResolvedValue(foreignParent);
        const res = mockRes();
        await addComment(staffReq({ id: 'tk1' }, { content: 'hi', parentId: 'c-other' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.taskComment.create).not.toHaveBeenCalled();
    });
});
