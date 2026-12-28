import prisma from '@/prisma/client';
import * as apiWorkspaceController from '@/controllers/api-workspace.controller';

// API Workspace A6: access grant APIs (collection + folder).
// Prisma "where-honouring" mock hai: controller aur A1 ACL resolver jo where
// clauses banate hain wo fixture rows par actually apply hote hain, isliye
// galat filter (jo sab match kar de) ya galat scope tests pakad lete hain.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    employee: { findFirst: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    user: { findFirst: jest.fn() },
    clientTeamMember: { findFirst: jest.fn() },
    apiCollection: { findFirst: jest.fn() },
    apiFolder: { findFirst: jest.fn() },
    apiCollectionAccess: { findFirst: jest.fn(), findMany: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn(), findMany: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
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

const users = [
    { id: 'u-manager', companyId: COMPANY, firstName: 'Maya', lastName: 'Manager', email: 'maya@example.com' },
    { id: 'u-member', companyId: COMPANY, firstName: 'Mo', lastName: 'Member', email: 'mo@example.com' },
    { id: 'u-outsider', companyId: COMPANY, firstName: 'Ola', lastName: 'Outsider', email: 'ola@example.com' },
    { id: 'u-foreign', companyId: OTHER_COMPANY, firstName: 'Fay', lastName: 'Foreign', email: 'fay@example.com' },
];

const clientTeamMembers = [
    { id: 'tm-1', companyId: COMPANY, clientId: 'client-1', name: 'Tina Team', email: 'tina@example.com' },
    { id: 'tm-2', companyId: COMPANY, clientId: 'client-1', name: 'Tom Team', email: 'tom@example.com' },
    { id: 'tm-other-company', companyId: OTHER_COMPANY, clientId: 'client-1', name: 'Xena', email: 'xena@example.com' },
    { id: 'tm-other-client', companyId: COMPANY, clientId: 'client-2', name: 'Yash', email: 'yash@example.com' },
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

const collections = [
    { id: 'col-1', projectId: PROJECT, name: 'Main API' },
    { id: 'col-2', projectId: PROJECT, name: 'Second API' },
    { id: 'col-foreign', projectId: OTHER_PROJECT, name: 'Foreign API' },
];

const folders = [
    { id: 'f-1', collectionId: 'col-1', parentId: null, name: 'Users' },
    { id: 'f-2', collectionId: 'col-1', parentId: 'f-1', name: 'Admin' },
    { id: 'f-foreign', collectionId: 'col-foreign', parentId: null, name: 'Foreign' },
];

type Row = Record<string, any>;
type Grant = {
    id: string;
    collectionId?: string;
    folderId?: string;
    userId?: string;
    clientTeamMemberId?: string;
    level: string;
    grantedById?: string;
    createdAt?: Date;
};

let collectionGrants: Grant[] = [];
let folderGrants: Grant[] = [];
let seq = 0;
const BASE_TIME = new Date('2026-12-16T00:00:00Z').getTime();

const grantRow = (data: Omit<Grant, 'id' | 'createdAt'>): Grant => {
    const n = ++seq;
    return { id: `grant-${n}`, createdAt: new Date(BASE_TIME + n * 1000), ...data };
};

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
            const left = a[field];
            const right = b[field];
            const cmp = left > right ? 1 : left < right ? -1 : 0;
            if (cmp !== 0) return direction === 'desc' ? -cmp : cmp;
        }
        return 0;
    });
};

const findFirst = (rows: Row[], args: any = {}): Row | null =>
    applyOrder(rows.filter((row) => matchesWhere(row, args?.where)), args?.orderBy)[0] ?? null;

const deleteRow = (getRows: () => Row[]) =>
    jest.fn(async (args: any) => {
        const rows = getRows();
        const index = rows.findIndex((candidate) => matchesWhere(candidate, args.where));
        if (index === -1) throw new Error('Record not found');
        return rows.splice(index, 1)[0];
    });

