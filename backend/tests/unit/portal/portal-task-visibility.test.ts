import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { StorageService } from '@/services/storage.service';
import { AutomationService } from '@/services/automation.service';
import { getProjectAccess, accessibleProjectWhere, isMainClient } from '@/utils/portal-access';
import {
    getPortalTasks,
    getPortalTaskDetails,
    getPortalComments,
    getPortalTaskHistory,
    addPortalComment,
    updatePortalTask,
    uploadPortalTaskDocument,
    updatePortalTaskStatus,
} from '@/controllers/portal.task.controller';
import { getDashboardSummary } from '@/controllers/portal.controller';
import { getTaskById } from '@/controllers/task.controller';

// PM batch item 1: portal sirf client-visible (ya client-created) tasks dekhta hai; staff sab dekhta hai.
jest.mock('@/prisma/client', () => ({
    task: { findMany: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn(), groupBy: jest.fn() },
    projectStatus: { findFirst: jest.fn(), findMany: jest.fn() },
    taskComment: { findMany: jest.fn(), create: jest.fn() },
    taskHistory: { findMany: jest.fn() },
    timesheet: { aggregate: jest.fn() },
    document: { create: jest.fn() },
    project: { findMany: jest.fn() },
    invoice: { findMany: jest.fn() },
}));
jest.mock('@/utils/portal-access', () => ({
    getProjectAccess: jest.fn(),
    accessibleProjectWhere: jest.fn(),
    isMainClient: jest.fn(),
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), handleMentions: jest.fn() },
}));
jest.mock('@/services/automation.service', () => ({ AutomationService: { evaluateRules: jest.fn() } }));
jest.mock('@/services/storage.service', () => ({ StorageService: { uploadFile: jest.fn() } }));
jest.mock('@/services/email.service', () => ({ sendClientMemberTaskAssigned: jest.fn() }));
jest.mock('@/services/history.service', () => ({ HistoryService: { recordTaskChanges: jest.fn() } }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { getPermissionScope: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const portalReq = (params: any = {}, query: any = {}, body: any = {}) => ({
    params, query, body,
    portalActor: { actorType: 'client', clientId: 'c1', companyId: 'comp-1' },
    clientId: 'c1',
    client: { id: 'c1', name: 'Client', companyId: 'comp-1' },
} as any);

const staffReq = (params: any = {}) => ({
    params, query: {}, body: {},
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
} as any);

const PROJECT = { id: 'p1', companyId: 'comp-1', name: 'Proj' };

beforeEach(() => {
    jest.clearAllMocks();
    (getProjectAccess as jest.Mock).mockResolvedValue({ project: PROJECT, isMainClient: true, membership: null });
    (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.task.update as jest.Mock).mockResolvedValue({ id: 't1' });
    (prisma.task.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.taskComment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskComment.create as jest.Mock).mockResolvedValue({ id: 'cm-1' });
    (prisma.taskHistory.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.document.create as jest.Mock).mockResolvedValue({ id: 'doc-1' });
    (prisma.project.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.invoice.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 0 } });
    (StorageService.uploadFile as jest.Mock).mockResolvedValue('https://files/uploaded');
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
});

describe('portal task visibility: list', () => {
    it('getPortalTasks where sirf client-visible ya client-created tasks rakhta hai', async () => {
        const res = mockRes();
        await getPortalTasks(portalReq({}, { projectId: 'p1' }), res);

        const where = (prisma.task.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.projectId).toBe('p1');
        expect(where.OR).toEqual([{ visibility: 'client' }, { createdClientId: { not: null } }]);
    });
});

describe('portal task visibility: by id', () => {
    it('internal task detail par 404', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', status: 'todo', visibility: 'internal', createdClientId: null, project: PROJECT,
        });

        const res = mockRes();
        await getPortalTaskDetails(portalReq({ id: 't1' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Task not found' });
    });

    it('client-visible task detail dikhta hai', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', status: 'todo', visibility: 'client', createdClientId: null, project: PROJECT,
        });

        const res = mockRes();
        await getPortalTaskDetails(portalReq({ id: 't1' }), res);

        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    });

    it('client-created task (visibility internal default) bhi dikhta hai', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', status: 'todo', visibility: 'internal', createdClientId: 'c1', project: PROJECT,
        });

        const res = mockRes();
        await getPortalTaskDetails(portalReq({ id: 't1' }), res);

        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    });

    it('internal task ke comments 404 aur comments query nahi chalti', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', status: 'todo', visibility: 'internal', createdClientId: null, project: PROJECT,
        });

        const res = mockRes();
        await getPortalComments(portalReq({ id: 't1' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.taskComment.findMany).not.toHaveBeenCalled();
    });

    it('internal task ki history 404 aur history query nahi chalti', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', status: 'todo', visibility: 'internal', createdClientId: null, project: PROJECT,
        });

        const res = mockRes();
        await getPortalTaskHistory(portalReq({ id: 't1' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.taskHistory.findMany).not.toHaveBeenCalled();
    });

    it('client-visible task ke comments/history khulte hain', async () => {
        const visible = {
            id: 't1', projectId: 'p1', status: 'todo', visibility: 'client', createdClientId: null, project: PROJECT,
        };
        (prisma.task.findUnique as jest.Mock).mockResolvedValue(visible);

        const commentsRes = mockRes();
        await getPortalComments(portalReq({ id: 't1' }), commentsRes);
        expect(commentsRes.status).not.toHaveBeenCalledWith(404);

        const historyRes = mockRes();
        await getPortalTaskHistory(portalReq({ id: 't1' }), historyRes);
        expect(historyRes.status).not.toHaveBeenCalledWith(404);
    });
});

