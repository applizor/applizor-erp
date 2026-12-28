import prisma from '@/prisma/client';
import * as apiWorkspaceController from '@/controllers/api-workspace.controller';
import { config } from '@/config/env';

// API Workspace A2: collections / folders / requests CRUD + access-filtered tree.
// Prisma "where-honouring" mock hai: controller aur ACL resolver jo where
// clauses banate hain wo fixture rows par actually apply hote hain, isliye
// galat filter (jo sab match kar de) tests pakad lete hain.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn() },
    employee: { findFirst: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    apiCollection: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiFolder: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiRequest: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        deleteMany: jest.fn(),
    },
    apiCollectionAccess: { findFirst: jest.fn(), findMany: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn(), findMany: jest.fn() },
    apiWorkspaceSettings: { findUnique: jest.fn() },
}));

const COMPANY = 'co-1';
const OTHER_COMPANY = 'co-2';
const PROJECT = 'p-1';
const OTHER_PROJECT = 'p-other';

const projects = [
    {
        id: PROJECT,
        companyId: COMPANY,
        clientId: 'client-1',
        name: 'Main project',
        clientMembers: [{ id: 'pcm-1', projectId: PROJECT, clientTeamMemberId: 'tm-1', role: 'member' }],
    },
    {
        id: OTHER_PROJECT,
        companyId: OTHER_COMPANY,
        clientId: 'client-1',
        name: 'Foreign company project',
        clientMembers: [],
    },
];

const employees = [
    { id: 'emp-manager', userId: 'u-manager', companyId: COMPANY },
    { id: 'emp-member', userId: 'u-member', companyId: COMPANY },
    { id: 'emp-outsider', userId: 'u-outsider', companyId: COMPANY },
];

const projectMembers = [
    { projectId: PROJECT, employeeId: 'emp-manager', role: 'manager' },
    { projectId: PROJECT, employeeId: 'emp-member', role: 'member' },
];

const employeeIdByUserId: Record<string, string> = {
    'u-manager': 'emp-manager',
    'u-member': 'emp-member',
    'u-outsider': 'emp-outsider',
};

type Row = Record<string, any>;
type Grant = { id: string; collectionId?: string; folderId?: string; userId?: string; clientTeamMemberId?: string; level: string };

let collections: Row[] = [];
let folders: Row[] = [];
let requests: Row[] = [];
let collectionGrants: Grant[] = [];
let folderGrants: Grant[] = [];
let seq = 0;

const grantRow = (data: Omit<Grant, 'id'>): Grant => ({ id: `grant-${++seq}`, ...data });

// ---- where-honouring mock helpers -----------------------------------------

const matchesValue = (rowValue: any, expected: any): boolean => {
    if (expected === undefined) return true;
    if (expected === null) return rowValue === null || rowValue === undefined;
    if (typeof expected === 'object' && !Array.isArray(expected) && 'in' in expected) {
        return expected.in.includes(rowValue);
    }
    return rowValue === expected;
};

const matchesWhere = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, value]) => matchesValue(row[key], value));

const applyOrder = (rows: Row[], orderBy: Row | undefined): Row[] => {
    if (!orderBy) return rows;
    const entries = Object.entries(orderBy);
    return [...rows].sort((a, b) => {
        for (const [field, direction] of entries) {
            const left = a[field] ?? 0;
            const right = b[field] ?? 0;
            const diff = left > right ? 1 : left < right ? -1 : 0;
            if (diff !== 0) return direction === 'desc' ? -diff : diff;
        }
        return 0;
    });
};

const findFirst = (rows: Row[], args: any = {}): Row | null =>
    applyOrder(rows.filter((row) => matchesWhere(row, args?.where)), args?.orderBy)[0] ?? null;

const findMany = (rows: Row[], args: any = {}): Row[] =>
    applyOrder(rows.filter((row) => matchesWhere(row, args?.where)), args?.orderBy);