/** findMany with included user/clientTeamMember relations resolved from fixtures. */
const findGrantRows = (getRows: () => Grant[], scopeField: 'collectionId' | 'folderId') =>
    jest.fn(async (args: any = {}) => {
        const rows = getRows();
        const scope = args?.where?.[scopeField];
        const filtered = rows.filter((row) => scope === undefined || (row as Row)[scopeField] === scope);
        const ordered = applyOrder(filtered as unknown as Row[], args?.orderBy) as unknown as Grant[];
        const withRelations = ordered.map((row) => ({
            ...row,
            user: row.userId ? users.find((user) => user.id === row.userId) ?? null : null,
            clientTeamMember: row.clientTeamMemberId
                ? clientTeamMembers.find((member) => member.id === row.clientTeamMemberId) ?? null
                : null,
        }));
        const include = args?.include ?? {};
        return withRelations.map((row: Row) => {
            const copy: Row = { ...row };
            if (!include.user) delete copy.user;
            if (!include.clientTeamMember) delete copy.clientTeamMember;
            return copy;
        });
    });

/** Prisma upsert: compound unique where ({collectionId_userId} etc.) honour hota hai. */
const upsertGrant = (getRows: () => Grant[], prefix: string) =>
    jest.fn(async (args: any) => {
        const rows = getRows();
        const entry = Object.entries(args.where ?? {}).find(([key]) => key.includes('_')) as
            | [string, Row]
            | undefined;
        if (!entry) throw new Error('upsert mock: compound unique where missing');
        const [, compound] = entry;

        const existing = rows.find((row) => matchesWhere(row as Row, compound));
        if (existing) {
            Object.assign(existing, args.update);
            return { ...existing };
        }
        const n = ++seq;
        const created: Grant = {
            id: `${prefix}-${n}`,
            createdAt: new Date(BASE_TIME + n * 1000),
            ...args.create,
        };
        rows.push(created);
        return { ...created };
    });

const resetFixtures = () => {
    seq = 0;
    collectionGrants = [];
    folderGrants = [];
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
    (prisma.user.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(users, args));
    (prisma.clientTeamMember.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(clientTeamMembers, args),
    );

    (prisma.apiCollection.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(collections, args));
    (prisma.apiFolder.findFirst as jest.Mock).mockImplementation(async (args: any) => findFirst(folders, args));

    (prisma.apiCollectionAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(collectionGrants as unknown as Row[], args),
    );
    (prisma.apiCollectionAccess.findMany as jest.Mock).mockImplementation(
        findGrantRows(() => collectionGrants, 'collectionId'),
    );
    (prisma.apiCollectionAccess.upsert as jest.Mock).mockImplementation(upsertGrant(() => collectionGrants, 'grant'));
    (prisma.apiCollectionAccess.delete as jest.Mock).mockImplementation(deleteRow(() => collectionGrants as unknown as Row[]));

    (prisma.apiFolderAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
        findFirst(folderGrants as unknown as Row[], args),
    );
    (prisma.apiFolderAccess.findMany as jest.Mock).mockImplementation(findGrantRows(() => folderGrants, 'folderId'));
    (prisma.apiFolderAccess.upsert as jest.Mock).mockImplementation(upsertGrant(() => folderGrants, 'fgrant'));
    (prisma.apiFolderAccess.delete as jest.Mock).mockImplementation(deleteRow(() => folderGrants as unknown as Row[]));
});

