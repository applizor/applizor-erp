import prisma from '@/prisma/client';
import { getMyTaskAnalysis, normalizeTaskStatus } from '@/controllers/task.controller';

// PM-5a item 4: legacy 'completed' vs canonical 'done' status drift.

jest.mock('@/prisma/client', () => ({
    task: { findMany: jest.fn() },
    projectStatus: { findMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn().mockReturnValue(true),
        getPermissionScope: jest.fn(),
        isProjectManager: jest.fn().mockResolvedValue(false),
        checkProjectAccess: jest.fn().mockResolvedValue(true),
    },
}));
jest.mock('@/services/automation.service', () => ({ AutomationService: { evaluateRules: jest.fn() } }));
jest.mock('@/services/history.service', () => ({ HistoryService: {} }));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn(), handleMentions: jest.fn() } }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/teams.service', () => ({ TeamsService: {} }));
jest.mock('@/services/email.service', () => ({ notifyTaskAssigned: jest.fn() }));

const taskFixture = (overrides: Record<string, any>) => ({
    id: 't1',
    title: 'T',
    status: 'todo',
    priority: 'medium',
    dueDate: null,
    updatedAt: new Date('2026-05-01T00:00:00Z'),
    projectId: 'p1',
    project: { name: 'Alpha' },
    ...overrides,
});

const req = () => ({
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
    userId: 'u1',
} as any);

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

describe('PM-5a item 4: task status drift', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("normalizeTaskStatus 'completed' ko 'done' karta hai, baaki statuses unchanged", () => {
        expect(normalizeTaskStatus('completed')).toBe('done');
        expect(normalizeTaskStatus('done')).toBe('done');
        expect(normalizeTaskStatus('in-progress')).toBe('in-progress');
        expect(normalizeTaskStatus(undefined)).toBeUndefined();
    });

    it("analysis me 'done' aur legacy 'completed' dono completed count hote hain; overdue sirf open tasks", async () => {
        const past = new Date('2026-01-01T00:00:00Z');
        const future = new Date('2030-01-01T00:00:00Z');
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            taskFixture({ id: 't1', status: 'done', dueDate: past }),
            taskFixture({ id: 't2', status: 'completed', dueDate: past }),
            taskFixture({ id: 't3', status: 'todo', dueDate: past }),
            taskFixture({ id: 't4', status: 'todo', dueDate: future }),
            taskFixture({ id: 't5', status: 'in-progress', dueDate: null }),
        ]);

        const res = mockRes();
        await getMyTaskAnalysis(req(), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.stats.total).toBe(5);
        expect(payload.stats.completed).toBe(2);
        expect(payload.stats.overdue).toBe(1);
        expect(payload.stats.todo).toBe(2);
        expect(payload.stats.inProgress).toBe(1);
    });
});