const createRow = (rows: Row[], prefix: string) =>
    jest.fn(async (args: any) => {
        const row: Row = { id: `${prefix}-${++seq}`, ...args.data };
        rows.push(row);
        return { ...row };
    });

const updateRow = (rows: Row[]) =>
    jest.fn(async (args: any) => {
        const row = rows.find((candidate) => matchesWhere(candidate, args.where));
        if (!row) throw new Error('Record not found');
        Object.assign(row, args.data);
        return { ...row };
    });

const deleteRow = (rows: Row[]) =>
    jest.fn(async (args: any) => {
        const index = rows.findIndex((candidate) => matchesWhere(candidate, args.where));
        if (index === -1) throw new Error('Record not found');
        return rows.splice(index, 1)[0];
    });

const resetFixtures = () => {
    seq = 0;
    collectionGrants = [];
    folderGrants = [];

    collections = [
        { id: 'col-1', projectId: PROJECT, name: 'Main API', description: 'Core API', order: 1 },
        { id: 'col-2', projectId: PROJECT, name: 'Second API', description: null, order: 2 },
        { id: 'col-foreign', projectId: OTHER_PROJECT, name: 'Foreign API', description: null, order: 1 },
    ];
    folders = [
        { id: 'f-1', collectionId: 'col-1', parentId: null, name: 'Users', description: null, order: 1 },
        { id: 'f-2', collectionId: 'col-1', parentId: 'f-1', name: 'Admin', description: null, order: 1 },
        { id: 'f-other', collectionId: 'col-2', parentId: null, name: 'Other', description: null, order: 1 },
    ];
    requests = [
        {
            id: 'r-1', collectionId: 'col-1', folderId: 'f-1', name: 'List users', method: 'GET', url: '/users',
            headers: null, queryParams: null, body: null, auth: null, documentation: null, order: 1,
        },
        {
            id: 'r-2', collectionId: 'col-1', folderId: null, name: 'Health', method: 'GET', url: '/health',
            headers: null, queryParams: null, body: null, auth: null, documentation: null, order: 2,
        },
        {
            id: 'r-foreign', collectionId: 'col-foreign', folderId: null, name: 'Foreign', method: 'GET', url: '/foreign',
            headers: null, queryParams: null, body: null, auth: null, documentation: null, order: 1,
        },
    ];
};

const matchesProjectWhere = (project: (typeof projects)[number], where: any): boolean => {
    if (where.id !== undefined && project.id !== where.id) return false;
    if (where.companyId !== undefined && project.companyId !== where.companyId) return false;
    if (where.clientId !== undefined && project.clientId !== where.clientId) return false;

    const some = where.clientMembers?.some;
    if (some) {
        if (some.clientTeamMemberId !== undefined) {
            return project.clientMembers.some((member) => member.clientTeamMemberId === some.clientTeamMemberId);
        }
        return project.clientMembers.length > 0;
    }
    return true;
};

// ---- fake req / res -------------------------------------------------------

const makeRes = () => {
    const res: any = { statusCode: 200, body: undefined };
    res.status = jest.fn((code: number) => {
        res.statusCode = code;
        return res;
    });
    res.json = jest.fn((payload: any) => {
        res.body = payload;
        return res;
    });
    return res;
};

const call = async (handler: any, req: any) => {
    const res = makeRes();
    await handler(req, res);
    return res;
};

const staffReq = (userId: string, overrides: any = {}) => ({
    userId,
    user: {
        id: userId,
        companyId: COMPANY,
        employee: { id: employeeIdByUserId[userId], companyId: COMPANY },
        roles: [],
    },
    params: {},
    body: {},
    ...overrides,
});

const clientReq = (actorType: 'client' | 'client_member', overrides: any = {}) => ({
    portalActor:
        actorType === 'client'
            ? { actorType: 'client', clientId: 'client-1', companyId: COMPANY }
            : { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY },
    params: {},
    body: {},
    ...overrides,
});