describe('collection access grants', () => {
    const params = { collectionId: 'col-1' };

    it('requires manage: an execute-level staff member is 403 on list/grant/revoke', async () => {
        const list = await call(apiWorkspaceController.listCollectionAccess, staffReq('u-member', { params }));
        expect(list.statusCode).toBe(403);

        const grant = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-member', { params, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );
        expect(grant.statusCode).toBe(403);
        expect(collectionGrants).toEqual([]);

        const revoke = await call(
            apiWorkspaceController.revokeCollectionAccess,
            staffReq('u-member', { params: { ...params, grantId: 'grant-x' } }),
        );
        expect(revoke.statusCode).toBe(403);
    });

    it('blocks main client from granting collection access (staff-only)', async () => {
        const res = await call(
            apiWorkspaceController.grantCollectionAccess,
            clientReq('client', { params, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );

        expect(res.statusCode).toBe(403);
        expect(collectionGrants).toHaveLength(0);
    });

    it('lets a staff manager grant access to a client team member (creates a row)', async () => {
        const res = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );

        expect(res.statusCode).toBe(200);
        expect(collectionGrants).toHaveLength(1);
        expect(collectionGrants[0]).toMatchObject({
            collectionId: 'col-1',
            clientTeamMemberId: 'tm-2',
            level: 'view',
            grantedById: 'u-manager',
        });
    });

    it('updates the level of an existing grant instead of creating a duplicate', async () => {
        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-2', level: 'view' })];
        const existingId = collectionGrants[0].id;

        const res = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { clientTeamMemberId: 'tm-2', level: 'edit' } }),
        );

        expect(res.statusCode).toBe(200);
        expect(collectionGrants).toHaveLength(1);
        expect(collectionGrants[0]).toMatchObject({ id: existingId, level: 'edit' });
    });

    it('deletes a grant (manage) and 404s for a grant of another collection', async () => {
        collectionGrants = [
            grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-2', level: 'view' }),
            grantRow({ collectionId: 'col-2', clientTeamMemberId: 'tm-2', level: 'view' }),
        ];
        const [own, foreign] = collectionGrants;

        const wrongScope = await call(
            apiWorkspaceController.revokeCollectionAccess,
            staffReq('u-manager', { params: { ...params, grantId: foreign.id } }),
        );
        expect(wrongScope.statusCode).toBe(404);

        const deleted = await call(
            apiWorkspaceController.revokeCollectionAccess,
            staffReq('u-manager', { params: { ...params, grantId: own.id } }),
        );
        expect(deleted.statusCode).toBe(200);
        expect(collectionGrants.map((grant) => grant.id)).toEqual([foreign.id]);
    });

    it('rejects lowering your own grant below manage (self footgun)', async () => {
        // u-manager ka default manage hai: khud ko edit dena = apna manage lock karna.
        const lowered = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { userId: 'u-manager', level: 'edit' } }),
        );
        expect(lowered.statusCode).toBe(400);
        expect(lowered.body.error).toMatch(/cannot lower your own access below manage/i);
        expect(collectionGrants).toEqual([]);

        // Same level (manage) rakhna allowed hai.
        const kept = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { userId: 'u-manager', level: 'manage' } }),
        );
        expect(kept.statusCode).toBe(200);
        expect(collectionGrants[0]).toMatchObject({ userId: 'u-manager', level: 'manage' });
    });

    it('rejects revoking your own manage grant when the fallback level is below manage', async () => {
        // u-member ka default execute hai: self manage grant delete = khud ko lock out.
        collectionGrants = [grantRow({ collectionId: 'col-1', userId: 'u-member', level: 'manage' })];

        const res = await call(
            apiWorkspaceController.revokeCollectionAccess,
            staffReq('u-member', { params: { ...params, grantId: collectionGrants[0].id } }),
        );

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toMatch(/cannot lower your own access below manage/i);
        expect(collectionGrants).toHaveLength(1);
    });

    it('allows revoking your own manage grant when the default level is still manage', async () => {
        collectionGrants = [grantRow({ collectionId: 'col-1', userId: 'u-manager', level: 'manage' })];

        const res = await call(
            apiWorkspaceController.revokeCollectionAccess,
            staffReq('u-manager', { params: { ...params, grantId: collectionGrants[0].id } }),
        );

        expect(res.statusCode).toBe(200);
        expect(collectionGrants).toEqual([]);
    });

    it('keeps granting other identities unchanged (staff target, portal main client, non-manage actor)', async () => {
        const otherStaff = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { userId: 'u-member', level: 'view' } }),
        );
        expect(otherStaff.statusCode).toBe(200);
        expect(collectionGrants[0]).toMatchObject({ userId: 'u-member', level: 'view' });

        // Main client cannot grant access (strictly staff-controlled).
        const portal = await call(
            apiWorkspaceController.grantCollectionAccess,
            clientReq('client', { params, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );
        expect(portal.statusCode).toBe(403);

        const denied = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-member', { params, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );
        expect(denied.statusCode).toBe(403);
    });

    it('400s a cross-company target and does not create a grant', async () => {
        const foreignUser = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { userId: 'u-foreign', level: 'view' } }),
        );
        expect(foreignUser.statusCode).toBe(400);

        const foreignMember = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { clientTeamMemberId: 'tm-other-company', level: 'view' } }),
        );
        expect(foreignMember.statusCode).toBe(400);

        expect(collectionGrants).toEqual([]);
    });

    it('404s for a collection of another company (no existence leak)', async () => {
        const foreignParams = { collectionId: 'col-foreign' };

        const list = await call(apiWorkspaceController.listCollectionAccess, staffReq('u-manager', { params: foreignParams }));
        expect(list.statusCode).toBe(404);

        const grant = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params: foreignParams, body: { clientTeamMemberId: 'tm-1', level: 'view' } }),
        );
        expect(grant.statusCode).toBe(404);
        expect(collectionGrants).toEqual([]);
    });

    it('403s a client team member actor even when they hold an explicit manage grant', async () => {
        collectionGrants = [grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'manage' })];

        const res = await call(
            apiWorkspaceController.grantCollectionAccess,
            clientReq('client_member', { params, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );

        expect(res.statusCode).toBe(403);
        expect(collectionGrants).toHaveLength(1);
    });

    it('lists grants with user and team member names for staff, and hides staff users from portal clients', async () => {
        collectionGrants = [
            grantRow({ collectionId: 'col-1', userId: 'u-member', level: 'execute' }),
            grantRow({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'view' }),
        ];

        const staffRes = await call(apiWorkspaceController.listCollectionAccess, staffReq('u-manager', { params }));

        expect(staffRes.statusCode).toBe(200);
        expect(staffRes.body).toHaveLength(2);
        expect(staffRes.body[0]).toMatchObject({
            userId: 'u-member',
            level: 'execute',
            user: { id: 'u-member', firstName: 'Mo', lastName: 'Member', email: 'mo@example.com' },
        });
        expect(staffRes.body[0].clientTeamMember).toBeUndefined();
        expect(staffRes.body[1]).toMatchObject({
            clientTeamMemberId: 'tm-1',
            level: 'view',
            clientTeamMember: { id: 'tm-1', name: 'Tina Team', email: 'tina@example.com' },
        });
        expect(staffRes.body[1].user).toBeUndefined();

        const portalRes = await call(apiWorkspaceController.listCollectionAccess, clientReq('client', { params }));
        expect(portalRes.statusCode).toBe(403);
    });

    it('validates exactly one target and a known level', async () => {
        const both = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { userId: 'u-member', clientTeamMemberId: 'tm-1', level: 'view' } }),
        );
        expect(both.statusCode).toBe(400);

        const none = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { level: 'view' } }),
        );
        expect(none.statusCode).toBe(400);

        const badLevel = await call(
            apiWorkspaceController.grantCollectionAccess,
            staffReq('u-manager', { params, body: { clientTeamMemberId: 'tm-1', level: 'admin' } }),
        );
        expect(badLevel.statusCode).toBe(400);

        expect(collectionGrants).toEqual([]);
    });
});

