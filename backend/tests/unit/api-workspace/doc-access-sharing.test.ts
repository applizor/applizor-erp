import prisma from '@/prisma/client';
import * as apiWorkspaceController from '@/controllers/api-workspace.controller';
import { config } from '@/config/env';
import {
    defaultDocApiAccessLevel,
    getApiAccessLevel,
    getDocAccessLevel,
    requireDocAccess,
} from '@/services/api-access.service';

// API Workspace advanced sharing: doc-level ACL (ApiDocAccess) + portal write
// surface. Prisma "where-honouring" mock: jo where clauses resolver/controller
// banate hain wo fixture rows par actually apply hote hain, isliye galat filter
// (jo sab match kar de) ya galat scope ye tests pakad lete hain.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn() },
    employee: { findFirst: jest.fn(), findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    userRole: { findMany: jest.fn() },
    user: { findFirst: jest.fn() },
    clientTeamMember: { findFirst: jest.fn() },
    apiCollection: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiFolder: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiRequest: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(), deleteMany: jest.fn() },
    apiCollectionAccess: { findFirst: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn() },
    apiDoc: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiDocAccess: { findFirst: jest.fn(), findMany: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
    apiEnvironment: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn(),
    },
    apiWorkspaceSettings: { findUnique: jest.fn() },
}));

const MASK = '************';
const COMPANY = 'co-1';
const OTHER_COMPANY = 'co-2';
const PROJECT = 'p-1';
const OTHER_PROJECT = 'p-other';

// ---- Fixtures -------------------------------------------------------------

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

const ADMIN_ROLE = {
    id: 'role-admin',
    name: 'Admin',
    companyId: null,
    isSystem: true,
    permissions: [] as Array<{ module: string; updateLevel?: string; deleteLevel?: string }>,
};
const PLAIN_ROLE = {
    id: 'role-plain',
    name: 'Employee',
    companyId: COMPANY,
    isSystem: false,
    permissions: [{ module: 'Timesheet', readLevel: 'owned' }],
};

let userRoles: Array<{ userId: string; role: typeof ADMIN_ROLE | typeof PLAIN_ROLE }> = [];

const users = [
    { id: 'u-admin', companyId: COMPANY, firstName: 'Ada', lastName: 'Admin', email: 'ada@example.com' },
    { id: 'u-member', companyId: COMPANY, firstName: 'Mo', lastName: 'Member', email: 'mo@example.com' },
    { id: 'u-foreign', companyId: OTHER_COMPANY, firstName: 'Fay', lastName: 'Foreign', email: 'fay@example.com' },
];

const clientTeamMembers = [
    { id: 'tm-1', companyId: COMPANY, clientId: 'client-1', name: 'Tina Team', email: 'tina@example.com' },
    { id: 'tm-2', companyId: COMPANY, clientId: 'client-1', name: 'Tom Team', email: 'tom@example.com' },
    { id: 'tm-other-company', companyId: OTHER_COMPANY, clientId: 'client-1', name: 'Xena', email: 'xena@example.com' },
    { id: 'tm-other-client', companyId: COMPANY, clientId: 'client-2', name: 'Yash', email: 'yash@example.com' },
];

type Row = Record<string, any>;

let collections: Row[] = [];
let folders: Row[] = [];
let requests: Row[] = [];
let docs: Row[] = [];
let environments: Row[] = [];
let collectionGrants: Row[] = [];
let folderGrants: Row[] = [];
let docGrants: Row[] = [];
let seq = 0;

const grantRow = (data: Row): Row => {
    const n = ++seq;
    return { id: `grant-${n}`, createdAt: new Date(1720000000000 + n * 1000), ...data };
};

const resetFixtures = () => {
    seq = 0;
    collectionGrants = [];
    folderGrants = [];
    docGrants = [];

    collections = [
        { id: 'col-1', projectId: PROJECT, name: 'Main API', description: null, documentation: null, order: 1 },
        { id: 'col-foreign', projectId: OTHER_PROJECT, name: 'Foreign API', description: null, documentation: null, order: 1 },
    ];
    folders = [
        { id: 'f-1', collectionId: 'col-1', parentId: null, name: 'Users', description: null, documentation: null, order: 1 },
        { id: 'f-foreign', collectionId: 'col-foreign', parentId: null, name: 'Foreign', description: null, documentation: null, order: 1 },
    ];
    requests = [
        {
            id: 'r-1',
            collectionId: 'col-1',
            folderId: 'f-1',
            name: 'Login',
            method: 'POST',
            url: '/auth/login',
            headers: [],
            queryParams: [],
            body: null,
            auth: null,
            documentation: null,
            order: 1,
        },
        {
            id: 'r-foreign',
            collectionId: 'col-foreign',
            folderId: null,
            name: 'Foreign',
            method: 'GET',
            url: '/foreign',
            headers: null,
            queryParams: null,
            body: null,
            auth: null,
            documentation: null,
            order: 1,
        },
    ];
    docs = [
        { id: 'd-1', projectId: PROJECT, parentId: null, title: 'Getting started', content: '# Intro', order: 1 },
        { id: 'd-2', projectId: PROJECT, parentId: 'd-1', title: 'Auth', content: 'Bearer tokens', order: 1 },
        { id: 'd-3', projectId: PROJECT, parentId: null, title: 'Deploy', content: '# Deploy', order: 2 },
        { id: 'd-foreign', projectId: OTHER_PROJECT, parentId: null, title: 'Foreign doc', content: 'secret', order: 1 },
    ];
    environments = [
        {
            id: 'env-1',
            projectId: PROJECT,
            name: 'Development',
            isActive: true,
            variables: [
                { key: 'BASE_URL', value: 'https://api.dev', secret: false },
                { key: 'API_TOKEN', value: 'stored-secret', secret: true },
            ],
        },
        { id: 'env-2', projectId: PROJECT, name: 'Production', isActive: false, variables: [] },
        { id: 'env-foreign', projectId: OTHER_PROJECT, name: 'Foreign', isActive: false, variables: [] },
    ];
};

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
        if (key === 'clientTeamMember' && value && typeof value === 'object') {
            const member = row.clientTeamMemberId
                ? clientTeamMembers.find((m) => m.id === row.clientTeamMemberId) ?? null
                : null;
            return member !== null && matchesWhere(member as Row, value as Row);
        }
        return matchesValue(row[key], value);
    });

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

