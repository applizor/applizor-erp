import prisma from '@/prisma/client';
import * as apiWorkspaceController from '@/controllers/api-workspace.controller';
import { config } from '@/config/env';

// API Workspace A3 (environments) + A5 (docs) tests.
// Prisma "where-honouring" mock: controller jo where clauses banate hain wo
// fixture rows par actually apply hote hain, isliye galat filter (jo sab match
// kar de) pakda jata hai.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn() },
    employee: { findFirst: jest.fn(), findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    apiCollection: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiFolder: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiRequest: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiCollectionAccess: { findFirst: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn() },
    apiDocAccess: { findFirst: jest.fn(), findMany: jest.fn() },
    apiEnvironment: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn(),
    },
    apiDoc: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiWorkspaceSettings: { findUnique: jest.fn() },
}));

const MASK = '************';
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
let environments: Row[] = [];
let docs: Row[] = [];
let collectionGrants: Grant[] = [];
let folderGrants: Grant[] = [];
let docGrants: Row[] = [];
let seq = 0;

const grantRow = (data: Omit<Grant, 'id'>): Grant => ({ id: `grant-${++seq}`, ...data });

// ---- where-honouring mock helpers -----------------------------------------

const matchesValue = (rowValue: any, expected: any): boolean => {
    if (expected === undefined) return true;
    if (expected === null) return rowValue === null || rowValue === undefined;
    if (typeof expected === 'object' && !Array.isArray(expected)) {
        if ('in' in expected) return expected.in.includes(rowValue);
        if ('not' in expected) return rowValue !== expected.not;
    }
    return rowValue === expected;
};

const matchesWhere = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, value]) => {
        if (key === 'OR' && Array.isArray(value)) {
            return value.some((branch) => matchesWhere(row, branch));
        }
        return matchesValue(row[key], value);
    });

