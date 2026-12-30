import prisma from '@/prisma/client';
import * as ioController from '@/controllers/api-collection-io.controller';
import apiCollectionIoRouter from '@/routes/api-collection-io.routes';
import { config } from '@/config/env';

// API Workspace A7: Postman Collection v2.1 import / export tests.
// Prisma "where-honouring" mock (A2/A3 tests jaisa): controller ke where clauses
// fixture rows par actually apply hote hain, isliye galat filter pakda jata hai.

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn() },
    employee: { findFirst: jest.fn(), findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    apiCollection: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() },
    apiFolder: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), createMany: jest.fn() },
    apiRequest: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), createMany: jest.fn() },
    apiCollectionAccess: { findFirst: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn() },
    apiEnvironment: { findFirst: jest.fn(), create: jest.fn() },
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

const resetFixtures = () => {
    seq = 0;
    collectionGrants = [];
    folderGrants = [];

    collections = [
        { id: 'col-1', projectId: PROJECT, name: 'Main API', description: null, documentation: null, order: 1 },
        { id: 'col-foreign', projectId: OTHER_PROJECT, name: 'Foreign API', description: null, documentation: null, order: 1 },
    ];
    folders = [
        { id: 'f-1', collectionId: 'col-1', parentId: null, name: 'Users', description: null, documentation: null, order: 1 },
    ];
    requests = [
        {
            id: 'r-1', collectionId: 'col-1', folderId: 'f-1', name: 'Login', method: 'POST', url: '/auth/login',
            headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }],
            queryParams: [{ key: 'debug', value: '1', enabled: true }],
            body: { mode: 'json', raw: '{"email":"a@b.c"}' },
            auth: { type: 'bearer', token: 'bearer-secret' },
            documentation: null, order: 1,
        },
        {
            id: 'r-foreign', collectionId: 'col-foreign', folderId: null, name: 'Foreign', method: 'GET', url: '/foreign',
            headers: null, queryParams: null, body: null, auth: null, documentation: null, order: 1,
        },
    ];
    environments = [];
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
    const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string>, sent: undefined };
    res.status = jest.fn((code: number) => {
        res.statusCode = code;
        return res;
    });
    res.json = jest.fn((payload: any) => {
        res.body = payload;
        return res;
    });
    res.setHeader = jest.fn((key: string, value: string) => {
        res.headers[key.toLowerCase()] = value;
        return res;
    });
    res.send = jest.fn((payload: any) => {
        res.sent = payload;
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
    query: {},
    ...overrides,
});

const clientReq = (actorType: 'client' | 'client_member', overrides: any = {}) => ({
    portalActor:
        actorType === 'client'
            ? { actorType: 'client', clientId: 'client-1', companyId: COMPANY }
            : { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY },
    params: {},
    body: {},
    query: {},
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
    (prisma.employee.findUnique as jest.Mock).mockImplementation(async (args: any) => findFirst(employees, args));
    (prisma.projectMember.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(projectMembers, args));

    (prisma.apiCollection.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(collections, args));
    (prisma.apiCollection.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(collections, args));
    (prisma.apiCollection.create as jest.Mock).mockImplementation(createRow(collections, 'newcol'));

    (prisma.apiFolder.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(folders, args));
    (prisma.apiFolder.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(folders, args));
    (prisma.apiFolder.create as jest.Mock).mockImplementation(createRow(folders, 'newf'));
    (prisma.apiFolder.createMany as jest.Mock).mockImplementation(async (args: any) => {
        const data = Array.isArray(args?.data) ? args.data : [];
        for (const item of data) {
            folders.push({ id: item.id || `newf-${++seq}`, ...item });
        }
        return { count: data.length };
    });

    (prisma.apiRequest.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(requests, args));
    (prisma.apiRequest.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(requests, args));
    (prisma.apiRequest.create as jest.Mock).mockImplementation(createRow(requests, 'newr'));
    (prisma.apiRequest.createMany as jest.Mock).mockImplementation(async (args: any) => {
        const data = Array.isArray(args?.data) ? args.data : [];
        for (const item of data) {
            requests.push({ id: `newr-${++seq}`, ...item });
        }
        return { count: data.length };
    });

    (prisma.apiCollectionAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(collectionGrants as unknown as Row[], args),
    );
    (prisma.apiFolderAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(folderGrants as unknown as Row[], args),
    );

    (prisma.apiEnvironment.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(environments, args));
    (prisma.apiEnvironment.create as jest.Mock).mockImplementation(createRow(environments, 'env'));
});