const createRow = (getRows: () => Row[], prefix: string) =>
    jest.fn(async (args: any) => {
        const rows = getRows();
        const row: Row = { id: `${prefix}-${++seq}`, ...args.data };
        rows.push(row);
        return { ...row };
    });

const updateRow = (getRows: () => Row[]) =>
    jest.fn(async (args: any) => {
        const row = getRows().find((candidate) => matchesWhere(candidate, args.where));
        if (!row) throw new Error('Record not found');
        Object.assign(row, args.data);
        return { ...row };
    });

const deleteRow = (getRows: () => Row[]) =>
    jest.fn(async (args: any) => {
        const rows = getRows();
        const index = rows.findIndex((candidate) => matchesWhere(candidate, args.where));
        if (index === -1) throw new Error('Record not found');
        return rows.splice(index, 1)[0];
    });

/** Prisma upsert: compound unique where ({docId_userId} etc.) honour hota hai. */
const upsertRow = (getRows: () => Row[], prefix: string) =>
    jest.fn(async (args: any) => {
        const rows = getRows();
        const entry = Object.entries(args.where ?? {}).find(([key]) => key.includes('_')) as
            | [string, Row]
            | undefined;
        if (!entry) throw new Error('upsert mock: compound unique where missing');
        const [, compound] = entry;

        const existing = rows.find((row) => matchesWhere(row, compound));
        if (existing) {
            Object.assign(existing, args.update);
            return { ...existing };
        }
        const created: Row = { id: `${prefix}-${++seq}`, createdAt: new Date(), ...args.create };
        rows.push(created);
        return { ...created };
    });

/** findMany with included user/clientTeamMember relations resolved from fixtures. */
const findDocGrantRows = () =>
    jest.fn(async (args: any = {}) => {
        const ordered = findMany(docGrants, args);
        const include = args?.include ?? {};
        return ordered.map((row) => {
            const copy: Row = { ...row };
            if (include.user) {
                copy.user = row.userId ? users.find((user) => user.id === row.userId) ?? null : null;
            }
            if (include.clientTeamMember) {
                copy.clientTeamMember = row.clientTeamMemberId
                    ? clientTeamMembers.find((member) => member.id === row.clientTeamMemberId) ?? null
                    : null;
            }
            return copy;
        });
    });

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
        employee: employeeIdByUserId[userId] ? { id: employeeIdByUserId[userId], companyId: COMPANY } : null,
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

