import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { NotificationService } from '@/services/notification.service';
import { getProjectAccess } from '@/utils/portal-access';
import {
    addChecklistItem,
    updateChecklistItem,
    deleteChecklistItem,
    reorderChecklistItems,
    getTaskById,
    getTasks,
} from '@/controllers/task.controller';
import {
    getPortalTaskDetails,
    addPortalChecklistItem,
    updatePortalChecklistItem,
    deletePortalChecklistItem,
} from '@/controllers/portal.task.controller';

// PM P3 item 27: task checklists (CRUD, rollup, portal gating).
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    task: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    taskChecklistItem: {
        findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(),
        delete: jest.fn(), aggregate: jest.fn(), count: jest.fn(),
    },
    timesheet: { aggregate: jest.fn() },
    projectStatus: { findFirst: jest.fn(), findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
    document: { create: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
        checkProjectAccess: jest.fn(),
        isProjectManager: jest.fn(),
    },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), createNotification: jest.fn(), handleMentions: jest.fn() },
}));
jest.mock('@/services/automation.service', () => ({ AutomationService: { evaluateRules: jest.fn() } }));
jest.mock('@/services/storage.service', () => ({ StorageService: { getFileUrl: jest.fn(async (p: string) => p) } }));
jest.mock('@/services/teams.service', () => ({ TeamsService: {} }));
jest.mock('@/utils/portal-access', () => ({ getProjectAccess: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const staffReq = (params: any = {}, body: any = {}) => ({
    params, body, query: {},
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
    ip: '127.0.0.1', headers: {},
} as any);
const portalReq = (params: any = {}, body: any = {}) => ({
    params, body, query: {},
    portalActor: { actorType: 'client', clientId: 'c1', companyId: 'comp-1' },
    clientId: 'c1',
    client: { id: 'c1', name: 'Client', companyId: 'comp-1' },
} as any);

// --- where-honouring fixtures ---
let tasks: any[] = [];
let items: any[] = [];
const taskMatches = (row: any, where: any = {}) => {
    if (where.id !== undefined && row.id !== where.id) return false;
    return true;
};
const itemMatches = (row: any, where: any = {}) => {
    if (where.id !== undefined) {
        if (typeof where.id === 'object' && where.id !== null) {
            if (Array.isArray(where.id.in) && !where.id.in.includes(row.id)) return false;
        } else if (row.id !== where.id) return false;
    }
    if (where.taskId !== undefined && row.taskId !== where.taskId) return false;
    return true;
};

const tx = {
    taskChecklistItem: { update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })) },
};

const project = { id: 'p1', companyId: 'comp-1', name: 'Proj' };

beforeEach(() => {
    jest.clearAllMocks();
    tasks = [
        { id: 't1', projectId: 'p1', createdById: 'u1', assignedToId: 'u1', assignees: [], watchers: [], status: 'todo', visibility: 'client', createdClientId: 'c1', documents: [], comments: [], linksAsSource: [], linksAsTarget: [], project: { companyId: 'comp-1', members: [] }, creator: { companyId: 'comp-1' } },
        { id: 't-foreign', projectId: 'p-foreign', createdById: 'u-foreign', assignedToId: null, assignees: [], watchers: [], status: 'todo', visibility: 'client', createdClientId: 'c1', project: { companyId: 'comp-2', members: [] }, creator: { companyId: 'comp-2' } },
    ];
    items = [
        { id: 'i1', taskId: 't1', title: 'A', isDone: false, order: 0 },
        { id: 'i2', taskId: 't1', title: 'B', isDone: true, order: 1 },
        { id: 'i3', taskId: 't1', title: 'C', isDone: true, order: 2 },
        { id: 'i-foreign', taskId: 't-foreign', title: 'X', isDone: false, order: 0 },
    ];

    (prisma.task.findFirst as jest.Mock).mockImplementation(async ({ where }: any = {}) =>
        tasks.find(t => taskMatches(t, where)) || null);
    (prisma.task.findUnique as jest.Mock).mockImplementation(async ({ where }: any = {}) => {
        const task = tasks.find(t => t.id === where.id);
        return task ? { ...task, project } : null;
    });
    (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.task.count as jest.Mock).mockResolvedValue(0);
    (prisma.taskChecklistItem.findFirst as jest.Mock).mockImplementation(async ({ where }: any = {}) => {
        const item = items.find(i => itemMatches(i, where));
        if (!item) return null;
        const task = tasks.find(t => t.id === item.taskId);
        return { ...item, task };
    });
    (prisma.taskChecklistItem.findMany as jest.Mock).mockImplementation(async ({ where }: any = {}) =>
        items.filter(i => itemMatches(i, where)));
    (prisma.taskChecklistItem.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'i-new', ...data }));
    (prisma.taskChecklistItem.update as jest.Mock).mockImplementation(async ({ where, data }: any) => ({ id: where.id, ...data }));
    (prisma.taskChecklistItem.delete as jest.Mock).mockImplementation(async ({ where }: any) => ({ id: where.id }));
    (prisma.taskChecklistItem.aggregate as jest.Mock).mockResolvedValue({ _max: { order: 2 } });
    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: any) => Array.isArray(arg) ? Promise.all(arg) : cbTx(arg));
    const cbTx = (cb: any) => cb(tx);

    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (PermissionService.isProjectManager as jest.Mock).mockResolvedValue(false);
    (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 0 } });
    (getProjectAccess as jest.Mock).mockResolvedValue({ project, isMainClient: true, membership: null });
});