// ---- Postman fixture ------------------------------------------------------

const postmanCollection = {
    info: {
        name: 'Sample API',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: [
        {
            name: 'Users',
            item: [
                {
                    name: 'Admin',
                    item: [
                        {
                            name: 'Create user',
                            request: {
                                method: 'post',
                                header: [
                                    { key: 'Content-Type', value: 'application/json' },
                                    { key: 'X-Skip', value: '1', disabled: true },
                                ],
                                url: { raw: 'https://api.example.com/users?debug=1', query: [{ key: 'debug', value: '1' }] },
                                body: {
                                    mode: 'raw',
                                    raw: '{"email":"a@b.c"}',
                                    options: { raw: { language: 'json' } },
                                },
                                auth: { type: 'bearer', bearer: [{ key: 'token', value: 'bearer-token', type: 'string' }] },
                            },
                        },
                    ],
                },
            ],
        },
        {
            name: 'List users',
            request: {
                method: 'GET',
                header: [{ key: 'Accept', value: 'application/json' }],
                url: 'https://api.example.com/users?page=2',
            },
        },
        {
            name: 'Upload avatar',
            request: {
                method: 'POST',
                url: 'https://api.example.com/upload',
                body: {
                    mode: 'formdata',
                    formdata: [
                        { key: 'avatar', type: 'file', src: '/tmp/a.png' },
                        { key: 'caption', type: 'text', value: 'hi' },
                    ],
                },
                auth: {
                    type: 'basic',
                    basic: [
                        { key: 'username', value: 'u' },
                        { key: 'password', value: 'p' },
                    ],
                },
            },
        },
    ],
};

describe('router wiring', () => {
    it('exports an express router (mount: /api/api-workspace)', () => {
        expect(typeof apiCollectionIoRouter).toBe('function');
    });
});

describe('POST /import-postman', () => {
    it('imports a nested collection: folders, requests, headers, body, auth and query mapping', async () => {
        const res = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', { body: { projectId: PROJECT, collection: postmanCollection } }),
        );

        expect(res.statusCode).toBe(201);
        expect(res.body).toMatchObject({ folders: 2, requests: 3 });
        expect(typeof res.body.collectionId).toBe('string');
        expect(res.body.warnings).toEqual([expect.stringContaining('avatar')]);

        const collection = collections.find((row) => row.id === res.body.collectionId)!;
        expect(collection).toMatchObject({ projectId: PROJECT, name: 'Sample API' });

        const usersFolder = folders.find((row) => row.name === 'Users' && row.collectionId === collection.id)!;
        const adminFolder = folders.find((row) => row.name === 'Admin' && row.collectionId === collection.id)!;
        expect(usersFolder.parentId).toBeNull();
        expect(adminFolder.parentId).toBe(usersFolder.id);

        const createUser = requests.find((row) => row.name === 'Create user')!;
        expect(createUser).toMatchObject({
            collectionId: collection.id,
            folderId: adminFolder.id,
            method: 'POST',
            url: 'https://api.example.com/users',
            headers: [
                { key: 'Content-Type', value: 'application/json', enabled: true },
                { key: 'X-Skip', value: '1', enabled: false },
            ],
            queryParams: [{ key: 'debug', value: '1', enabled: true }],
            body: { mode: 'json', raw: '{"email":"a@b.c"}' },
            auth: { type: 'bearer', token: 'bearer-token' },
        });

        const listUsers = requests.find((row) => row.name === 'List users')!;
        expect(listUsers).toMatchObject({
            folderId: null,
            method: 'GET',
            url: 'https://api.example.com/users',
            queryParams: [{ key: 'page', value: '2', enabled: true }],
        });

        const uploadAvatar = requests.find((row) => row.name === 'Upload avatar')!;
        expect(uploadAvatar.body).toEqual({ mode: 'formdata', formdata: [{ key: 'caption', value: 'hi', enabled: true }] });
        expect(uploadAvatar.auth).toEqual({ type: 'basic', username: 'u', password: 'p' });
    });

    it('imports into the project from the project-scoped path param (no body projectId)', async () => {
        const res = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', {
                params: { id: PROJECT },
                body: { collection: { info: { name: 'Path scoped' }, item: [] } },
            }),
        );

        expect(res.statusCode).toBe(201);
        const collection = collections.find((row) => row.id === res.body.collectionId)!;
        expect(collection).toMatchObject({ projectId: PROJECT, name: 'Path scoped' });
    });

    it('skips invalid entries with warnings and imports an invalid method as GET', async () => {
        const res = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', {
                body: {
                    projectId: PROJECT,
                    collection: {
                        info: { name: 'Edge cases' },
                        item: [
                            { name: 'No URL', request: { method: 'GET' } },
                            { name: 'Bad method', request: { method: 'FETCH', url: 'https://x.test/a' } },
                            { name: '   ', request: { method: 'GET', url: 'https://x.test/b' } },
                            { name: 'Fine', request: { method: 'DELETE', url: 'https://x.test/c' } },
                        ],
                    },
                },
            }),
        );

        expect(res.statusCode).toBe(201);
        expect(res.body.requests).toBe(2);
        expect(res.body.warnings.some((warning: string) => warning.includes('No URL'))).toBe(true);
        expect(res.body.warnings.some((warning: string) => warning.includes('FETCH'))).toBe(true);

        const badMethod = requests.find((row) => row.name === 'Bad method')!;
        expect(badMethod.method).toBe('GET');
        expect(requests.find((row) => row.name === 'Fine')!.method).toBe('DELETE');
        expect(requests.some((row) => row.url === 'https://x.test/b')).toBe(false);
    });

    it('rejects more than 5000 requests with 400 and creates nothing', async () => {
        const collectionsBefore = collections.length;
        const item = Array.from({ length: 5001 }, (_, index) => ({
            name: `Request ${index}`,
            request: { method: 'GET', url: `https://x.test/${index}` },
        }));

        const res = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', { body: { projectId: PROJECT, collection: { info: { name: 'Huge' }, item } } }),
        );

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toMatch(/too many requests/i);
        expect(collections).toHaveLength(collectionsBefore);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('imports more than 500 requests (e.g. 650 requests) cleanly via batched writes', async () => {
        const item = Array.from({ length: 650 }, (_, index) => ({
            name: `Request ${index}`,
            request: { method: 'GET', url: `https://x.test/${index}` },
        }));

        const res = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', { body: { projectId: PROJECT, collection: { info: { name: 'Large API' }, item } } }),
        );

        expect(res.statusCode).toBe(201);
        expect(res.body.requests).toBe(650);
    });

    it('rejects invalid JSON with 400', async () => {
        const res = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', { body: '{ not json' }),
        );
        expect(res.statusCode).toBe(400);
    });

    it('denies a staff project member (403) and imports nothing', async () => {
        const collectionsBefore = collections.length;
        const res = await call(
            ioController.importPostmanCollection,
            staffReq('u-member', { body: { projectId: PROJECT, collection: postmanCollection } }),
        );

        expect(res.statusCode).toBe(403);
        expect(collections).toHaveLength(collectionsBefore);
    });

    it('denies both client team member and main client (staff-controlled import)', async () => {
        const deniedMember = await call(
            ioController.importPostmanCollection,
            clientReq('client_member', { body: { projectId: PROJECT, collection: postmanCollection } }),
        );
        expect(deniedMember.statusCode).toBe(403);

        const deniedMain = await call(
            ioController.importPostmanCollection,
            clientReq('client', { body: { projectId: PROJECT, collection: postmanCollection } }),
        );
        expect(deniedMain.statusCode).toBe(403);

        const allowed = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', { body: { projectId: PROJECT, collection: postmanCollection } }),
        );
        expect(allowed.statusCode).toBe(201);
    });

    it('reads the collection from a multipart file and enforces the 25MB cap', async () => {
        const buffer = Buffer.from(JSON.stringify(postmanCollection), 'utf8');
        const res = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', {
                body: { projectId: PROJECT },
                file: { buffer, size: buffer.length, originalname: 'collection.json' },
            }),
        );
        expect(res.statusCode).toBe(201);
        expect(res.body.requests).toBe(3);

        const tooBig = Buffer.alloc(25 * 1024 * 1024 + 1, 32);
        const rejected = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', {
                body: { projectId: PROJECT },
                file: { buffer: tooBig, size: tooBig.length, originalname: 'huge.json' },
            }),
        );
        expect(rejected.statusCode).toBe(400);
    });
});