// ---- per-test mock wiring ------------------------------------------------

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

    userRoles = [
        { userId: 'u-admin', role: ADMIN_ROLE },
        { userId: 'u-manager', role: PLAIN_ROLE },
        { userId: 'u-member', role: PLAIN_ROLE },
        { userId: 'u-outsider', role: PLAIN_ROLE },
    ];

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

    (prisma.employee.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(employees as Row[], args));
    (prisma.employee.findUnique as jest.Mock).mockImplementation(async (args: any) => findFirst(employees as Row[], args));
    (prisma.projectMember.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(projectMembers as Row[], args),
    );

    (prisma.userRole.findMany as jest.Mock).mockImplementation(async (args: any) => {
        const where = args?.where ?? {};
        const roleWhere = where.role ?? {};
        return userRoles
            .filter((ur) => where.userId === undefined || ur.userId === where.userId)
            .filter((ur) => {
                if (!roleWhere.OR) return true;
                return roleWhere.OR.some((cond: any) =>
                    Object.entries(cond).every(([key, value]) => value === undefined || (ur.role as any)[key] === value),
                );
            })
            .map((ur) => ({ role: ur.role }));
    });

    (prisma.user.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(users as Row[], args));
    (prisma.clientTeamMember.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(clientTeamMembers as Row[], args),
    );

    (prisma.apiCollection.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(collections, args));
    (prisma.apiCollection.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(collections, args));
    (prisma.apiCollection.create as jest.Mock).mockImplementation(createRow(() => collections, 'col'));
    (prisma.apiCollection.update as jest.Mock).mockImplementation(updateRow(() => collections));
    (prisma.apiCollection.delete as jest.Mock).mockImplementation(deleteRow(() => collections));

    (prisma.apiFolder.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(folders, args));
    (prisma.apiFolder.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(folders, args));
    (prisma.apiFolder.count as jest.Mock).mockImplementation(async (args: any) =>
        folders.filter((row: any) => Object.entries(args?.where ?? {}).every(([key, value]) => row[key] === value)).length,
    );
    (prisma.apiFolder.create as jest.Mock).mockImplementation(createRow(() => folders, 'f'));
    (prisma.apiFolder.update as jest.Mock).mockImplementation(updateRow(() => folders));
    (prisma.apiFolder.delete as jest.Mock).mockImplementation(deleteRow(() => folders));

    (prisma.apiRequest.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(requests, args));
    (prisma.apiRequest.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(requests, args));
    (prisma.apiRequest.count as jest.Mock).mockImplementation(async (args: any) =>
        requests.filter((row: any) => Object.entries(args?.where ?? {}).every(([key, value]) => row[key] === value)).length,
    );
    (prisma.apiRequest.create as jest.Mock).mockImplementation(createRow(() => requests, 'r'));
    (prisma.apiRequest.update as jest.Mock).mockImplementation(updateRow(() => requests));
    (prisma.apiRequest.delete as jest.Mock).mockImplementation(deleteRow(() => requests));
    (prisma.apiRequest.deleteMany as jest.Mock).mockImplementation(async (args: any) => {
        const before = requests.length;
        requests = requests.filter((candidate) => !matchesWhere(candidate, args?.where));
        return { count: before - requests.length };
    });

    (prisma.apiCollectionAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(collectionGrants, args),
    );
    (prisma.apiFolderAccess.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(folderGrants, args));

    (prisma.apiDoc.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(docs, args));
    (prisma.apiDoc.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(docs, args));
    (prisma.apiDoc.count as jest.Mock).mockImplementation(async (args: any) =>
        docs.filter((row: any) => matchesWhere(row, args?.where)).length,
    );
    (prisma.apiDoc.create as jest.Mock).mockImplementation(createRow(() => docs, 'd'));
    (prisma.apiDoc.update as jest.Mock).mockImplementation(updateRow(() => docs));
    (prisma.apiDoc.delete as jest.Mock).mockImplementation(deleteRow(() => docs));

    (prisma.apiDocAccess.findFirst as jest.Mock).mockImplementation(async (args: any) => {
        const row = findFirst(docGrants, args);
        if (!row) return null;
        const copy: Row = { ...row };
        if (args?.include?.clientTeamMember) {
            copy.clientTeamMember = row.clientTeamMemberId
                ? clientTeamMembers.find((member) => member.id === row.clientTeamMemberId) ?? null
                : null;
        }
        return copy;
    });
    (prisma.apiDocAccess.findMany as jest.Mock).mockImplementation(findDocGrantRows());
    (prisma.apiDocAccess.upsert as jest.Mock).mockImplementation(upsertRow(() => docGrants, 'dgrant'));
    (prisma.apiDocAccess.delete as jest.Mock).mockImplementation(deleteRow(() => docGrants));

    (prisma.apiEnvironment.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(environments, args));
    (prisma.apiEnvironment.findMany as jest.Mock).mockImplementation(async (args: any) => findMany(environments, args));
    (prisma.apiEnvironment.create as jest.Mock).mockImplementation(createRow(() => environments, 'env'));
    (prisma.apiEnvironment.update as jest.Mock).mockImplementation(updateRow(() => environments));
    (prisma.apiEnvironment.updateMany as jest.Mock).mockImplementation(
        jest.fn(async (args: any) => {
            const matched = environments.filter((row) => matchesWhere(row, args.where));
            matched.forEach((row) => Object.assign(row, args.data));
            return { count: matched.length };
        }),
    );
    (prisma.apiEnvironment.delete as jest.Mock).mockImplementation(deleteRow(() => environments));
});

// ===========================================================================
// 1. Resolver: doc inheritance + defaults
// ===========================================================================