beforeEach(() => {
    resetFixtures();
    (prisma.apiWorkspaceSettings.findUnique as jest.Mock).mockResolvedValue({
        projectId: PROJECT,
        clientApiEnabled: true,
        clientDefaultCollectionLevel: 'none',
        clientDefaultDocLevel: 'none',
        clientMemberDefaultCollectionLevel: 'none',
        clientMemberDefaultDocLevel: 'none',
    });

    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
    );

    (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
        const found = projects.find((project) => matchesProjectWhere(project, args?.where ?? {}));
        if (!found) return null;

        const result: any = { ...found };
        const includeWhere = args?.include?.clientMembers?.where;
        if (includeWhere) {
            result.clientMembers = found.clientMembers.filter((member) =>
                Object.entries(includeWhere).every(([key, value]) => value === undefined || (member as any)[key] === value),
            );
        } else if (!args?.include?.clientMembers) {
            delete result.clientMembers;
        }
        return result;
    });

    (prisma.employee.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(employees, args));
    (prisma.projectMember.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(projectMembers, args));

    (prisma.apiCollection.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(collections, args));
    (prisma.apiCollection.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(collections, args));
    (prisma.apiCollection.create as jest.Mock).mockImplementation(createRow(collections, 'col'));
    (prisma.apiCollection.update as jest.Mock).mockImplementation(updateRow(collections));
    (prisma.apiCollection.delete as jest.Mock).mockImplementation(deleteRow(collections));

    (prisma.apiFolder.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(folders, args));
    (prisma.apiFolder.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(folders, args));
    (prisma.apiFolder.count as jest.Mock).mockImplementation(async (args: any) =>
        folders.filter((row: any) => Object.entries(args?.where ?? {}).every(([key, value]) => row[key] === value)).length,
    );
    (prisma.apiFolder.create as jest.Mock).mockImplementation(createRow(folders, 'f'));
    (prisma.apiFolder.update as jest.Mock).mockImplementation(updateRow(folders));
    (prisma.apiFolder.delete as jest.Mock).mockImplementation(deleteRow(folders));

    (prisma.apiRequest.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(requests, args));
    (prisma.apiRequest.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(requests, args));
    (prisma.apiRequest.count as jest.Mock).mockImplementation(async (args: any) =>
        requests.filter((row: any) => Object.entries(args?.where ?? {}).every(([key, value]) => row[key] === value)).length,
    );
    (prisma.apiRequest.create as jest.Mock).mockImplementation(createRow(requests, 'r'));
    (prisma.apiRequest.update as jest.Mock).mockImplementation(updateRow(requests));
    (prisma.apiRequest.delete as jest.Mock).mockImplementation(deleteRow(requests));
    (prisma.apiRequest.deleteMany as jest.Mock).mockImplementation(async (args: any) => {
        const before = requests.length;
        requests = requests.filter((candidate) => !matchesWhere(candidate, args?.where));
        return { count: before - requests.length };
    });

    (prisma.apiCollectionAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(collectionGrants as unknown as Row[], args),
    );
    (prisma.apiCollectionAccess.findMany as jest.Mock).mockImplementation(async (args: any) =>
        findMany(collectionGrants as unknown as Row[], args),
    );
    (prisma.apiFolderAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(folderGrants as unknown as Row[], args),
    );
    (prisma.apiFolderAccess.findMany as jest.Mock).mockImplementation(async (args: any) =>
        findMany(folderGrants as unknown as Row[], args),
    );
});