describe('GET /export-postman', () => {
    it('exports a collection as Postman v2.1 JSON with an attachment filename', async () => {
        const res = await call(
            ioController.exportPostmanCollection,
            staffReq('u-manager', { query: { collectionId: 'col-1' } }),
        );

        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toBe('application/json');
        expect(res.headers['content-disposition']).toContain('main-api.postman_collection.json');

        const payload = JSON.parse(res.sent);
        expect(payload.info.name).toBe('Main API');
        expect(payload.info.schema).toBe('https://schema.getpostman.com/json/collection/v2.1.0/collection.json');

        const loginItem = payload.item[0].item[0];
        expect(payload.item[0]).toMatchObject({ name: 'Users' });
        expect(loginItem.name).toBe('Login');
        expect(loginItem.request.method).toBe('POST');
        expect(loginItem.request.url).toEqual({ raw: '/auth/login?debug=1', query: [{ key: 'debug', value: '1' }] });
        // Secrets are masked by default unless manage + ?includeSecrets=true.
        expect(loginItem.request.auth).toEqual({
            type: 'bearer',
            bearer: [{ key: 'token', value: MASK, type: 'string' }],
        });
        expect(res.sent).not.toContain('bearer-secret');

        const withSecrets = await call(
            ioController.exportPostmanCollection,
            staffReq('u-manager', { query: { collectionId: 'col-1', includeSecrets: 'true' } }),
        );
        expect(withSecrets.statusCode).toBe(200);
        const secretPayload = JSON.parse(withSecrets.sent);
        expect(secretPayload.item[0].item[0].request.auth).toEqual({
            type: 'bearer',
            bearer: [{ key: 'token', value: 'bearer-secret', type: 'string' }],
        });

        const memberSecretsDenied = await call(
            ioController.exportPostmanCollection,
            staffReq('u-member', { query: { collectionId: 'col-1', includeSecrets: 'true' } }),
        );
        expect(memberSecretsDenied.statusCode).toBe(403);
    });

    it('is 404 for a foreign collection and for a missing one', async () => {
        const foreign = await call(
            ioController.exportPostmanCollection,
            staffReq('u-manager', { query: { collectionId: 'col-foreign' } }),
        );
        expect(foreign.statusCode).toBe(404);

        const missing = await call(
            ioController.exportPostmanCollection,
            staffReq('u-manager', { query: { collectionId: 'col-missing' } }),
        );
        expect(missing.statusCode).toBe(404);
    });

    it('requires only view: a staff project member can export, a team member without a grant cannot', async () => {
        const member = await call(
            ioController.exportPostmanCollection,
            staffReq('u-member', { query: { collectionId: 'col-1' } }),
        );
        expect(member.statusCode).toBe(200);

        const denied = await call(
            ioController.exportPostmanCollection,
            clientReq('client_member', { query: { collectionId: 'col-1' } }),
        );
        expect(denied.statusCode).toBe(403);

        // Folder grant poore collection ka export nahi kholta; collection-level view chahiye.
        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'view' })];
        const folderOnly = await call(
            ioController.exportPostmanCollection,
            clientReq('client_member', { query: { collectionId: 'col-1' } }),
        );
        expect(folderOnly.statusCode).toBe(403);

        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'view' })];
        const granted = await call(
            ioController.exportPostmanCollection,
            clientReq('client_member', { query: { collectionId: 'col-1' } }),
        );
        expect(granted.statusCode).toBe(200);
    });

    it('round-trips: import then export keeps names, methods, nesting and auth', async () => {
        const imported = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', { body: { projectId: PROJECT, collection: postmanCollection } }),
        );
        expect(imported.statusCode).toBe(201);

        const exported = await call(
            ioController.exportPostmanCollection,
            staffReq('u-manager', { query: { collectionId: imported.body.collectionId } }),
        );
        expect(exported.statusCode).toBe(200);

        const payload = JSON.parse(exported.sent);
        expect(payload.info.name).toBe('Sample API');

        const flat: Array<{ name: string; method?: string }> = [];
        const walk = (items: any[]) => {
            for (const item of items ?? []) {
                if (Array.isArray(item.item)) {
                    flat.push({ name: item.name });
                    walk(item.item);
                } else if (item.request) {
                    flat.push({ name: item.name, method: item.request.method });
                }
            }
        };
        walk(payload.item);

        expect(flat).toEqual([
            { name: 'Users' },
            { name: 'Admin' },
            { name: 'Create user', method: 'POST' },
            { name: 'List users', method: 'GET' },
            { name: 'Upload avatar', method: 'POST' },
        ]);

        const createUser = requests.find((row) => row.name === 'Create user')!;
        expect(createUser.auth).toEqual({ type: 'bearer', token: 'bearer-token' });
    });
});