const internalTask = {
    id: 't1', projectId: 'p1', status: 'todo', visibility: 'internal', createdClientId: null, title: 'T', project: PROJECT,
};
const clientVisibleTask = { ...internalTask, visibility: 'client' };

const expectTaskNotFound = (res: any) => {
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Task not found' });
};

describe('portal task visibility: write endpoints', () => {
    it('updatePortalTask internal task par 404 aur update nahi chalti', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue(internalTask);

        const res = mockRes();
        await updatePortalTask(portalReq({ id: 't1' }), res);

        expectTaskNotFound(res);
        expect(prisma.task.update).not.toHaveBeenCalled();
    });

    it('updatePortalTask client-visible task par 200', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue(clientVisibleTask);

        const res = mockRes();
        await updatePortalTask(portalReq({ id: 't1' }), res);

        expect(res.status).not.toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    });

    it('uploadPortalTaskDocument internal task par 404 aur document create nahi hota', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue(internalTask);

        const req = portalReq({ id: 't1' });
        req.files = [{ buffer: Buffer.from('x'), originalname: 'a.txt', mimetype: 'text/plain', size: 1 }];
        const res = mockRes();
        await uploadPortalTaskDocument(req, res);

        expectTaskNotFound(res);
        expect(prisma.document.create).not.toHaveBeenCalled();
    });

    it('uploadPortalTaskDocument client-visible task par 201', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue(clientVisibleTask);

        const req = portalReq({ id: 't1' });
        req.files = [{ buffer: Buffer.from('x'), originalname: 'a.txt', mimetype: 'text/plain', size: 1 }];
        const res = mockRes();
        await uploadPortalTaskDocument(req, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.document.create).toHaveBeenCalled();
    });

    it('addPortalComment internal task par 404 aur comment create nahi hota', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue(internalTask);

        const res = mockRes();
        await addPortalComment(portalReq({ id: 't1' }, {}, { content: 'hello' }), res);

        expectTaskNotFound(res);
        expect(prisma.taskComment.create).not.toHaveBeenCalled();
    });

    it('addPortalComment client-visible task par 201', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue(clientVisibleTask);

        const res = mockRes();
        await addPortalComment(portalReq({ id: 't1' }, {}, { content: 'hello' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.taskComment.create).toHaveBeenCalled();
    });

    it('updatePortalTaskStatus internal task par 404 aur status update nahi chalti', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ ...internalTask, status: 'in-progress', assignee: null });

        const res = mockRes();
        await updatePortalTaskStatus(portalReq({ id: 't1' }, {}, { action: 'approve' }), res);

        expectTaskNotFound(res);
        expect(prisma.task.update).not.toHaveBeenCalled();
    });

    it('updatePortalTaskStatus client-visible task par 200', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({ ...clientVisibleTask, status: 'in-progress', assignee: null });

        const res = mockRes();
        await updatePortalTaskStatus(portalReq({ id: 't1' }, {}, { action: 'approve' }), res);

        expect(res.status).not.toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ message: 'Task updated successfully' });
    });
});

describe('portal dashboard task stats visibility', () => {
    it('task findMany portal visibility filter lagata hai (internal tasks count nahi hote)', async () => {
        (accessibleProjectWhere as jest.Mock).mockReturnValue({ clientId: 'c1' });
        (isMainClient as jest.Mock).mockReturnValue(true);
        (prisma.project.findMany as jest.Mock).mockResolvedValue([
            { id: 'p1', status: 'active', statuses: [] },
            { id: 'p2', status: 'active', statuses: [] },
        ]);
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            { projectId: 'p1', status: 'todo' },
            { projectId: 'p1', status: 'todo' },
            { projectId: 'p2', status: 'review' },
        ]);

        const res = mockRes();
        await getDashboardSummary(portalReq(), res);

        const where = (prisma.task.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.projectId).toEqual({ in: ['p1', 'p2'] });
        expect(where.OR).toEqual([{ visibility: 'client' }, { createdClientId: { not: null } }]);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.tasksInProgress).toBe(2);
        expect(payload.tasksInReview).toBe(1);
    });
});

describe('staff task visibility', () => {
    it('staff internal task by id 200 dekhta hai (koi visibility filter nahi)', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({
            id: 't1', projectId: 'p1', createdById: 'u1', assignedToId: 'u1',
            visibility: 'internal', createdClientId: null,
            project: { companyId: 'comp-1', members: [] },
            assignees: [], watchers: [], creator: null, documents: [], comments: [],
            linksAsSource: [], linksAsTarget: [],
        });

        const res = mockRes();
        await getTaskById(staffReq({ id: 't1' }), res);

        expect(res.status).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', visibility: 'internal' }));
    });
});