describe('GET /api/projects/:id/api/collections (tree)', () => {
    it('returns the whole tree with inherited levels for a staff project member (execute)', async () => {
        const res = await call(apiWorkspaceController.listProjectCollections, staffReq('u-member', { params: { id: PROJECT } }));

        expect(res.statusCode).toBe(200);
        const main = res.body.find((collection: any) => collection.id === 'col-1');
        expect(main.myAccess).toBe('execute');

        expect(main.folders.map((folder: any) => folder.id)).toEqual(['f-1']);
        const usersFolder = main.folders[0];
        expect(usersFolder.myAccess).toBe('execute');
        expect(usersFolder.folders.map((folder: any) => folder.id)).toEqual(['f-2']);
        expect(usersFolder.requests).toEqual([
            {
                id: 'r-1',
                name: 'List users',
                method: 'GET',
                url: '/users',
                order: 1,
                version: 1,
                hasDocumentation: false,
                myAccess: 'execute',
            },
        ]);
        expect(main.requests.map((request: any) => request.id)).toEqual(['r-2']);
    });

    it('a portal team member without grants sees nothing', async () => {
        const res = await call(
            apiWorkspaceController.listProjectCollections,
            clientReq('client_member', { params: { id: PROJECT } }),
        );
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual([]);
    });

    it('a portal team member with a folder view grant sees only that node (and its requests)', async () => {
        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'view' })];

        const res = await call(
            apiWorkspaceController.listProjectCollections,
            clientReq('client_member', { params: { id: PROJECT } }),
        );

        expect(res.statusCode).toBe(200);
        expect(res.body).toHaveLength(1);
        const [collection] = res.body;
        expect(collection.id).toBe('col-1');
        // Container node: koi direct collection access nahi, isliye visible child ka level.
        expect(collection.myAccess).toBe('view');
        expect(collection.isContainer).toBe(true);
        expect(collection.variableCount).toBe(0);
        expect(collection.hasAuth).toBe(false);
        expect(collection.hasDocumentation).toBe(false);
        expect(collection.folders).toHaveLength(1);
        expect(collection.folders[0]).toMatchObject({ id: 'f-1', myAccess: 'view' });
        // f-2 ko apna grant nahi, parent f-1 se view inherit hota hai.
        expect(collection.folders[0].folders.map((folder: any) => folder.id)).toEqual(['f-2']);
        expect(collection.folders[0].folders[0].myAccess).toBe('view');
        expect(collection.folders[0].requests.map((request: any) => request.id)).toEqual(['r-1']);
        expect(collection.requests).toEqual([]);
    });

    it('main client sees nothing by default (staff-controlled)', async () => {
        const res = await call(apiWorkspaceController.listProjectCollections, clientReq('client', { params: { id: PROJECT } }));
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual([]);
    });

    it('a staff user without project membership sees nothing', async () => {
        const res = await call(apiWorkspaceController.listProjectCollections, staffReq('u-outsider', { params: { id: PROJECT } }));
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual([]);
    });

    it('404s for a project of another company (cross-company invisible)', async () => {
        const req = staffReq('u-manager', { params: { id: PROJECT } });
        req.user.companyId = OTHER_COMPANY;
        req.user.employee.companyId = OTHER_COMPANY;

        const res = await call(apiWorkspaceController.listProjectCollections, req);
        expect(res.statusCode).toBe(404);
        expect(res.body).toEqual({ error: 'Project not found' });
    });

    it('401s without an authenticated actor', async () => {
        const res = await call(apiWorkspaceController.listProjectCollections, { params: { id: PROJECT } });
        expect(res.statusCode).toBe(401);
    });
});