describe('POST /import-postman-environment', () => {
    it('imports environment variables and encrypts secret values', async () => {
        const previousKey = config.ENCRYPTION_KEY;
        config.ENCRYPTION_KEY = 'unit-test-key';
        try {
            const res = await call(
                ioController.importPostmanEnvironment,
                staffReq('u-manager', {
                    body: {
                        projectId: PROJECT,
                        environment: {
                            name: 'Imported env',
                            values: [
                                { key: 'BASE_URL', value: 'https://api.example.com', type: 'default', enabled: true },
                                { key: 'API_TOKEN', value: 'super-secret', type: 'secret', enabled: true },
                                { key: '', value: 'skip-me', type: 'default' },
                            ],
                        },
                    },
                }),
            );

            expect(res.statusCode).toBe(201);
            expect(res.body).toMatchObject({ name: 'Imported env', isActive: false });
            expect(res.body.variables).toEqual([
                { key: 'BASE_URL', value: 'https://api.example.com', secret: false, enabled: true },
                { key: 'API_TOKEN', value: MASK, secret: true, enabled: true },
            ]);
            expect(res.body.warnings).toHaveLength(1);
            expect(JSON.stringify(res.body)).not.toContain('super-secret');

            const stored = environments.find((environment) => environment.name === 'Imported env')!;
            expect(stored.variables[0]).toEqual({
                key: 'BASE_URL',
                value: 'https://api.example.com',
                secret: false,
                enabled: true,
            });
            expect(stored.variables[1].value).toMatch(/^enc:/);
            expect(stored.variables[1].value).not.toContain('super-secret');
        } finally {
            config.ENCRYPTION_KEY = previousKey;
        }
    });

    it('is 403 for a staff project member', async () => {
        const res = await call(
            ioController.importPostmanEnvironment,
            staffReq('u-member', { body: { projectId: PROJECT, environment: { name: 'X', values: [] } } }),
        );
        expect(res.statusCode).toBe(403);
    });
});