describe('staff checklist CRUD', () => {
    it('POST item: auto order (max+1) ke saath create', async () => {
        const res = mockRes();
        await addChecklistItem(staffReq({ id: 't1' }, { title: 'New step' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.taskChecklistItem.create).toHaveBeenCalledWith({
            data: { taskId: 't1', title: 'New step', order: 3 },
        });
    });

    it('POST item empty title 400', async () => {
        const res = mockRes();
        await addChecklistItem(staffReq({ id: 't1' }, { title: '   ' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.taskChecklistItem.create).not.toHaveBeenCalled();
    });

    it('POST item foreign task 404', async () => {
        const res = mockRes();
        await addChecklistItem(staffReq({ id: 't-foreign' }, { title: 'X' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.taskChecklistItem.create).not.toHaveBeenCalled();
    });

    it('POST item bina update scope 403', async () => {
        // Read scope se visible (assignee) par update scope me owned/added nahi.
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ owned: false, added: false });

        const res = mockRes();
        await addChecklistItem(staffReq({ id: 't1' }, { title: 'X' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.taskChecklistItem.create).not.toHaveBeenCalled();
    });

    it('PUT item title/isDone/order update karta hai', async () => {
        const res = mockRes();
        await updateChecklistItem(staffReq({ itemId: 'i1' }, { title: 'Renamed', isDone: true, order: 5 }), res);

        expect(prisma.taskChecklistItem.update).toHaveBeenCalledWith({
            where: { id: 'i1' }, data: { title: 'Renamed', isDone: true, order: 5 },
        });
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 'i1' }));
    });

    it('PUT foreign checklist item 404', async () => {
        const res = mockRes();
        await updateChecklistItem(staffReq({ itemId: 'i-foreign' }, { isDone: true }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.taskChecklistItem.update).not.toHaveBeenCalled();
    });

    it('DELETE item', async () => {
        const res = mockRes();
        await deleteChecklistItem(staffReq({ itemId: 'i1' }), res);

        expect(prisma.taskChecklistItem.delete).toHaveBeenCalledWith({ where: { id: 'i1' } });
    });

    it('PUT reorder ids ko task ke andar validate karke order likhta hai', async () => {
        const res = mockRes();
        await reorderChecklistItems(staffReq({ id: 't1' }, { ids: ['i2', 'i1'] }), res);

        expect(tx.taskChecklistItem.update).toHaveBeenCalledWith({ where: { id: 'i2' }, data: { order: 0 } });
        expect(tx.taskChecklistItem.update).toHaveBeenCalledWith({ where: { id: 'i1' }, data: { order: 1 } });
    });

    it('PUT reorder foreign/unknown id 400', async () => {
        const res = mockRes();
        await reorderChecklistItems(staffReq({ id: 't1' }, { ids: ['i1', 'i-foreign'] }), res);

        expect(res.status).toHaveBeenCalledWith(400);
    });
});

describe('task detail rollup', () => {
    it('getTaskById customFields + checklist + checklistProgress deta hai aur raw rows strip karta hai', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue({
            ...tasks[0],
            customFieldValues: [
                { id: 'v1', value: 'Acme', definition: { key: 'client_name', name: 'Client Name', type: 'text' } },
            ],
            checklistItems: [
                { id: 'i1', title: 'A', isDone: true, order: 0 },
                { id: 'i2', title: 'B', isDone: false, order: 1 },
                { id: 'i3', title: 'C', isDone: true, order: 2 },
            ],
        });

        const res = mockRes();
        await getTaskById(staffReq({ id: 't1' }), res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.customFields).toEqual([{ key: 'client_name', name: 'Client Name', type: 'text', value: 'Acme' }]);
        expect(body.checklist).toHaveLength(3);
        expect(body.checklistProgress).toEqual({ done: 2, total: 3 });
        expect(body.customFieldValues).toBeUndefined();
        expect(body.checklistItems).toBeUndefined();
    });

    it('getTasks list har task par customFields/checklist/checklistProgress deta hai', async () => {
        (prisma.task.findMany as jest.Mock).mockResolvedValue([
            {
                ...tasks[0],
                customFieldValues: [{ value: 5, definition: { key: 'story_size', name: 'Size', type: 'number' } }],
                checklistItems: [{ id: 'i1', title: 'A', isDone: false, order: 0 }],
                comments: [],
                linksAsSource: [],
                linksAsTarget: [],
            },
        ]);

        const res = mockRes();
        await getTasks(staffReq(), res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.tasks[0].customFields).toEqual([{ key: 'story_size', name: 'Size', type: 'number', value: 5 }]);
        expect(body.tasks[0].checklistProgress).toEqual({ done: 0, total: 1 });
        expect(body.tasks[0].checklistItems).toBeUndefined();
    });
});

describe('portal custom fields read + checklist gating', () => {
    it('portal task detail customFields (read-only) + checklist + progress deta hai', async () => {
        (prisma.task.findUnique as jest.Mock).mockResolvedValue({
            ...tasks[0], project,
            customFieldValues: [{ value: 'Acme', definition: { key: 'client_name', name: 'Client Name', type: 'text' } }],
            checklistItems: [{ id: 'i1', title: 'A', isDone: true, order: 0 }],
        });

        const res = mockRes();
        await getPortalTaskDetails(portalReq({ id: 't1' }), res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.customFields).toEqual([{ key: 'client_name', name: 'Client Name', type: 'text', value: 'Acme' }]);
        expect(body.checklist).toHaveLength(1);
        expect(body.checklistProgress).toEqual({ done: 1, total: 1 });
        expect(body.customFieldValues).toBeUndefined();
        expect(body.checklistItems).toBeUndefined();
    });

    it('portal checklist write bina canManageTasks 403', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({
            project, isMainClient: false, membership: { canManageTasks: false },
        });

        const res = mockRes();
        await addPortalChecklistItem(portalReq({ id: 't1' }, { title: 'X' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.taskChecklistItem.create).not.toHaveBeenCalled();
    });

    it('portal checklist write main client ke liye allowed', async () => {
        const res = mockRes();
        await addPortalChecklistItem(portalReq({ id: 't1' }, { title: 'X' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.taskChecklistItem.create).toHaveBeenCalled();
    });

    it('portal member canManageTasks ke saath checklist toggle kar sakta hai', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({
            project, isMainClient: false, membership: { canManageTasks: true },
        });

        const res = mockRes();
        await updatePortalChecklistItem(portalReq({ id: 't1', itemId: 'i1' }, { isDone: true }), res);

        expect(prisma.taskChecklistItem.update).toHaveBeenCalledWith({
            where: { id: 'i1' }, data: { isDone: true },
        });
    });

    it('portal foreign checklist item 404', async () => {
        const res = mockRes();
        await updatePortalChecklistItem(portalReq({ id: 't1', itemId: 'i-foreign' }, { isDone: true }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.taskChecklistItem.update).not.toHaveBeenCalled();
    });

    it('portal checklist delete gated', async () => {
        const res = mockRes();
        await deletePortalChecklistItem(portalReq({ id: 't1', itemId: 'i1' }), res);

        expect(prisma.taskChecklistItem.delete).toHaveBeenCalledWith({ where: { id: 'i1' } });
    });
});