describe('POST /api/projects/:id/api/collections', () => {
    it('lets a staff project manager create a collection (manage default, no extra grant row)', async () => {
        const res = await call(
            apiWorkspaceController.createProjectCollection,
            staffReq('u-manager', { params: { id: PROJECT }, body: { name: 'Payments API', description: 'Payments' } }),
        );

        expect(res.statusCode).toBe(201);
        expect(res.body).toMatchObject({ projectId: PROJECT, name: 'Payments API', description: 'Payments' });
        expect(prisma.apiCollection.create).toHaveBeenCalledTimes(1);
        expect(collectionGrants).toEqual([]);
    });

    it('403s the main client when creating a collection (staff-controlled)', async () => {
        const res = await call(
            apiWorkspaceController.createProjectCollection,
            clientReq('client', { params: { id: PROJECT }, body: { name: 'Client API' } }),
        );

        expect(res.statusCode).toBe(403);
        expect(collectionGrants).toEqual([]);
    });

    it('403s a staff project member (execute default, not a manager)', async () => {
        const res = await call(
            apiWorkspaceController.createProjectCollection,
            staffReq('u-member', { params: { id: PROJECT }, body: { name: 'Member API' } }),
        );

        expect(res.statusCode).toBe(403);
        expect(prisma.apiCollection.create).not.toHaveBeenCalled();
    });

    it('403s a client team member (only the main client manages by default)', async () => {
        const res = await call(
            apiWorkspaceController.createProjectCollection,
            clientReq('client_member', { params: { id: PROJECT }, body: { name: 'Member API' } }),
        );

        expect(res.statusCode).toBe(403);
        expect(prisma.apiCollection.create).not.toHaveBeenCalled();
    });

    it('404s for a project of another company', async () => {
        const req = staffReq('u-manager', { params: { id: PROJECT }, body: { name: 'X' } });
        req.user.companyId = OTHER_COMPANY;
        req.user.employee.companyId = OTHER_COMPANY;

        const res = await call(apiWorkspaceController.createProjectCollection, req);
        expect(res.statusCode).toBe(404);
    });

    it('400s when the name is missing or too long', async () => {
        const missing = await call(
            apiWorkspaceController.createProjectCollection,
            staffReq('u-manager', { params: { id: PROJECT }, body: {} }),
        );
        expect(missing.statusCode).toBe(400);

        const tooLong = await call(
            apiWorkspaceController.createProjectCollection,
            staffReq('u-manager', { params: { id: PROJECT }, body: { name: 'x'.repeat(201) } }),
        );
        expect(tooLong.statusCode).toBe(400);
    });
});