describe('Postman scripts (event prerequest/test) round-trip', () => {
    it('imports and exports collection, folder, and request event scripts', async () => {
        const imported = await call(
            ioController.importPostmanCollection,
            staffReq('u-manager', {
                body: {
                    projectId: PROJECT,
                    collection: {
                        info: { name: 'Scripted API' },
                        event: [
                            { listen: 'prerequest', script: { exec: ['console.log("col-pre");'] } },
                        ],
                        item: [
                            {
                                name: 'Auth',
                                event: [
                                    { listen: 'test', script: { exec: ['pm.response.to.be.ok;'] } },
                                ],
                                item: [
                                    {
                                        name: 'Login',
                                        event: [
                                            {
                                                listen: 'test',
                                                script: {
                                                    exec: [
                                                        'const r = pm.response.json();',
                                                        'pm.environment.set("token", "Bearer " + r.token);',
                                                    ],
                                                },
                                            },
                                        ],
                                        request: { method: 'POST', url: '{{baseUrl}}/auth/login' },
                                    },
                                ],
                            },
                        ],
                    },
                },
            }),
        );
        expect(imported.statusCode).toBe(201);

        const exported = await call(
            ioController.exportPostmanCollection,
            staffReq('u-manager', { query: { collectionId: imported.body.collectionId } }),
        );
        expect(exported.statusCode).toBe(200);
        const payload = JSON.parse(exported.sent);
        expect(payload.event).toEqual([
            { listen: 'prerequest', script: { type: 'text/javascript', exec: ['console.log("col-pre");'] } },
        ]);
        expect(payload.item[0].event).toEqual([
            { listen: 'test', script: { type: 'text/javascript', exec: ['pm.response.to.be.ok;'] } },
        ]);
        expect(payload.item[0].item[0].event).toEqual([
            {
                listen: 'test',
                script: {
                    type: 'text/javascript',
                    exec: ['const r = pm.response.json();', 'pm.environment.set("token", "Bearer " + r.token);'],
                },
            },
        ]);
    });
});
