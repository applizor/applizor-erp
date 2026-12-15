import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getProjectAccess } from '@/utils/portal-access';
import { getPortalTasks } from '@/controllers/portal.task.controller';
import { getProjectNotes } from '@/controllers/project.controller';
import { getTaskHistory, getMyTaskAnalysis } from '@/controllers/task.controller';

// P3b item 5: unbounded list caps (additive `?limit`, response shape unchanged).
jest.mock('@/prisma/client', () => ({
    task: { findMany: jest.fn(), findFirst: jest.fn() },
    taskHistory: { findMany: jest.fn() },
    project: { findFirst: jest.fn() },
    projectStatus: { findMany: jest.fn() },
    projectNote: { findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn().mockReturnValue(true),
        getPermissionScope: jest.fn(),
        isProjectManager: jest.fn().mockResolvedValue(false),
        checkProjectAccess: jest.fn().mockResolvedValue(true),
    },
}));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn(), handleMentions: jest.fn() } }));
jest.mock('@/services/automation.service', () => ({ AutomationService: { evaluateRules: jest.fn() } }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/email.service', () => ({ sendClientMemberTaskAssigned: jest.fn() }));
jest.mock('@/utils/portal-access', () => ({ getProjectAccess: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    return res;
};

const staffReq = (params: any = {}, query: any = {}) => ({
    params, query, body: {},
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
} as any);

const clientReq = (query: any = {}) => ({
    query, params: {}, body: {},
    portalActor: { actorType: 'client', clientId: 'c1' },
    client: { id: 'c1', companyId: 'comp-1' },
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (getProjectAccess as jest.Mock).mockResolvedValue({
        project: { id: 'p1', companyId: 'comp-1' },
        isMainClient: true,
        membership: null,
    });
    (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskHistory.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p1', companyId: 'comp-1' });
    (prisma.projectNote.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.task.findFirst as jest.Mock).mockResolvedValue({
        id: 't1', projectId: 'p1', createdById: 'u1', assignedToId: null,
        project: { companyId: 'comp-1', members: [] },
        assignees: [], watchers: [], creator: { companyId: 'comp-1' },
    });
});

describe('P3b item 5: list caps', () => {
    it('getPortalTasks default 100, max 500', async () => {
        let res = mockRes();
        await getPortalTasks(clientReq({ projectId: 'p1' }), res);
        expect(prisma.task.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 100 }));

        res = mockRes();
        await getPortalTasks(clientReq({ projectId: 'p1', limit: '1000' }), res);
        expect(prisma.task.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 500 }));

        res = mockRes();
        await getPortalTasks(clientReq({ projectId: 'p1', limit: '25' }), res);
        expect(prisma.task.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 25 }));
    });

    it('project notes default 200, max 500', async () => {
        let res = mockRes();
        await getProjectNotes(staffReq({ id: 'p1' }), res);
        expect(prisma.projectNote.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 200 }));

        res = mockRes();
        await getProjectNotes(staffReq({ id: 'p1' }, { limit: '9999' }), res);
        expect(prisma.projectNote.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 500 }));
    });

    it('task history default 100, max 200', async () => {
        let res = mockRes();
        await getTaskHistory(staffReq({ id: 't1' }), res);
        expect(prisma.taskHistory.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));

        res = mockRes();
        await getTaskHistory(staffReq({ id: 't1' }, { limit: '9999' }), res);
        expect(prisma.taskHistory.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 200 }));
    });

    it('getMyTaskAnalysis take 500 se bounded hai', async () => {
        const res = mockRes();
        await getMyTaskAnalysis(staffReq(), res);
        expect(prisma.task.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 500 }));
    });
});