describe('PUT / DELETE /api/api-workspace/collections/:collectionId', () => {
    it('update needs manage: staff member is 403 by default, still 403 with only edit, allowed with manage', async () => {
        const params = { collectionId: 'col-1' };
        const denied = await call(
            apiWorkspaceController.updateCollection,
            staffReq('u-member', { params, body: { name: 'Renamed' } }),
        );
        expect(denied.statusCode).toBe(403);

        collectionGrants = [grantRow({ collectionId: 'col-1', userId: 'u-member', level: 'edit' })];
        const editDenied = await call(
            apiWorkspaceController.updateCollection,
            staffReq('u-member', { params, body: { name: 'Renamed' } }),
        );
        expect(editDenied.statusCode).toBe(403);

        collectionGrants = [grantRow({ collectionId: 'col-1', userId: 'u-member', level: 'manage' })];
        const allowed = await call(
            apiWorkspaceController.updateCollection,
            staffReq('u-member', { params, body: { name: 'Renamed' } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(allowed.body.name).toBe('Renamed');
    });

    it('delete needs manage, not edit', async () => {
        const params = { collectionId: 'col-1' };
        collectionGrants = [grantRow({ collectionId: 'col-1', userId: 'u-member', level: 'edit' })];

        const denied = await call(apiWorkspaceController.deleteCollection, staffReq('u-member', { params }));
        expect(denied.statusCode).toBe(403);

        collectionGrants = [grantRow({ collectionId: 'col-1', userId: 'u-member', level: 'manage' })];
        const blocked = await call(apiWorkspaceController.deleteCollection, staffReq('u-member', { params }));
        expect(blocked.statusCode).toBe(409);
        expect(String(blocked.body.error)).toMatch(/not empty/i);

        // Non-empty guard: force=true par hi cascade delete hoti hai.
        const forced = await call(
            apiWorkspaceController.deleteCollection,
            staffReq('u-member', { params, query: { force: 'true' } }),
        );
        expect(forced.statusCode).toBe(200);
        expect(forced.body).toEqual({ message: 'Collection deleted' });
        expect(collections.find((collection) => collection.id === 'col-1')).toBeUndefined();
    });

    it('404s for a collection of another company', async () => {
        const res = await call(
            apiWorkspaceController.updateCollection,
            staffReq('u-manager', { params: { collectionId: 'col-foreign' }, body: { name: 'Hijack' } }),
        );
        expect(res.statusCode).toBe(404);
    });

    it('404s for an unknown collection', async () => {
        const res = await call(
            apiWorkspaceController.updateCollection,
            staffReq('u-manager', { params: { collectionId: 'col-missing' }, body: { name: 'X' } }),
        );
        expect(res.statusCode).toBe(404);
    });
});

describe('folders', () => {
    it('creates a root folder as a project manager', async () => {
        const res = await call(
            apiWorkspaceController.createFolder,
            staffReq('u-manager', { params: { collectionId: 'col-1' }, body: { name: 'Billing' } }),
        );

        expect(res.statusCode).toBe(201);
        expect(res.body).toMatchObject({ collectionId: 'col-1', parentId: null, name: 'Billing' });
    });

    it('creates a nested folder under a parent of the same collection', async () => {
        const res = await call(
            apiWorkspaceController.createFolder,
            staffReq('u-manager', { params: { collectionId: 'col-1' }, body: { name: 'Super admin', parentId: 'f-1' } }),
        );

        expect(res.statusCode).toBe(201);
        expect(res.body.parentId).toBe('f-1');
    });

    it('400s when the parent folder belongs to another collection', async () => {
        const res = await call(
            apiWorkspaceController.createFolder,
            staffReq('u-manager', { params: { collectionId: 'col-1' }, body: { name: 'Bad', parentId: 'f-other' } }),
        );

        expect(res.statusCode).toBe(400);
        expect(prisma.apiFolder.create).not.toHaveBeenCalled();
    });

    it('403s folder creation for a client team member with only collection view', async () => {
        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'view' })];

        const res = await call(
            apiWorkspaceController.createFolder,
            clientReq('client_member', { params: { collectionId: 'col-1' }, body: { name: 'Nope' } }),
        );
        expect(res.statusCode).toBe(403);
    });

    it('update needs edit (folder-level grant), delete needs manage', async () => {
        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'edit' })];

        const updated = await call(
            apiWorkspaceController.updateFolder,
            clientReq('client_member', { params: { folderId: 'f-1' }, body: { name: 'Users v2' } }),
        );
        expect(updated.statusCode).toBe(200);
        expect(updated.body.name).toBe('Users v2');

        const deleteDenied = await call(
            apiWorkspaceController.deleteFolder,
            clientReq('client_member', { params: { folderId: 'f-1' } }),
        );
        expect(deleteDenied.statusCode).toBe(403);

        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'manage' })];
        const blocked = await call(
            apiWorkspaceController.deleteFolder,
            clientReq('client_member', { params: { folderId: 'f-1' } }),
        );
        expect(blocked.statusCode).toBe(409);
        expect(String(blocked.body.error)).toMatch(/not empty/i);

        // Non-empty guard: force=true par hi cascade delete hoti hai.
        const forced = await call(
            apiWorkspaceController.deleteFolder,
            clientReq('client_member', { params: { folderId: 'f-1' }, query: { force: 'true' } }),
        );
        expect(forced.statusCode).toBe(200);
        expect(forced.body).toEqual({ message: 'Folder deleted' });
    });

    it('404s for an unknown folder', async () => {
        const res = await call(
            apiWorkspaceController.updateFolder,
            staffReq('u-manager', { params: { folderId: 'f-missing' }, body: { name: 'X' } }),
        );
        expect(res.statusCode).toBe(404);
    });
});