describe('folder access grants', () => {
    it('inherits a parent folder manage grant through the A1 resolver', async () => {
        // u-member collection par sirf execute default hai; f-1 par manage grant
        // hai — f-2 (child) par wahi nearest grant inherit hota hai.
        folderGrants = [grantRow({ folderId: 'f-1', userId: 'u-member', level: 'manage' })];

        const res = await call(
            apiWorkspaceController.grantFolderAccess,
            staffReq('u-member', { params: { folderId: 'f-2' }, body: { clientTeamMemberId: 'tm-2', level: 'execute' } }),
        );

        expect(res.statusCode).toBe(200);
        const created = folderGrants.filter((grant) => grant.folderId === 'f-2');
        expect(created).toHaveLength(1);
        expect(created[0]).toMatchObject({ clientTeamMemberId: 'tm-2', level: 'execute', grantedById: 'u-member' });
    });

    it('403s folder grants without a manage grant (execute default)', async () => {
        const res = await call(
            apiWorkspaceController.grantFolderAccess,
            staffReq('u-member', { params: { folderId: 'f-1' }, body: { clientTeamMemberId: 'tm-2', level: 'view' } }),
        );

        expect(res.statusCode).toBe(403);
        expect(folderGrants).toEqual([]);
    });

    it('lists and deletes folder grants scoped to the folder', async () => {
        folderGrants = [
            grantRow({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'view' }),
            grantRow({ folderId: 'f-2', clientTeamMemberId: 'tm-1', level: 'edit' }),
        ];

        const list = await call(
            apiWorkspaceController.listFolderAccess,
            staffReq('u-manager', { params: { folderId: 'f-1' } }),
        );
        expect(list.statusCode).toBe(200);
        expect(list.body).toHaveLength(1);
        expect(list.body[0]).toMatchObject({
            clientTeamMemberId: 'tm-1',
            level: 'view',
            clientTeamMember: { name: 'Tina Team' },
        });

        const wrongScope = await call(
            apiWorkspaceController.revokeFolderAccess,
            staffReq('u-manager', { params: { folderId: 'f-1', grantId: folderGrants[1].id } }),
        );
        expect(wrongScope.statusCode).toBe(404);

        const deleted = await call(
            apiWorkspaceController.revokeFolderAccess,
            staffReq('u-manager', { params: { folderId: 'f-1', grantId: folderGrants[0].id } }),
        );
        expect(deleted.statusCode).toBe(200);
        expect(folderGrants.map((grant) => grant.folderId)).toEqual(['f-2']);
    });

    it('rejects lowering your own folder grant below manage', async () => {
        const res = await call(
            apiWorkspaceController.grantFolderAccess,
            staffReq('u-manager', { params: { folderId: 'f-1' }, body: { userId: 'u-manager', level: 'edit' } }),
        );

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toMatch(/cannot lower your own access below manage/i);
        expect(folderGrants).toEqual([]);
    });

    it('rejects revoking your own folder manage grant when the fallback is below manage', async () => {
        folderGrants = [grantRow({ folderId: 'f-1', userId: 'u-member', level: 'manage' })];

        const res = await call(
            apiWorkspaceController.revokeFolderAccess,
            staffReq('u-member', { params: { folderId: 'f-1', grantId: folderGrants[0].id } }),
        );

        expect(res.statusCode).toBe(400);
        expect(folderGrants).toHaveLength(1);
    });

    it('allows revoking your own folder manage grant when a parent folder grant still gives manage', async () => {
        folderGrants = [
            grantRow({ folderId: 'f-1', userId: 'u-member', level: 'manage' }),
            grantRow({ folderId: 'f-2', userId: 'u-member', level: 'manage' }),
        ];

        const res = await call(
            apiWorkspaceController.revokeFolderAccess,
            staffReq('u-member', { params: { folderId: 'f-2', grantId: folderGrants[1].id } }),
        );

        expect(res.statusCode).toBe(200);
        expect(folderGrants.map((grant) => grant.folderId)).toEqual(['f-1']);
    });

    it('404s for a folder in a foreign-company collection', async () => {
        const res = await call(
            apiWorkspaceController.listFolderAccess,
            staffReq('u-manager', { params: { folderId: 'f-foreign' } }),
        );
        expect(res.statusCode).toBe(404);
    });
});

describe('portal access management (staff-only enforcement)', () => {
    const params = { collectionId: 'col-1' };

    it('blocks portal main client from granting staff users', async () => {
        const res = await call(
            apiWorkspaceController.grantCollectionAccess,
            clientReq('client', { params, body: { userId: 'u-member', level: 'view' } }),
        );

        expect(res.statusCode).toBe(403);
        expect(collectionGrants).toEqual([]);
    });

    it('blocks portal main client from granting another client’s team member', async () => {
        const res = await call(
            apiWorkspaceController.grantCollectionAccess,
            clientReq('client', { params, body: { clientTeamMemberId: 'tm-other-client', level: 'view' } }),
        );

        expect(res.statusCode).toBe(403);
        expect(collectionGrants).toEqual([]);
    });

    it('blocks portal main client from managing folder grants (staff-only)', async () => {
        const res = await call(
            apiWorkspaceController.grantFolderAccess,
            clientReq('client', {
                params: { folderId: 'f-1' },
                body: { clientTeamMemberId: 'tm-2', level: 'execute' },
            }),
        );

        expect(res.statusCode).toBe(403);
        expect(folderGrants).toHaveLength(0);
    });
});