describe('doc access resolver', () => {
    const staffManager = { kind: 'staff' as const, userId: 'u-manager', companyId: COMPANY };
    const staffMember = { kind: 'staff' as const, userId: 'u-member', companyId: COMPANY };
    const staffAdmin = { kind: 'staff' as const, userId: 'u-admin', companyId: COMPANY };
    const staffOutsider = { kind: 'staff' as const, userId: 'u-outsider', companyId: COMPANY };
    const mainClient = { kind: 'client' as const, clientId: 'client-1', companyId: COMPANY };
    const clientMember = { kind: 'client_member' as const, clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY };

    it('defaults: project member sees docs (view), staff admin manage, main client and client member none', async () => {
        await expect(defaultDocApiAccessLevel(staffMember, PROJECT)).resolves.toBe('view');
        await expect(defaultDocApiAccessLevel(staffManager, PROJECT)).resolves.toBe('manage');
        await expect(defaultDocApiAccessLevel(staffAdmin, PROJECT)).resolves.toBe('manage');
        await expect(defaultDocApiAccessLevel(mainClient, PROJECT)).resolves.toBeNull();
        await expect(defaultDocApiAccessLevel(clientMember, PROJECT)).resolves.toBeNull();
        await expect(defaultDocApiAccessLevel(staffOutsider, PROJECT)).resolves.toBeNull();
    });

    it('a doc grant beats the default for a staff member', async () => {
        docGrants = [grantRow({ docId: 'd-1', userId: 'u-member', level: 'edit' })];

        await expect(getDocAccessLevel(staffMember, 'd-1')).resolves.toBe('edit');
        // Same member, another doc: default view.
        await expect(getDocAccessLevel(staffMember, 'd-2')).resolves.toBe('view');
    });

    it('a doc grant gives a client team member access; without it the default is none', async () => {
        await expect(getDocAccessLevel(clientMember, 'd-1')).resolves.toBeNull();

        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'execute' })];
        await expect(getDocAccessLevel(clientMember, 'd-1')).resolves.toBe('execute');
        await expect(getDocAccessLevel(clientMember, 'd-2')).resolves.toBeNull();
    });

    it('collection and folder grants are unrelated to docs', async () => {
        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'manage' })];
        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'manage' })];

        // Collection access is manage, but the doc default stays none.
        await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-1' })).resolves.toBe(
            'manage',
        );
        await expect(getDocAccessLevel(clientMember, 'd-1')).resolves.toBeNull();
    });

    it('a doc grant does not leak into collection access', async () => {
        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'manage' })];

        await expect(getDocAccessLevel(clientMember, 'd-1')).resolves.toBe('manage');
        await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBeNull();
    });

    it("a doc grant on another project's doc does not leak", async () => {
        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'manage' })];

        await expect(getDocAccessLevel(clientMember, 'd-foreign')).resolves.toBeNull();
    });

    it('unknown and cross-company docs resolve to null (no existence leak)', async () => {
        await expect(getDocAccessLevel(staffManager, 'd-missing')).resolves.toBeNull();
        await expect(getDocAccessLevel(staffManager, 'd-foreign')).resolves.toBeNull();
        await expect(getDocAccessLevel({ ...staffManager, companyId: OTHER_COMPANY }, 'd-1')).resolves.toBeNull();
    });

    it('legacy invalid levels are not grants', async () => {
        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'none' })];

        await expect(getDocAccessLevel(clientMember, 'd-1')).resolves.toBeNull();
    });

    it('requireDocAccess enforces the level: 403 low, 404 unknown/cross-company', async () => {
        await expect(requireDocAccess(staffMember, 'd-1', 'view')).resolves.toBe('view');
        await expect(requireDocAccess(staffMember, 'd-1', 'edit')).rejects.toMatchObject({ statusCode: 403 });

        docGrants = [grantRow({ docId: 'd-1', userId: 'u-member', level: 'manage' })];
        await expect(requireDocAccess(staffMember, 'd-1', 'manage')).resolves.toBe('manage');

        await expect(requireDocAccess(staffManager, 'd-missing', 'view')).rejects.toMatchObject({ statusCode: 404 });
        await expect(requireDocAccess(staffManager, 'd-foreign', 'view')).rejects.toMatchObject({ statusCode: 404 });
    });
});

// ===========================================================================
// 2. Doc listing: effective-level filtering (hidden = not listed)
// ===========================================================================

describe('listProjectDocs filtering', () => {
    const titles = (nodes: any[]): string[] =>
        nodes.flatMap((node) => [node.title, ...titles(node.children ?? [])]);

    it('staff project member sees the whole project doc tree with view', async () => {
        const res = await call(apiWorkspaceController.listProjectDocs, staffReq('u-member', { params: { id: PROJECT } }));

        expect(res.statusCode).toBe(200);
        expect(titles(res.body)).toEqual(['Getting started', 'Auth', 'Deploy']);
        expect(res.body[0]).toMatchObject({ id: 'd-1', myAccess: 'view' });
        expect(res.body[0].children[0]).toMatchObject({ id: 'd-2', myAccess: 'view' });
    });

    it('main client sees nothing by default (staff-controlled)', async () => {
        const res = await call(apiWorkspaceController.listProjectDocs, clientReq('client', { params: { id: PROJECT } }));

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual([]);
    });

    it('client team member without a grant sees nothing', async () => {
        const res = await call(
            apiWorkspaceController.listProjectDocs,
            clientReq('client_member', { params: { id: PROJECT } }),
        );

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual([]);
    });

    it('client team member sees only the granted doc subtree (ancestor kept as container)', async () => {
        docGrants = [grantRow({ docId: 'd-2', clientTeamMemberId: 'tm-1', level: 'view' })];

        const res = await call(
            apiWorkspaceController.listProjectDocs,
            clientReq('client_member', { params: { id: PROJECT } }),
        );

        expect(res.statusCode).toBe(200);
        expect(titles(res.body)).toEqual(['Getting started', 'Auth']);
        expect(res.body[0]).toMatchObject({ id: 'd-1', myAccess: null });
        expect(res.body[0].children[0]).toMatchObject({ id: 'd-2', myAccess: 'view' });
    });

    it("does not list another company's docs (404 from the project gate)", async () => {
        const req = staffReq('u-manager', { params: { id: OTHER_PROJECT } });
        const res = await call(apiWorkspaceController.listProjectDocs, req);

        expect(res.statusCode).toBe(404);
    });
});