describe('requests', () => {
    it('creates a request with an edit grant (client team member)', async () => {
        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'edit' })];

        const res = await call(
            apiWorkspaceController.createRequest,
            clientReq('client_member', {
                params: { collectionId: 'col-1' },
                body: {
                    name: 'Create user',
                    method: 'POST',
                    url: 'https://example.com/users',
                    headers: [{ key: 'Content-Type', value: 'application/json' }],
                    queryParams: [{ key: 'page', value: '1' }],
                    body: { name: 'Ada' },
                    auth: { type: 'bearer' },
                },
            }),
        );

        expect(res.statusCode).toBe(201);
        expect(res.body).toMatchObject({ collectionId: 'col-1', folderId: null, name: 'Create user', method: 'POST' });
    });

    it('403s request creation with only view access', async () => {
        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'view' })];

        const res = await call(
            apiWorkspaceController.createRequest,
            clientReq('client_member', { params: { collectionId: 'col-1' }, body: { name: 'X', method: 'GET', url: '/x' } }),
        );
        expect(res.statusCode).toBe(403);
    });

    it('400s when folderId belongs to another collection', async () => {
        const res = await call(
            apiWorkspaceController.createRequest,
            staffReq('u-manager', {
                params: { collectionId: 'col-1' },
                body: { name: 'X', method: 'GET', url: '/x', folderId: 'f-other' },
            }),
        );
        expect(res.statusCode).toBe(400);
    });

    it('validates name, method, url length and JSON field shapes', async () => {
        const base = { params: { collectionId: 'col-1' } };
        const cases: Array<Record<string, any>> = [
            { method: 'GET', url: '/x' },
            { name: 'X', method: 'FETCH', url: '/x' },
            { name: 'X', method: 'GET', url: `/${'x'.repeat(4000)}` },
            { name: 'X', method: 'GET', url: '/x', headers: { key: 'value' } },
            { name: 'X', method: 'GET', url: '/x', auth: 'bearer' },
            { name: 'X', method: 'GET', url: '/x', queryParams: 'page=1' },
        ];

        for (const body of cases) {
            const res = await call(apiWorkspaceController.createRequest, staffReq('u-manager', { ...base, body }));
            expect(res.statusCode).toBe(400);
        }
        expect(prisma.apiRequest.create).not.toHaveBeenCalled();

        // JSON array payloads (bulk POST/PUT) are intentionally allowed.
        const bulk = await call(
            apiWorkspaceController.createRequest,
            staffReq('u-manager', { ...base, body: { name: 'Bulk', method: 'POST', url: '/bulk', body: [{ id: 1 }] } }),
        );
        expect(bulk.statusCode).toBe(201);
        expect(bulk.body.body).toEqual([{ id: 1 }]);
    });

    it('updates a request through the folder-level edit grant', async () => {
        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'edit' })];

        const res = await call(
            apiWorkspaceController.updateRequest,
            clientReq('client_member', { params: { requestId: 'r-1' }, body: { name: 'List users v2', method: 'POST' } }),
        );

        expect(res.statusCode).toBe(200);
        expect(res.body).toMatchObject({ id: 'r-1', name: 'List users v2', method: 'POST' });
    });

    it('delete needs manage, not edit', async () => {
        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'edit' })];

        const denied = await call(
            apiWorkspaceController.deleteRequest,
            clientReq('client_member', { params: { requestId: 'r-1' } }),
        );
        expect(denied.statusCode).toBe(403);

        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'manage' })];
        const allowed = await call(
            apiWorkspaceController.deleteRequest,
            clientReq('client_member', { params: { requestId: 'r-1' } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(allowed.body).toEqual({ message: 'Request deleted' });
    });

    it('duplicates a request with edit access, keeping collection/folder and suffixing the name', async () => {
        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'edit' })];

        const res = await call(
            apiWorkspaceController.duplicateRequest,
            clientReq('client_member', { params: { requestId: 'r-1' } }),
        );

        expect(res.statusCode).toBe(201);
        expect(res.body).toMatchObject({ collectionId: 'col-1', folderId: 'f-1', name: 'List users copy', method: 'GET' });
        expect(res.body.id).not.toBe('r-1');
    });

    it('404s for a request of another company', async () => {
        const res = await call(
            apiWorkspaceController.updateRequest,
            staffReq('u-manager', { params: { requestId: 'r-foreign' }, body: { name: 'Hijack' } }),
        );
        expect(res.statusCode).toBe(404);
    });

    it('404s for an unknown request', async () => {
        const res = await call(
            apiWorkspaceController.deleteRequest,
            staffReq('u-manager', { params: { requestId: 'r-missing' } }),
        );
        expect(res.statusCode).toBe(404);
    });
});