const applyOrder = (rows: Row[], orderBy: Row | Row[] | undefined): Row[] => {
    if (!orderBy) return rows;
    const entries = Array.isArray(orderBy)
        ? orderBy.flatMap((item) => Object.entries(item))
        : Object.entries(orderBy);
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

const updateManyRows = (rows: Row[]) =>
    jest.fn(async (args: any) => {
        const matched = rows.filter((candidate) => matchesWhere(candidate, args.where));
        matched.forEach((row) => Object.assign(row, args.data));
        return { count: matched.length };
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
    docGrants = [];

    collections = [
        { id: 'col-1', projectId: PROJECT, name: 'Main API', description: 'Core API', documentation: null, order: 1 },
        { id: 'col-foreign', projectId: OTHER_PROJECT, name: 'Foreign API', description: null, documentation: null, order: 1 },
    ];
    folders = [
        { id: 'f-1', collectionId: 'col-1', parentId: null, name: 'Users', description: null, documentation: null, order: 1 },
    ];
    requests = [
        {
            id: 'r-1', collectionId: 'col-1', folderId: 'f-1', name: 'Login', method: 'POST', url: '/auth/login',
            headers: [{ key: 'Content-Type', value: 'application/json' }],
            queryParams: [{ key: 'debug', value: '1' }],
            body: { mode: 'json', raw: '{"email":"a@b.c"}' },
            auth: { type: 'bearer', token: 'bearer-secret' },
            documentation: null, order: 1,
        },
        {
            id: 'r-2', collectionId: 'col-1', folderId: null, name: 'List keys', method: 'GET', url: '/keys',
            headers: [], queryParams: [], body: null,
            auth: { type: 'apiKey', key: 'X-API-Key', value: 'api-key-secret', addTo: 'header' },
            documentation: null, order: 2,
        },
        {
            id: 'r-foreign', collectionId: 'col-foreign', folderId: null, name: 'Foreign', method: 'GET', url: '/foreign',
            headers: null, queryParams: null, body: null, auth: null, documentation: null, order: 1,
        },
    ];
    environments = [
        {
            id: 'env-1', projectId: PROJECT, name: 'Development', scope: 'project', isActive: true,
            variables: [
                { key: 'BASE_URL', value: 'https://api.dev', secret: false },
                { key: 'API_TOKEN', value: 'stored-secret', secret: true },
            ],
        },
        { id: 'env-2', projectId: PROJECT, name: 'Production', scope: 'project', isActive: false, variables: [] },
    ];
    docs = [
        { id: 'd-1', projectId: PROJECT, parentId: null, title: 'Getting started', content: '# Intro', order: 1 },
        { id: 'd-2', projectId: PROJECT, parentId: 'd-1', title: 'Auth', content: 'Bearer tokens', order: 1 },
        { id: 'd-foreign', projectId: OTHER_PROJECT, parentId: null, title: 'Foreign doc', content: 'secret', order: 1 },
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

    (prisma.$transaction as jest.Mock).mockImplementation(async (callback: any) => callback(prisma));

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
    (prisma.employee.findUnique as jest.Mock).mockImplementation(async (args: any) => findFirst(employees, args));
    (prisma.projectMember.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(projectMembers, args));

    (prisma.apiCollection.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(collections, args));
    (prisma.apiCollection.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(collections, args));
    (prisma.apiCollection.update as jest.Mock).mockImplementation(updateRow(collections));

    (prisma.apiFolder.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(folders, args));
    (prisma.apiFolder.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(folders, args));
    (prisma.apiFolder.update as jest.Mock).mockImplementation(updateRow(folders));

    (prisma.apiRequest.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(requests, args));
    (prisma.apiRequest.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(requests, args));
    (prisma.apiRequest.update as jest.Mock).mockImplementation(updateRow(requests));

    (prisma.apiCollectionAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(collectionGrants as unknown as Row[], args),
    );
    (prisma.apiFolderAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(folderGrants as unknown as Row[], args),
    );
    (prisma.apiDocAccess.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(docGrants, args));
    (prisma.apiDocAccess.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(docGrants, args));

    (prisma.apiEnvironment.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(environments, args));
    (prisma.apiEnvironment.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(environments, args));
    (prisma.apiEnvironment.create as jest.Mock).mockImplementation(createRow(environments, 'env'));
    (prisma.apiEnvironment.update as jest.Mock).mockImplementation(updateRow(environments));
    (prisma.apiEnvironment.updateMany as jest.Mock).mockImplementation(updateManyRows(environments));
    (prisma.apiEnvironment.delete as jest.Mock).mockImplementation(deleteRow(environments));

    (prisma.apiDoc.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(docs, args));
    (prisma.apiDoc.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(docs, args));
    (prisma.apiDoc.count as jest.Mock).mockImplementation(async (args: any) =>
        docs.filter((row: any) => matchesWhere(row, args?.where)).length,
    );
    (prisma.apiDoc.create as jest.Mock).mockImplementation(createRow(docs, 'd'));
    (prisma.apiDoc.update as jest.Mock).mockImplementation(updateRow(docs));
    (prisma.apiDoc.delete as jest.Mock).mockImplementation(deleteRow(docs));
});

// ===========================================================================
// A3: Environments
// ===========================================================================

describe('environments', () => {
    it('GET lists environments for a staff project member: non-secrets visible, secrets masked', async () => {
        const res = await call(
            apiWorkspaceController.listProjectEnvironments,
            staffReq('u-member', { params: { id: PROJECT } }),
        );

        expect(res.statusCode).toBe(200);
        const dev = res.body.find((env: any) => env.id === 'env-1');
        expect(dev).toMatchObject({ id: 'env-1', name: 'Development', isActive: true });
        expect(dev.variables).toEqual([
            { key: 'BASE_URL', value: 'https://api.dev', secret: false, enabled: true, description: '', hasValue: true },
            { key: 'API_TOKEN', value: MASK, secret: true, enabled: true, description: '', hasValue: true },
        ]);
        expect(JSON.stringify(res.body)).not.toContain('stored-secret');
    });

    it('GET is project-scoped: 404 for another company, 404 for a client team member without project membership', async () => {
        const crossCompany = staffReq('u-manager', { params: { id: PROJECT } });
        crossCompany.user.companyId = OTHER_COMPANY;
        crossCompany.user.employee.companyId = OTHER_COMPANY;
        const foreign = await call(apiWorkspaceController.listProjectEnvironments, crossCompany);
        expect(foreign.statusCode).toBe(404);

        const noMembership = clientReq('client_member', { params: { id: PROJECT } });
        noMembership.portalActor.memberId = 'tm-9';
        const denied = await call(apiWorkspaceController.listProjectEnvironments, noMembership);
        expect(denied.statusCode).toBe(404);
    });

    it('POST creates an environment as a staff manager and encrypts secret values at rest', async () => {
        const previousKey = config.ENCRYPTION_KEY;
        config.ENCRYPTION_KEY = 'unit-test-key';
        try {
            const res = await call(
                apiWorkspaceController.createEnvironment,
                staffReq('u-manager', {
                    body: {
                        projectId: PROJECT,
                        name: 'Staging',
                        variables: [
                            { key: 'BASE_URL', value: 'https://staging', secret: false },
                            { key: 'API_TOKEN', value: 'super-secret', secret: true },
                        ],
                    },
                }),
            );

            expect(res.statusCode).toBe(201);
            expect(res.body).toMatchObject({ name: 'Staging', isActive: false });
            expect(res.body.variables[0]).toEqual({
                key: 'BASE_URL',
                value: 'https://staging',
                secret: false,
                enabled: true,
                description: '',
                hasValue: true,
            });
            expect(res.body.variables[1]).toEqual({
                key: 'API_TOKEN',
                value: MASK,
                secret: true,
                enabled: true,
                description: '',
                hasValue: true,
            });
            expect(JSON.stringify(res.body)).not.toContain('super-secret');

            const stored = environments.find((env) => env.name === 'Staging')!;
            expect(stored.variables[0].value).toBe('https://staging');
            expect(stored.variables[1].value).toMatch(/^enc:/);
            expect(stored.variables[1].value).not.toBe('super-secret');
        } finally {
            config.ENCRYPTION_KEY = previousKey;
        }
    });

    it('POST is allowed for a staff manager, 403 for a staff member, client team member, and main client', async () => {
        const body = { projectId: PROJECT, name: 'New env' };

        const member = await call(apiWorkspaceController.createEnvironment, staffReq('u-member', { body }));
        expect(member.statusCode).toBe(403);

        const teamMember = await call(apiWorkspaceController.createEnvironment, clientReq('client_member', { body }));
        expect(teamMember.statusCode).toBe(403);

        const mainClient = await call(apiWorkspaceController.createEnvironment, clientReq('client', { body }));
        expect(mainClient.statusCode).toBe(403);

        const manager = await call(apiWorkspaceController.createEnvironment, staffReq('u-manager', { body }));
        expect(manager.statusCode).toBe(201);
    });

    it('POST rejects a duplicate name in the same project with 409', async () => {
        const res = await call(
            apiWorkspaceController.createEnvironment,
            staffReq('u-manager', { body: { projectId: PROJECT, name: 'Development' } }),
        );

        expect(res.statusCode).toBe(409);
        expect(prisma.apiEnvironment.create).not.toHaveBeenCalled();
    });

    it('POST maps a concurrent unique-constraint violation (P2002) to 409', async () => {
        (prisma.apiEnvironment.create as jest.Mock).mockRejectedValueOnce(
            Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
        );

        const res = await call(
            apiWorkspaceController.createEnvironment,
            staffReq('u-manager', { body: { projectId: PROJECT, name: 'Racy' } }),
        );

        expect(res.statusCode).toBe(409);
    });

    it('POST validates the variables array (bad key, duplicate key, >150, wrong types)', async () => {
        const base = { projectId: PROJECT, name: 'Validated' };
        const badVariables: any[] = [
            'not-an-array',
            [{ key: '1BAD', value: 'x', secret: false }],
            [{ key: 'GOOD', value: 'x', secret: false }, { key: 'GOOD', value: 'y', secret: true }],
            [{ key: 'GOOD', value: 42, secret: false }],
            [{ key: 'GOOD', value: 'x', secret: 'yes' }],
            [{ key: 'GOOD', value: 'x' }],
            Array.from({ length: 151 }, (_, index) => ({ key: `K${index}`, value: 'x', secret: false })),
        ];

        for (const variables of badVariables) {
            const res = await call(
                apiWorkspaceController.createEnvironment,
                staffReq('u-manager', { body: { ...base, variables } }),
            );
            expect(res.statusCode).toBe(400);
        }
        expect(prisma.apiEnvironment.create).not.toHaveBeenCalled();
    });

    it('PUT preserves an existing secret when the incoming value is masked or empty', async () => {
        const params = { envId: 'env-1' };

        const masked = await call(
            apiWorkspaceController.updateEnvironment,
            staffReq('u-manager', {
                params,
                body: {
                    variables: [
                        { key: 'BASE_URL', value: 'https://api.dev', secret: false },
                        { key: 'API_TOKEN', value: MASK, secret: true },
                    ],
                },
            }),
        );
        expect(masked.statusCode).toBe(200);
        expect(masked.body.variables[1]).toEqual({
            key: 'API_TOKEN',
            value: MASK,
            secret: true,
            enabled: true,
            description: '',
            hasValue: true,
        });
        expect(environments.find((env) => env.id === 'env-1')!.variables[1].value).toBe('stored-secret');

        const empty = await call(
            apiWorkspaceController.updateEnvironment,
            staffReq('u-manager', {
                params,
                body: { variables: [{ key: 'API_TOKEN', value: '', secret: true }] },
            }),
        );
        expect(empty.statusCode).toBe(200);
        expect(environments.find((env) => env.id === 'env-1')!.variables[0].value).toBe('stored-secret');

        const replaced = await call(
            apiWorkspaceController.updateEnvironment,
            staffReq('u-manager', {
                params,
                body: { variables: [{ key: 'API_TOKEN', value: 'brand-new', secret: true }] },
            }),
        );
        expect(replaced.statusCode).toBe(200);
        expect(environments.find((env) => env.id === 'env-1')!.variables[0].value).toBe('brand-new');
    });

    it('PUT is 403 for a non-manager member and 409 on a duplicate rename', async () => {
        const denied = await call(
            apiWorkspaceController.updateEnvironment,
            staffReq('u-member', { params: { envId: 'env-1' }, body: { name: 'Renamed' } }),
        );
        expect(denied.statusCode).toBe(403);

        const conflict = await call(
            apiWorkspaceController.updateEnvironment,
            staffReq('u-manager', { params: { envId: 'env-1' }, body: { name: 'Production' } }),
        );
        expect(conflict.statusCode).toBe(409);
    });

    it('DELETE removes the environment as a manager and 403s a member', async () => {
        const denied = await call(
            apiWorkspaceController.deleteEnvironment,
            staffReq('u-member', { params: { envId: 'env-2' } }),
        );
        expect(denied.statusCode).toBe(403);

        const allowed = await call(
            apiWorkspaceController.deleteEnvironment,
            staffReq('u-manager', { params: { envId: 'env-2' } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(environments.find((env) => env.id === 'env-2')).toBeUndefined();
    });

    it('activate makes exactly one environment active', async () => {
        const res = await call(
            apiWorkspaceController.activateEnvironment,
            staffReq('u-manager', { params: { envId: 'env-2' } }),
        );

        expect(res.statusCode).toBe(200);
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(res.body).toMatchObject({ id: 'env-2', isActive: true });
        expect(environments.find((env) => env.id === 'env-1')!.isActive).toBe(false);
        expect(environments.find((env) => env.id === 'env-2')!.isActive).toBe(true);
    });
});

// ===========================================================================
// A5: Docs
// ===========================================================================

describe('docs', () => {
    it('GET returns the docs tree for a staff member and hides another project', async () => {
        const res = await call(apiWorkspaceController.listProjectDocs, staffReq('u-member', { params: { id: PROJECT } }));

        expect(res.statusCode).toBe(200);
        expect(res.body).toHaveLength(1);
        expect(res.body[0]).toMatchObject({ id: 'd-1', title: 'Getting started', parentId: null });
        expect(res.body[0].children).toHaveLength(1);
        expect(res.body[0].children[0]).toMatchObject({ id: 'd-2', title: 'Auth', parentId: 'd-1' });
        expect(JSON.stringify(res.body)).not.toContain('Foreign doc');
    });

    it('POST creates a root doc and a child doc for a manager / main client', async () => {
        const root = await call(
            apiWorkspaceController.createProjectDoc,
            staffReq('u-manager', { params: { id: PROJECT }, body: { title: 'Guides', content: '# Guides' } }),
        );
        expect(root.statusCode).toBe(201);
        expect(root.body).toMatchObject({ projectId: PROJECT, parentId: null, title: 'Guides', content: '# Guides' });
        expect(root.body.order).toBe(2);

        const child = await call(
            apiWorkspaceController.createProjectDoc,
            staffReq('u-manager', { params: { id: PROJECT }, body: { title: 'Errors', parentId: 'd-1' } }),
        );
        expect(child.statusCode).toBe(201);
        expect(child.body).toMatchObject({ parentId: 'd-1', title: 'Errors', content: '' });
    });

    it('POST is 403 for a staff member / client team member, and 400 for invalid input', async () => {
        const member = await call(
            apiWorkspaceController.createProjectDoc,
            staffReq('u-member', { params: { id: PROJECT }, body: { title: 'Nope' } }),
        );
        expect(member.statusCode).toBe(403);

        const teamMember = await call(
            apiWorkspaceController.createProjectDoc,
            clientReq('client_member', { params: { id: PROJECT }, body: { title: 'Nope' } }),
        );
        expect(teamMember.statusCode).toBe(403);

        const invalidCases = [
            {},
            { title: 'x'.repeat(201) },
            { title: 'Parent from another project', parentId: 'd-foreign' },
            { title: 'Too big', content: 'x'.repeat(200001) },
        ];
        for (const body of invalidCases) {
            const res = await call(
                apiWorkspaceController.createProjectDoc,
                staffReq('u-manager', { params: { id: PROJECT }, body }),
            );
            expect(res.statusCode).toBe(400);
        }
    });

    it('GET /docs/:docId is view-level; 404 for another company and unknown docs', async () => {
        const allowed = await call(
            apiWorkspaceController.getDoc,
            staffReq('u-member', { params: { docId: 'd-1' } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(allowed.body).toMatchObject({ id: 'd-1', content: '# Intro' });

        // d-foreign OTHER_COMPANY ke project me hai; actor co-1 staff hai -> 404.
        const foreign = await call(
            apiWorkspaceController.getDoc,
            staffReq('u-manager', { params: { docId: 'd-foreign' } }),
        );
        expect(foreign.statusCode).toBe(404);

        const missing = await call(apiWorkspaceController.getDoc, staffReq('u-manager', { params: { docId: 'd-missing' } }));
        expect(missing.statusCode).toBe(404);
    });

    it('PUT updates title/content and rejects parent cycles with 400', async () => {
        const updated = await call(
            apiWorkspaceController.updateDoc,
            staffReq('u-manager', { params: { docId: 'd-1' }, body: { title: 'Getting started v2', content: '# V2' } }),
        );
        expect(updated.statusCode).toBe(200);
        expect(updated.body).toMatchObject({ id: 'd-1', title: 'Getting started v2', content: '# V2' });

        // d-1 ko d-2 ke neeche move karna = cycle (d-2 already d-1 ka child).
        const cycle = await call(
            apiWorkspaceController.updateDoc,
            staffReq('u-manager', { params: { docId: 'd-1' }, body: { parentId: 'd-2' } }),
        );
        expect(cycle.statusCode).toBe(400);

        const selfParent = await call(
            apiWorkspaceController.updateDoc,
            staffReq('u-manager', { params: { docId: 'd-2' }, body: { parentId: 'd-2' } }),
        );
        expect(selfParent.statusCode).toBe(400);
    });

    it('PUT / DELETE are 403 for a member without manager rights', async () => {
        const put = await call(
            apiWorkspaceController.updateDoc,
            staffReq('u-member', { params: { docId: 'd-1' }, body: { title: 'Hijack' } }),
        );
        expect(put.statusCode).toBe(403);

        const del = await call(apiWorkspaceController.deleteDoc, staffReq('u-member', { params: { docId: 'd-1' } }));
        expect(del.statusCode).toBe(403);
    });

    it('DELETE removes the doc tree node as a manager', async () => {
        const res = await call(apiWorkspaceController.deleteDoc, staffReq('u-manager', { params: { docId: 'd-2' } }));

        expect(res.statusCode).toBe(200);
        expect(docs.find((doc) => doc.id === 'd-2')).toBeUndefined();
    });
});

// ===========================================================================
// A5: Request detail (auth masked) + documentation fields
// ===========================================================================

describe('request detail', () => {
    const rawAuth = (payload: any) => JSON.stringify(payload);

    it('masks bearer tokens and api-key values in auth', async () => {
        const bearer = await call(
            apiWorkspaceController.getRequestDetail,
            staffReq('u-member', { params: { requestId: 'r-1' } }),
        );
        expect(bearer.statusCode).toBe(200);
        expect(bearer.body.auth).toEqual({ type: 'bearer', token: MASK });
        expect(rawAuth(bearer.body)).not.toContain('bearer-secret');
        // Full detail: headers/params/body/docs sab present.
        expect(bearer.body.headers).toEqual([{ key: 'Content-Type', value: 'application/json' }]);
        expect(bearer.body.queryParams).toEqual([{ key: 'debug', value: '1' }]);
        expect(bearer.body.body).toEqual({ mode: 'json', raw: '{"email":"a@b.c"}' });

        const apiKey = await call(
            apiWorkspaceController.getRequestDetail,
            staffReq('u-member', { params: { requestId: 'r-2' } }),
        );
        expect(apiKey.statusCode).toBe(200);
        expect(apiKey.body.auth).toEqual({ type: 'apiKey', key: 'X-API-Key', value: MASK, addTo: 'header' });
        expect(rawAuth(apiKey.body)).not.toContain('api-key-secret');
    });

    it('is view-level: a client team member needs a grant', async () => {
        const denied = await call(
            apiWorkspaceController.getRequestDetail,
            clientReq('client_member', { params: { requestId: 'r-1' } }),
        );
        expect(denied.statusCode).toBe(403);

        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'view' })];
        const allowed = await call(
            apiWorkspaceController.getRequestDetail,
            clientReq('client_member', { params: { requestId: 'r-1' } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(allowed.body.id).toBe('r-1');
    });

    it('404s for a request of another company', async () => {
        const res = await call(
            apiWorkspaceController.getRequestDetail,
            staffReq('u-manager', { params: { requestId: 'r-foreign' } }),
        );
        expect(res.statusCode).toBe(404);
    });
});

describe('collection / folder / request documentation', () => {
    it('saves and reads documentation through the existing update endpoints', async () => {
        const collection = await call(
            apiWorkspaceController.updateCollection,
            staffReq('u-manager', { params: { collectionId: 'col-1' }, body: { documentation: '# Collection docs' } }),
        );
        expect(collection.statusCode).toBe(200);
        expect(collection.body.documentation).toBe('# Collection docs');
        expect(collections.find((row) => row.id === 'col-1')!.documentation).toBe('# Collection docs');

        const folder = await call(
            apiWorkspaceController.updateFolder,
            staffReq('u-manager', { params: { folderId: 'f-1' }, body: { documentation: 'Folder docs' } }),
        );
        expect(folder.statusCode).toBe(200);
        expect(folders.find((row) => row.id === 'f-1')!.documentation).toBe('Folder docs');

        const request = await call(
            apiWorkspaceController.updateRequest,
            staffReq('u-manager', { params: { requestId: 'r-1' }, body: { documentation: 'Request docs' } }),
        );
        expect(request.statusCode).toBe(200);
        expect(requests.find((row) => row.id === 'r-1')!.documentation).toBe('Request docs');
    });

    it('still enforces edit access on documentation writes', async () => {
        const denied = await call(
            apiWorkspaceController.updateCollection,
            staffReq('u-member', { params: { collectionId: 'col-1' }, body: { documentation: 'nope' } }),
        );
        expect(denied.statusCode).toBe(403);
    });
});

describe('multi-variable patching & scripts', () => {
    it('batch-sets and unsets multiple environment variables while preserving existing secret flags', async () => {
        const previousKey = config.ENCRYPTION_KEY;
        config.ENCRYPTION_KEY = 'unit-test-key';
        try {
            const res = await call(
                apiWorkspaceController.patchEnvironmentVariables,
                staffReq('u-manager', {
                    params: { envId: 'env-1' },
                    body: {
                        set: [
                            { key: 'API_TOKEN', value: 'fresh-secret-token' },
                            { key: 'TOKEN_USER', value: 'itlab1' },
                            { key: 'FRANCHISE_ID', value: '42' },
                        ],
                        unset: ['UNUSED_KEY'],
                    },
                }),
            );
            expect(res.statusCode).toBe(200);
            const stored = environments.find((e) => e.id === 'env-1')!;
            const apiTokenRow = stored.variables.find((v: any) => v.key === 'API_TOKEN');
            expect(apiTokenRow.secret).toBe(true);
            expect(apiTokenRow.value).toMatch(/^enc:/);
            expect(stored.variables.find((v: any) => v.key === 'TOKEN_USER').value).toBe('itlab1');
            expect(stored.variables.find((v: any) => v.key === 'FRANCHISE_ID').value).toBe('42');
            expect(res.body.variables.find((v: any) => v.key === 'API_TOKEN').value).toBe(MASK);
        } finally {
            config.ENCRYPTION_KEY = previousKey;
        }
    });

    it('denies patchEnvironmentVariables on shared project env for regular staff members without permission', async () => {
        const denied = await call(
            apiWorkspaceController.patchEnvironmentVariables,
            staffReq('u-member', {
                params: { envId: 'env-1' },
                body: { set: [{ key: 'token', value: 'abc' }] },
            }),
        );
        expect(denied.statusCode).toBe(403);
    });

    it('saves collection, folder & request scripts and returns inheritedScripts chain on getRequestDetail', async () => {
        await call(
            apiWorkspaceController.updateCollection,
            staffReq('u-manager', {
                params: { collectionId: 'col-1' },
                body: { scripts: { preRequest: 'console.log("col-pre");' } },
            }),
        );
        await call(
            apiWorkspaceController.updateFolder,
            staffReq('u-manager', {
                params: { folderId: 'f-1' },
                body: { scripts: { postResponse: 'console.log("folder-post");' } },
            }),
        );
        await call(
            apiWorkspaceController.updateRequest,
            staffReq('u-manager', {
                params: { requestId: 'r-1' },
                body: { scripts: { postResponse: 'pm.environment.set("token", pm.response.json().token);' } },
            }),
        );

        const detail = await call(
            apiWorkspaceController.getRequestDetail,
            staffReq('u-member', { params: { requestId: 'r-1' } }),
        );
        expect(detail.statusCode).toBe(200);
        expect(detail.body.scripts).toEqual({
            postResponse: 'pm.environment.set("token", pm.response.json().token);',
        });
        expect(detail.body.inheritedScripts).toEqual([
            { scope: 'collection', id: 'col-1', name: 'Main API', scripts: { preRequest: 'console.log("col-pre");' } },
            { scope: 'folder', id: 'f-1', name: 'Users', scripts: { postResponse: 'console.log("folder-post");' } },
        ]);
    });
});