// ===========================================================================
// 3. Doc read / update / delete levels
// ===========================================================================

describe('doc read / update / delete levels', () => {
    it('getDoc needs view: member OK, client team member denied without grant, allowed with view grant', async () => {
        const member = await call(apiWorkspaceController.getDoc, staffReq('u-member', { params: { docId: 'd-1' } }));
        expect(member.statusCode).toBe(200);

        const denied = await call(
            apiWorkspaceController.getDoc,
            clientReq('client_member', { params: { docId: 'd-1' } }),
        );
        expect(denied.statusCode).toBe(403);

        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'view' })];
        const allowed = await call(
            apiWorkspaceController.getDoc,
            clientReq('client_member', { params: { docId: 'd-1' } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(allowed.body).toMatchObject({ id: 'd-1', content: '# Intro' });
    });

    it('getDoc 404s for another company and unknown docs', async () => {
        const foreign = await call(apiWorkspaceController.getDoc, staffReq('u-manager', { params: { docId: 'd-foreign' } }));
        expect(foreign.statusCode).toBe(404);

        const missing = await call(apiWorkspaceController.getDoc, staffReq('u-manager', { params: { docId: 'd-missing' } }));
        expect(missing.statusCode).toBe(404);
    });

    it('updateDoc needs edit: view denied, edit grant allowed', async () => {
        const denied = await call(
            apiWorkspaceController.updateDoc,
            staffReq('u-member', { params: { docId: 'd-1' }, body: { title: 'Hijack' } }),
        );
        expect(denied.statusCode).toBe(403);

        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'edit' })];
        const allowed = await call(
            apiWorkspaceController.updateDoc,
            clientReq('client_member', { params: { docId: 'd-1' }, body: { title: 'Edited by member' } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(allowed.body.title).toBe('Edited by member');
    });

    it('deleteDoc needs manage: edit grant denied, manage grant allowed', async () => {
        docGrants = [grantRow({ docId: 'd-3', clientTeamMemberId: 'tm-1', level: 'edit' })];
        const denied = await call(
            apiWorkspaceController.deleteDoc,
            clientReq('client_member', { params: { docId: 'd-3' } }),
        );
        expect(denied.statusCode).toBe(403);

        docGrants = [grantRow({ docId: 'd-3', clientTeamMemberId: 'tm-1', level: 'manage' })];
        const allowed = await call(
            apiWorkspaceController.deleteDoc,
            clientReq('client_member', { params: { docId: 'd-3' } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(docs.find((doc) => doc.id === 'd-3')).toBeUndefined();
    });

    it('createProjectDoc: root needs the project-level default, child needs edit on the parent', async () => {
        const rootDenied = await call(
            apiWorkspaceController.createProjectDoc,
            staffReq('u-member', { params: { id: PROJECT }, body: { title: 'Nope' } }),
        );
        expect(rootDenied.statusCode).toBe(403);

        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'edit' })];
        const child = await call(
            apiWorkspaceController.createProjectDoc,
            clientReq('client_member', { params: { id: PROJECT }, body: { title: 'Child', parentId: 'd-1' } }),
        );
        expect(child.statusCode).toBe(201);
        expect(child.body).toMatchObject({ projectId: PROJECT, parentId: 'd-1', title: 'Child' });

        const foreignParent = await call(
            apiWorkspaceController.createProjectDoc,
            staffReq('u-manager', { params: { id: PROJECT }, body: { title: 'Bad', parentId: 'd-foreign' } }),
        );
        expect(foreignParent.statusCode).toBe(400);
    });
});

// ===========================================================================
// 4. Doc access grants (manage-only, upsert/revoke, cross-company 404)
// ===========================================================================

