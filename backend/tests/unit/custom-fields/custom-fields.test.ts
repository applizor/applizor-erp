import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { AutomationService } from '@/services/automation.service';
import { NotificationService } from '@/services/notification.service';
import {
    getCustomFields,
    createCustomField,
    updateCustomField,
    deleteCustomField,
} from '@/controllers/custom-field.controller';
import { updateTask } from '@/controllers/task.controller';

// PM P3 item 27: custom fields (definitions CRUD + task value validation).
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    customFieldDefinition: {
        findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(),
    },
    customFieldValue: { findMany: jest.fn(), count: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
    task: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    taskClientAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    project: { findFirst: jest.fn() },
    projectStatus: { findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
        checkProjectAccess: jest.fn(),
        isProjectManager: jest.fn(),
    },
}));
jest.mock('@/services/automation.service', () => ({ AutomationService: { evaluateRules: jest.fn() } }));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), createNotification: jest.fn(), handleMentions: jest.fn() },
}));
jest.mock('@/services/history.service', () => ({ HistoryService: { logTaskHistory: jest.fn() } }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const caller = (params: any = {}, body: any = {}) => ({
    params, body, query: {},
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
    ip: '127.0.0.1', headers: {}, files: undefined,
} as any);

// --- where-honouring fixtures ---
let definitions: any[] = [];
const definitionMatches = (row: any, where: any = {}) => {
    if (where.id !== undefined && row.id !== where.id) return false;
    if (where.companyId !== undefined && row.companyId !== where.companyId) return false;
    if (where.entity !== undefined && row.entity !== where.entity) return false;
    if (where.key !== undefined && row.key !== where.key) return false;
    if (where.isActive !== undefined && row.isActive !== where.isActive) return false;
    return true;
};

const baseDefinitions = () => [
    { id: 'd-text', companyId: 'comp-1', entity: 'task', name: 'Text Field', key: 'text_field', type: 'text', options: null, isRequired: false, isActive: true, order: 0 },
    { id: 'd-number', companyId: 'comp-1', entity: 'task', name: 'Number Field', key: 'number_field', type: 'number', options: null, isRequired: false, isActive: true, order: 1 },
    { id: 'd-date', companyId: 'comp-1', entity: 'task', name: 'Date Field', key: 'date_field', type: 'date', options: null, isRequired: false, isActive: true, order: 2 },
    { id: 'd-select', companyId: 'comp-1', entity: 'task', name: 'Select Field', key: 'select_field', type: 'select', options: ['a', 'b'], isRequired: false, isActive: true, order: 3 },
    { id: 'd-multi', companyId: 'comp-1', entity: 'task', name: 'Multi Field', key: 'multi_field', type: 'multiselect', options: ['x', 'y'], isRequired: false, isActive: true, order: 4 },
    { id: 'd-check', companyId: 'comp-1', entity: 'task', name: 'Check Field', key: 'check_field', type: 'checkbox', options: null, isRequired: false, isActive: true, order: 5 },
    { id: 'd-foreign', companyId: 'comp-2', entity: 'task', name: 'Foreign', key: 'foreign_field', type: 'text', options: null, isRequired: false, isActive: true, order: 0 },
];

let existingValues: any[] = [];

const tx = {
    taskAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    taskClientAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    task: { update: jest.fn(async ({ data }: any) => ({ id: 'tk-a', ...data })) },
    customFieldValue: { upsert: jest.fn(), deleteMany: jest.fn() },
};

beforeEach(() => {
    jest.clearAllMocks();
    definitions = baseDefinitions();
    existingValues = [];

    (prisma.customFieldDefinition.findMany as jest.Mock).mockImplementation(async ({ where }: any = {}) =>
        definitions.filter(d => definitionMatches(d, where)));
    (prisma.customFieldDefinition.findFirst as jest.Mock).mockImplementation(async ({ where }: any = {}) =>
        definitions.find(d => definitionMatches(d, where)) || null);
    (prisma.customFieldDefinition.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'd-new', ...data }));
    (prisma.customFieldDefinition.update as jest.Mock).mockImplementation(async ({ where, data }: any) => ({ ...definitions.find(d => d.id === where.id), ...data }));
    (prisma.customFieldDefinition.delete as jest.Mock).mockImplementation(async ({ where }: any) => ({ id: where.id }));
    (prisma.customFieldValue.count as jest.Mock).mockResolvedValue(0);
    (prisma.customFieldValue.findMany as jest.Mock).mockImplementation(async ({ where }: any = {}) =>
        existingValues.filter(v => where.taskId === undefined || v.taskId === where.taskId));

    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (PermissionService.isProjectManager as jest.Mock).mockResolvedValue(false);
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.task.findFirst as jest.Mock).mockResolvedValue({
        id: 'tk-a', projectId: 'p1', createdById: 'u1', assignedToId: 'u1',
        project: { companyId: 'comp-1', members: [] }, assignees: [], watchers: [], creator: { companyId: 'comp-1' },
    });
    (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'tk-a', status: 'todo', assignedToId: 'u1', createdById: 'u1', projectId: 'p1',
        assignee: null, assignees: [],
    });
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
});