describe('request responses never leak stored secrets', () => {
    const MASK = '************';

    const seedSecretRequest = () => {
        requests[0] = {
            ...requests[0],
            headers: [
                { key: 'Authorization', value: 'Bearer stored-token' },
                { key: 'X-Api-Key', value: 'stored-api-key' },
                { key: 'Content-Type', value: 'application/json' },
            ],
            auth: { type: 'bearer', token: 'stored-token' },
        };
    };

    const expectMasked = (payload: any) => {
        expect(payload.headers[0].value).toBe(MASK);
        expect(payload.headers[1].value).toBe(MASK);
        expect(payload.headers[2].value).toBe('application/json');
        expect(payload.auth).toEqual({ type: 'bearer', token: MASK });
        const serialized = JSON.stringify(payload);
        expect(serialized).not.toContain('stored-token');
        expect(serialized).not.toContain('stored-api-key');
    };

    it('create', async () => {
        const res = await call(
            apiWorkspaceController.createRequest,
            staffReq('u-manager', {
                params: { collectionId: 'col-1' },
                body: {
                    name: 'Secret create',
                    headers: [
                        { key: 'Authorization', value: 'Bearer stored-token' },
                        { key: 'X-Api-Key', value: 'stored-api-key' },
                        { key: 'Content-Type', value: 'application/json' },
                    ],
                    auth: { type: 'bearer', token: 'stored-token' },
                },
            }),
        );
        expect(res.statusCode).toBe(201);
        expectMasked(res.body);
    });

    it('update', async () => {
        seedSecretRequest();
        const res = await call(
            apiWorkspaceController.updateRequest,
            staffReq('u-manager', { params: { requestId: 'r-1' }, body: { name: 'Renamed' } }),
        );
        expect(res.statusCode).toBe(200);
        expectMasked(res.body);
    });

    it('duplicate', async () => {
        seedSecretRequest();
        const res = await call(
            apiWorkspaceController.duplicateRequest,
            staffReq('u-manager', { params: { requestId: 'r-1' } }),
        );
        expect(res.statusCode).toBe(201);
        expectMasked(res.body);
    });

    it('detail', async () => {
        seedSecretRequest();
        const res = await call(
            apiWorkspaceController.getRequestDetail,
            staffReq('u-manager', { params: { requestId: 'r-1' } }),
        );
        expect(res.statusCode).toBe(200);
        expectMasked(res.body);
    });
});

describe('request secrets at rest', () => {
    it('encrypts auth + sensitive header values, keeps non-sensitive headers plain', async () => {
        const previousKey = config.ENCRYPTION_KEY;
        config.ENCRYPTION_KEY = 'unit-test-key';
        try {
            const res = await call(
                apiWorkspaceController.createRequest,
                staffReq('u-manager', {
                    params: { collectionId: 'col-1' },
                    body: {
                        name: 'Encrypted request',
                        headers: [
                            { key: 'Authorization', value: 'raw-token' },
                            { key: 'Content-Type', value: 'application/json' },
                        ],
                        auth: { type: 'bearer', token: 'raw-token' },
                    },
                }),
            );
            expect(res.statusCode).toBe(201);

            const stored = requests.find((row) => row.name === 'Encrypted request')!;
            expect(stored.headers[0].value).toMatch(/^enc:/);
            expect(stored.headers[0].value).not.toBe('raw-token');
            expect(stored.headers[1].value).toBe('application/json');
            expect(stored.auth.token).toMatch(/^enc:/);
            expect(stored.auth.token).not.toBe('raw-token');
        } finally {
            config.ENCRYPTION_KEY = previousKey;
        }
    });
});