describe('doc access grants', () => {
    it('manage-only: project member (view) is 403 on list/grant/revoke', async () => {
        const list = await call(apiWorkspaceController.listDocAccess, staffReq('u-member', { params: { docId: 'd-1' } }));
        expect(list.statusCode).toBe(403);

        const grant = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-member', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );
        expect(grant.statusCode).toBe(403);
        expect(docGrants).toEqual([]);

        const revoke = await call(
            apiWorkspaceController.revokeDocAccess,
            staffReq('u-member', { params: { docId: 'd-1', grantId: 'grant-x' } }),
        );
        expect(revoke.statusCode).toBe(403);
    });

    it('staff manager grants and upserts by identity instead of duplicating', async () => {
        const first = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-manager', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );
        expect(first.statusCode).toBe(200);
        expect(docGrants).toHaveLength(1);
        expect(docGrants[0]).toMatchObject({
            docId: 'd-1',
            clientTeamMemberId: 'tm-2',
            level: 'view',
            grantedById: 'u-manager',
        });

        const existingId = docGrants[0].id;
        const second = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-manager', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-2', level: 'edit' } }),
        );
        expect(second.statusCode).toBe(200);
        expect(docGrants).toHaveLength(1);
        expect(docGrants[0]).toMatchObject({ id: existingId, level: 'edit' });
    });

    it('blocks main client from granting/listing doc access (staff-only)', async () => {
        const grant = await call(
            apiWorkspaceController.grantDocAccess,
            clientReq('client', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-2', level: 'execute' } }),
        );
        expect(grant.statusCode).toBe(403);

        const list = await call(apiWorkspaceController.listDocAccess, clientReq('client', { params: { docId: 'd-1' } }));
        expect(list.statusCode).toBe(403);
    });

    it('blocks client team member from granting doc access even with manage doc grant (staff-only)', async () => {
        const denied = await call(
            apiWorkspaceController.grantDocAccess,
            clientReq('client_member', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );
        expect(denied.statusCode).toBe(403);

        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'manage' })];
        const stillDenied = await call(
            apiWorkspaceController.grantDocAccess,
            clientReq('client_member', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );
        expect(stillDenied.statusCode).toBe(403);
        expect(docGrants.filter((grant) => grant.clientTeamMemberId === 'tm-2')).toHaveLength(0);
    });

    it('revokes a grant scoped to the doc; a grant of another doc is 404', async () => {
        docGrants = [
            grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-2', level: 'view' }),
            grantRow({ docId: 'd-2', clientTeamMemberId: 'tm-2', level: 'view' }),
        ];
        const [own, foreign] = docGrants;

        const wrongScope = await call(
            apiWorkspaceController.revokeDocAccess,
            staffReq('u-manager', { params: { docId: 'd-1', grantId: foreign.id } }),
        );
        expect(wrongScope.statusCode).toBe(404);

        const deleted = await call(
            apiWorkspaceController.revokeDocAccess,
            staffReq('u-manager', { params: { docId: 'd-1', grantId: own.id } }),
        );
        expect(deleted.statusCode).toBe(200);
        expect(docGrants.map((grant) => grant.id)).toEqual([foreign.id]);
    });

    it('404s for another company doc on list/grant/revoke (no existence leak)', async () => {
        const params = { docId: 'd-foreign' };

        const list = await call(apiWorkspaceController.listDocAccess, staffReq('u-manager', { params }));
        expect(list.statusCode).toBe(404);

        const grant = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-manager', { params, body: { clientTeamMemberId: 'tm-1', level: 'view' } }),
        );
        expect(grant.statusCode).toBe(404);

        const revoke = await call(
            apiWorkspaceController.revokeDocAccess,
            staffReq('u-manager', { params: { ...params, grantId: 'grant-x' } }),
        );
        expect(revoke.statusCode).toBe(404);
        expect(docGrants).toEqual([]);
    });

    it('validates exactly one target, a known level, and same-company targets', async () => {
        const both = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-manager', {
                params: { docId: 'd-1' },
                body: { userId: 'u-member', clientTeamMemberId: 'tm-1', level: 'view' },
            }),
        );
        expect(both.statusCode).toBe(400);

        const badLevel = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-manager', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-1', level: 'admin' } }),
        );
        expect(badLevel.statusCode).toBe(400);

        const foreignTarget = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-manager', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-other-company', level: 'view' } }),
        );
        expect(foreignTarget.statusCode).toBe(400);

        const clientStaffTarget = await call(
            apiWorkspaceController.grantDocAccess,
            clientReq('client', { params: { docId: 'd-1' }, body: { userId: 'u-member', level: 'view' } }),
        );
        expect(clientStaffTarget.statusCode).toBe(403);

        expect(docGrants).toEqual([]);
    });

    it('blocks client team member actor from granting outside or inside team (staff-only)', async () => {
        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'manage' })];

        const otherClient = await call(
            apiWorkspaceController.grantDocAccess,
            clientReq('client_member', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-other-client', level: 'view' } }),
        );
        expect(otherClient.statusCode).toBe(403);

        const staffTarget = await call(
            apiWorkspaceController.grantDocAccess,
            clientReq('client_member', { params: { docId: 'd-1' }, body: { userId: 'u-member', level: 'view' } }),
        );
        expect(staffTarget.statusCode).toBe(403);
    });

    it('rejects lowering your own doc grant below manage (staff admin default manage)', async () => {
        const res = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-admin', { params: { docId: 'd-1' }, body: { userId: 'u-admin', level: 'edit' } }),
        );

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toMatch(/cannot lower your own access below manage/i);
        expect(docGrants).toEqual([]);
    });

    it('rejects revoking your own manage doc grant when the fallback is below manage; allows it when default is manage', async () => {
        docGrants = [grantRow({ docId: 'd-1', userId: 'u-member', level: 'manage' })];
        const denied = await call(
            apiWorkspaceController.revokeDocAccess,
            staffReq('u-member', { params: { docId: 'd-1', grantId: docGrants[0].id } }),
        );
        expect(denied.statusCode).toBe(400);
        expect(docGrants).toHaveLength(1);

        docGrants = [grantRow({ docId: 'd-2', userId: 'u-admin', level: 'manage' })];
        const allowed = await call(
            apiWorkspaceController.revokeDocAccess,
            staffReq('u-admin', { params: { docId: 'd-2', grantId: docGrants[0].id } }),
        );
        expect(allowed.statusCode).toBe(200);
        expect(docGrants).toEqual([]);
    });

    it('blocks client team member from lowering or revoking doc grants (staff-only)', async () => {
        docGrants = [grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'manage' })];

        const lowered = await call(
            apiWorkspaceController.grantDocAccess,
            clientReq('client_member', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-1', level: 'edit' } }),
        );
        expect(lowered.statusCode).toBe(403);

        const revoked = await call(
            apiWorkspaceController.revokeDocAccess,
            clientReq('client_member', { params: { docId: 'd-1', grantId: docGrants[0].id } }),
        );
        expect(revoked.statusCode).toBe(403);
        expect(docGrants).toHaveLength(1);
    });

    it('staff manager can grant and revoke team doc grants', async () => {
        const grant = await call(
            apiWorkspaceController.grantDocAccess,
            staffReq('u-manager', { params: { docId: 'd-1' }, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );
        expect(grant.statusCode).toBe(200);

        const revoke = await call(
            apiWorkspaceController.revokeDocAccess,
            staffReq('u-manager', { params: { docId: 'd-1', grantId: docGrants[0].id } }),
        );
        expect(revoke.statusCode).toBe(200);
        expect(docGrants).toEqual([]);
    });

    it('portal GET returns only own level (never full list) for portal actors', async () => {
        docGrants = [
            grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-2', level: 'edit' }),
            grantRow({ docId: 'd-1', clientTeamMemberId: 'tm-1', level: 'view' }),
        ];

        const member = await call(
            apiWorkspaceController.listDocAccessForActor,
            clientReq('client_member', { params: { docId: 'd-1' } }),
        );
        expect(member.statusCode).toBe(200);
        expect(member.body).toEqual({ docId: 'd-1', level: 'view' });

        const mainClient = await call(
            apiWorkspaceController.listDocAccessForActor,
            clientReq('client', { params: { docId: 'd-1' } }),
        );
        expect(mainClient.statusCode).toBe(403);
    });
});