describe('custom field definitions CRUD', () => {
    it('GET list caller company ke definitions deta hai', async () => {
        const res = mockRes();
        await getCustomFields(caller(), res);

        const where = (prisma.customFieldDefinition.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.companyId).toBe('comp-1');
        expect(where.entity).toBe('task');
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body).toHaveLength(6); // foreign company nahi
        expect(body.map((d: any) => d.id)).not.toContain('d-foreign');
    });

    it('POST create name se key slugify karta hai aur entity task default hai', async () => {
        const res = mockRes();
        await createCustomField(caller({}, { name: 'Client Name', type: 'text' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.customFieldDefinition.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1', entity: 'task', name: 'Client Name', key: 'client_name', type: 'text',
            }),
        });
    });

    it('POST duplicate key par 409', async () => {
        definitions.push({ id: 'd-dup', companyId: 'comp-1', entity: 'task', name: 'Client Name', key: 'client_name', type: 'text', options: null, isRequired: false, isActive: true, order: 0 });

        const res = mockRes();
        await createCustomField(caller({}, { name: 'Client Name', type: 'text' }), res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(prisma.customFieldDefinition.create).not.toHaveBeenCalled();
    });

    it('POST invalid type 400 (no create)', async () => {
        const res = mockRes();
        await createCustomField(caller({}, { name: 'Bad', type: 'rich_text' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.customFieldDefinition.create).not.toHaveBeenCalled();
    });

    it('POST select bina options 400', async () => {
        const res = mockRes();
        await createCustomField(caller({}, { name: 'Stage', type: 'select' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.customFieldDefinition.create).not.toHaveBeenCalled();
    });

    it('PUT update type/options validate karta hai (invalid option shape 400)', async () => {
        const res = mockRes();
        await updateCustomField(caller({ id: 'd-text' }, { type: 'select', options: 'not-an-array' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.customFieldDefinition.update).not.toHaveBeenCalled();
    });

    it('PUT foreign company definition 404', async () => {
        const res = mockRes();
        await updateCustomField(caller({ id: 'd-foreign' }, { name: 'Hijack' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.customFieldDefinition.update).not.toHaveBeenCalled();
    });

    it('DELETE values na ho to hard delete', async () => {
        (prisma.customFieldValue.count as jest.Mock).mockResolvedValue(0);

        const res = mockRes();
        await deleteCustomField(caller({ id: 'd-text' }), res);

        expect(prisma.customFieldDefinition.delete).toHaveBeenCalledWith({ where: { id: 'd-text' } });
        expect(prisma.customFieldDefinition.update).not.toHaveBeenCalled();
    });

    it('DELETE values ho to soft deactivate (isActive=false)', async () => {
        (prisma.customFieldValue.count as jest.Mock).mockResolvedValue(3);

        const res = mockRes();
        await deleteCustomField(caller({ id: 'd-text' }), res);

        expect(prisma.customFieldDefinition.update).toHaveBeenCalledWith({
            where: { id: 'd-text' }, data: { isActive: false },
        });
        expect(prisma.customFieldDefinition.delete).not.toHaveBeenCalled();
    });
});

describe('task custom field values validation (updateTask)', () => {
    const updateWith = async (customFields: any) => {
        const res = mockRes();
        await updateTask(caller({ id: 'tk-a' }, { customFields }), res);
        return res;
    };

    it.each([
        ['text_field', 'hello'],
        ['number_field', 42],
        ['date_field', '2026-12-15'],
        ['select_field', 'a'],
        ['multi_field', ['x', 'y']],
        ['check_field', true],
    ])('%s (%s) valid value tx me upsert hoti hai', async (key, value) => {
        const res = await updateWith({ [key]: value });

        expect(res.status).not.toHaveBeenCalledWith(400);
        expect(tx.customFieldValue.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { definitionId_taskId: { definitionId: expect.any(String), taskId: 'tk-a' } },
        }));
    });

    it('number non-finite 400', async () => {
        const res = await updateWith({ number_field: 'abc' });
        expect(res.status).toHaveBeenCalledWith(400);
        expect(tx.customFieldValue.upsert).not.toHaveBeenCalled();
    });

    it('date invalid 400', async () => {
        const res = await updateWith({ date_field: 'not-a-date' });
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('select option me na ho 400', async () => {
        const res = await updateWith({ select_field: 'zzz' });
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('multiselect array of options hona chahiye 400', async () => {
        const res = await updateWith({ multi_field: ['x', 'nope'] });
        expect(res.status).toHaveBeenCalledWith(400);

        const res2 = await updateWith({ multi_field: 'x' });
        expect(res2.status).toHaveBeenCalledWith(400);
    });

    it('checkbox boolean hona chahiye 400', async () => {
        const res = await updateWith({ check_field: 'yes' });
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('unknown key 400', async () => {
        const res = await updateWith({ ghost_field: 'x' });
        expect(res.status).toHaveBeenCalledWith(400);
        expect(tx.customFieldValue.upsert).not.toHaveBeenCalled();
    });

    it('required definition missing 400', async () => {
        definitions.push({ id: 'd-required', companyId: 'comp-1', entity: 'task', name: 'Required Field', key: 'required_field', type: 'text', options: null, isRequired: true, isActive: true, order: 9 });

        const res = await updateWith({ text_field: 'ok' });
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('required definition existing value se satisfy hoti hai', async () => {
        definitions.push({ id: 'd-required', companyId: 'comp-1', entity: 'task', name: 'Required Field', key: 'required_field', type: 'text', options: null, isRequired: true, isActive: true, order: 9 });
        existingValues = [{ taskId: 'tk-a', definitionId: 'd-required', value: 'already', definition: { key: 'required_field' } }];

        const res = await updateWith({ text_field: 'ok' });
        expect(res.status).not.toHaveBeenCalledWith(400);
    });

    it('inactive definition unknown key jaisi 400 deti hai', async () => {
        definitions = definitions.map(d => d.id === 'd-text' ? { ...d, isActive: false } : d);

        const res = await updateWith({ text_field: 'x' });
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('non-required null value clear karti hai (deleteMany, upsert nahi)', async () => {
        const res = await updateWith({ text_field: null });
        expect(res.status).not.toHaveBeenCalledWith(400);
        expect(tx.customFieldValue.deleteMany).toHaveBeenCalledWith({ where: { definitionId: 'd-text', taskId: 'tk-a' } });
        expect(tx.customFieldValue.upsert).not.toHaveBeenCalled();
    });
});