// ===========================================================================
// 5. Portal write surface (same handlers, portal actor)
// ===========================================================================

describe('portal write surface', () => {
    it('folder create needs edit: view/execute denied, edit allowed', async () => {
        const params = { collectionId: 'col-1' };

        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'view' })];
        const viewDenied = await call(
            apiWorkspaceController.createFolder,
            clientReq('client_member', { params, body: { name: 'Nope' } }),
        );
        expect(viewDenied.statusCode).toBe(403);

        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'execute' })];
        const executeDenied = await call(
            apiWorkspaceController.createFolder,
            clientReq('client_member', { params, body: { name: 'Nope' } }),
        );
        expect(executeDenied.statusCode).toBe(403);

        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'edit' })];
        const allowed = await call(
            apiWorkspaceController.createFolder,
            clientReq('client_member', { params, body: { name: 'By member' } }),
        );
        expect(allowed.statusCode).toBe(201);
        expect(allowed.body).toMatchObject({ collectionId: 'col-1', name: 'By member' });
    });

    it('folder update needs edit and delete needs manage', async () => {
        folderGrants = [grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'edit' })];

        const updated = await call(
            apiWorkspaceController.updateFolder,
            clientReq('client_member', { params: { folderId: 'f-1' }, body: { name: 'Users v2' } }),
        );
        expect(updated.statusCode).toBe(200);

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

        // Non-empty guard: force=true par hi delete.
        const deleted = await call(
            apiWorkspaceController.deleteFolder,
            clientReq('client_member', { params: { folderId: 'f-1' }, query: { force: 'true' } }),
        );
        expect(deleted.statusCode).toBe(200);
    });

    it('request create/update need edit, delete needs manage', async () => {
        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'edit' })];

        const created = await call(
            apiWorkspaceController.createRequest,
            clientReq('client_member', {
                params: { collectionId: 'col-1' },
                body: { name: 'Ping', method: 'GET', url: 'https://example.com/ping' },
            }),
        );
        expect(created.statusCode).toBe(201);
        const requestId = created.body.id;

        const updated = await call(
            apiWorkspaceController.updateRequest,
            clientReq('client_member', { params: { requestId }, body: { name: 'Ping v2' } }),
        );
        expect(updated.statusCode).toBe(200);

        const deleteDenied = await call(
            apiWorkspaceController.deleteRequest,
            clientReq('client_member', { params: { requestId } }),
        );
        expect(deleteDenied.statusCode).toBe(403);

        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'manage' })];
        const deleted = await call(
            apiWorkspaceController.deleteRequest,
            clientReq('client_member', { params: { requestId } }),
        );
        expect(deleted.statusCode).toBe(200);
    });

    it('doc update/delete through the portal follow doc grants', async () => {
        docGrants = [grantRow({ docId: 'd-2', clientTeamMemberId: 'tm-1', level: 'edit' })];

        const updated = await call(
            apiWorkspaceController.updateDoc,
            clientReq('client_member', { params: { docId: 'd-2' }, body: { content: 'Updated' } }),
        );
        expect(updated.statusCode).toBe(200);

        docGrants = [grantRow({ docId: 'd-2', clientTeamMemberId: 'tm-1', level: 'manage' })];
        const deleted = await call(
            apiWorkspaceController.deleteDoc,
            clientReq('client_member', { params: { docId: 'd-2' } }),
        );
        expect(deleted.statusCode).toBe(200);
    });

    it('environment create prefers the project id from the route over the body', async () => {
        const res = await call(
            apiWorkspaceController.createEnvironment,
            staffReq('u-manager', {
                params: { id: PROJECT },
                body: { projectId: OTHER_PROJECT, name: 'Scoped', variables: [{ key: 'K', value: 'v', secret: false }] },
            }),
        );

        expect(res.statusCode).toBe(201);
        const created = environments.find((env) => env.name === 'Scoped')!;
        expect(created.projectId).toBe(PROJECT);
    });

    it('environment mutations are staff-manager only: client member 403, staff member 403, main client 403, staff manager allowed', async () => {
        const body = { projectId: PROJECT, name: 'New env' };

        const clientMember = await call(
            apiWorkspaceController.createEnvironment,
            clientReq('client_member', { params: { id: PROJECT }, body }),
        );
        expect(clientMember.statusCode).toBe(403);

        const staffMember = await call(
            apiWorkspaceController.createEnvironment,
            staffReq('u-member', { params: { id: PROJECT }, body }),
        );
        expect(staffMember.statusCode).toBe(403);

        const mainClient = await call(
            apiWorkspaceController.createEnvironment,
            clientReq('client', { params: { id: PROJECT }, body }),
        );
        expect(mainClient.statusCode).toBe(403);

        const staffManager = await call(
            apiWorkspaceController.createEnvironment,
            staffReq('u-manager', { params: { id: PROJECT }, body: { ...body, name: 'Manager env' } }),
        );
        expect(staffManager.statusCode).toBe(201);
    });

    it('environment responses never leak secret values (create/update/activate/list)', async () => {
        const previousKey = config.ENCRYPTION_KEY;
        config.ENCRYPTION_KEY = 'unit-test-key';
        try {
            const created = await call(
                apiWorkspaceController.createEnvironment,
                staffReq('u-manager', {
                    params: { id: PROJECT },
                    body: {
                        name: 'Secret env',
                        variables: [
                            { key: 'BASE_URL', value: 'https://x', secret: false },
                            { key: 'API_TOKEN', value: 'super-secret', secret: true },
                        ],
                    },
                }),
            );
            expect(created.statusCode).toBe(201);
            expect(created.body.variables[1]).toEqual({
                key: 'API_TOKEN',
                value: MASK,
                secret: true,
                enabled: true,
                description: '',
                hasValue: true,
            });
            expect(JSON.stringify(created.body)).not.toContain('super-secret');
            expect(environments.find((env) => env.name === 'Secret env')!.variables[1].value).toMatch(/^enc:/);

            const updated = await call(
                apiWorkspaceController.updateEnvironment,
                staffReq('u-manager', {
                    params: { envId: 'env-1' },
                    body: { variables: [{ key: 'API_TOKEN', value: MASK, secret: true }] },
                }),
            );
            expect(updated.statusCode).toBe(200);
            expect(updated.body.variables[0]).toEqual({
                key: 'API_TOKEN',
                value: MASK,
                secret: true,
                enabled: true,
                description: '',
                hasValue: true,
            });
            expect(environments.find((env) => env.id === 'env-1')!.variables[0].value).toBe('stored-secret');

            const activated = await call(
                apiWorkspaceController.activateEnvironment,
                staffReq('u-manager', { params: { envId: 'env-2' } }),
            );
            expect(activated.statusCode).toBe(200);
            expect(JSON.stringify(activated.body)).not.toContain('stored-secret');

            const listed = await call(
                apiWorkspaceController.listProjectEnvironments,
                clientReq('client_member', { params: { id: PROJECT } }),
            );
            expect(listed.statusCode).toBe(200);
            expect(JSON.stringify(listed.body)).not.toContain('stored-secret');
        } finally {
            config.ENCRYPTION_KEY = previousKey;
        }
    });

    it('environment mutations 404 for an environment of another company', async () => {
        const res = await call(
            apiWorkspaceController.updateEnvironment,
            clientReq('client', { params: { envId: 'env-foreign' }, body: { name: 'Hijack' } }),
        );
        expect(res.statusCode).toBe(404);
    });
});
