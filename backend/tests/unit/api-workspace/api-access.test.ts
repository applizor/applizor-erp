import prisma from '@/prisma/client';
import {
    API_ACCESS_LEVELS,
    assertProjectApiActor,
    canManageGrants,
    defaultStaffApiAccessLevel,
    getApiAccessLevel,
    hasLevel,
    levelRank,
    requireApiAccess,
    resolveApiActor,
    type ApiActor,
} from '@/services/api-access.service';

// API Workspace A1: ACL resolver tests.
// Prisma is mocked "where-honouring": the where clauses the resolver builds are
// actually applied to fixture rows, so a filter that silently matches everything
// would fail these tests (shape-only assertions would not catch that).
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    employee: { findFirst: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    userRole: { findMany: jest.fn() },
    apiCollection: { findFirst: jest.fn() },
    apiFolder: { findFirst: jest.fn() },
    apiCollectionAccess: { findFirst: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn() },
    apiWorkspaceSettings: { findUnique: jest.fn() },
}));

const COMPANY = 'co-1';
const OTHER_COMPANY = 'co-2';
const PROJECT = 'p-1';
const OTHER_COMPANY_PROJECT = 'p-other-company';
const OTHER_CLIENT_PROJECT = 'p-other-client';

type FixtureProject = {
    id: string;
    companyId: string;
    clientId: string | null;
    name: string;
    clientMembers: Array<{ id: string; projectId: string; clientTeamMemberId: string; role: string }>;
};

const projectMembership = (projectId: string, clientTeamMemberId: string, role = 'member') => ({
    id: `pcm-${projectId}-${clientTeamMemberId}`,
    projectId,
    clientTeamMemberId,
    role,
});

const projects: FixtureProject[] = [
    {
        id: PROJECT,
        companyId: COMPANY,
        clientId: 'client-1',
        name: 'Main project',
        clientMembers: [projectMembership(PROJECT, 'tm-1'), projectMembership(PROJECT, 'tm-2', 'viewer')],
    },
    {
        id: OTHER_CLIENT_PROJECT,
        companyId: COMPANY,
        clientId: 'client-2',
        name: 'Another client project',
        clientMembers: [],
    },
    {
        id: OTHER_COMPANY_PROJECT,
        companyId: OTHER_COMPANY,
        clientId: 'client-1',
        name: 'Same client id, other company',
        clientMembers: [projectMembership(OTHER_COMPANY_PROJECT, 'tm-1')],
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

// Role-based staff defaults. Role.companyId === null = global/system role
// (seed convention: system roles have no company).
type RoleFixture = {
    id: string;
    name: string;
    companyId: string | null;
    isSystem: boolean;
    permissions: Array<{ module: string; updateLevel?: string; deleteLevel?: string; readLevel?: string }>;
};

const ADMIN_ROLE: RoleFixture = { id: 'role-admin', name: 'Admin', companyId: null, isSystem: true, permissions: [] };
const TENANT_ADMIN_ROLE: RoleFixture = {
    id: 'role-tenant-admin',
    name: 'Admin',
    companyId: COMPANY,
    isSystem: false,
    permissions: [],
};
const OTHER_COMPANY_ADMIN_ROLE: RoleFixture = {
    id: 'role-other-admin',
    name: 'Admin',
    companyId: OTHER_COMPANY,
    isSystem: false,
    permissions: [],
};
const SUPER_ADMIN_ROLE: RoleFixture = {
    id: 'role-super-admin',
    name: 'Super Admin',
    companyId: null,
    isSystem: true,
    permissions: [],
};
const PROJECT_UPDATER_ROLE: RoleFixture = {
    id: 'role-project-updater',
    name: 'Project Lead',
    companyId: COMPANY,
    isSystem: false,
    permissions: [{ module: 'Project', updateLevel: 'all' }],
};
const PROJECT_DELETER_ROLE: RoleFixture = {
    id: 'role-project-deleter',
    name: 'Project Admin',
    companyId: COMPANY,
    isSystem: false,
    permissions: [{ module: 'Project', deleteLevel: 'all' }],
};
const PROJECT_READER_ROLE: RoleFixture = {
    id: 'role-project-reader',
    name: 'Project Viewer',
    companyId: COMPANY,
    isSystem: false,
    permissions: [{ module: 'Project', readLevel: 'all' }],
};
const PLAIN_ROLE: RoleFixture = {
    id: 'role-plain',
    name: 'Employee',
    companyId: COMPANY,
    isSystem: false,
    permissions: [{ module: 'Timesheet', readLevel: 'owned' }],
};

let userRoles: Array<{ userId: string; role: RoleFixture }> = [];

const collections = [
    { id: 'col-1', projectId: PROJECT, name: 'Main collection' },
    { id: 'col-2', projectId: PROJECT, name: 'Second collection' },
    { id: 'col-other-client', projectId: OTHER_CLIENT_PROJECT, name: 'Other client collection' },
    { id: 'col-foreign', projectId: OTHER_COMPANY_PROJECT, name: 'Foreign company collection' },
];

const folders = [
    { id: 'f-1', collectionId: 'col-1', parentId: null },
    { id: 'f-2', collectionId: 'col-1', parentId: 'f-1' },
    { id: 'f-3', collectionId: 'col-1', parentId: 'f-2' },
    { id: 'f-other-collection', collectionId: 'col-2', parentId: null },
    // Cycle: a <-> b, plus a self-parent folder. The resolver must terminate.
    { id: 'f-cycle-a', collectionId: 'col-1', parentId: 'f-cycle-b' },
    { id: 'f-cycle-b', collectionId: 'col-1', parentId: 'f-cycle-a' },
    { id: 'f-self', collectionId: 'col-1', parentId: 'f-self' },
    // Dangling parent that lives in another collection: must never be followed.
    { id: 'f-cross-child', collectionId: 'col-1', parentId: 'f-other-collection' },
];

type Grant = {
    id: string;
    collectionId?: string;
    folderId?: string;
    userId?: string;
    clientTeamMemberId?: string;
    level: string;
};

let collectionGrants: Grant[] = [];
let folderGrants: Grant[] = [];
let grantSeq = 0;

const grant = (data: Omit<Grant, 'id'>): Grant => ({ id: `grant-${++grantSeq}`, ...data });

const matchesProjectWhere = (project: FixtureProject, where: any): boolean => {
    if (where.id !== undefined && project.id !== where.id) return false;
    if (where.companyId !== undefined && project.companyId !== where.companyId) return false;
    if (where.clientId !== undefined && project.clientId !== where.clientId) return false;

    const some = where.clientMembers?.some;
    if (some) {
        if (some.clientTeamMemberId !== undefined) {
            return project.clientMembers.some((m) => m.clientTeamMemberId === some.clientTeamMemberId);
        }
        return project.clientMembers.length > 0;
    }
    return true;
};

const firstMatching = <T extends Record<string, any>>(rows: T[], where: Record<string, any> = {}) =>
    rows.find((row) => Object.entries(where).every(([key, value]) => value === undefined || row[key] === value)) ?? null;

const staffManager: ApiActor = { kind: 'staff', userId: 'u-manager', companyId: COMPANY };
const staffMember: ApiActor = { kind: 'staff', userId: 'u-member', companyId: COMPANY };
const staffOutsider: ApiActor = { kind: 'staff', userId: 'u-outsider', companyId: COMPANY };
const staffAdmin: ApiActor = { kind: 'staff', userId: 'u-admin', companyId: COMPANY };
const staffTenantAdmin: ApiActor = { kind: 'staff', userId: 'u-tenant-admin', companyId: COMPANY };
const staffForeignAdmin: ApiActor = { kind: 'staff', userId: 'u-foreign-admin', companyId: COMPANY };
const staffSuperAdmin: ApiActor = { kind: 'staff', userId: 'u-super-admin', companyId: COMPANY };
const staffProjectUpdater: ApiActor = { kind: 'staff', userId: 'u-project-updater', companyId: COMPANY };
const staffProjectDeleter: ApiActor = { kind: 'staff', userId: 'u-project-deleter', companyId: COMPANY };
const staffProjectReader: ApiActor = { kind: 'staff', userId: 'u-project-reader', companyId: COMPANY };
const otherCompanyStaff: ApiActor = { kind: 'staff', userId: 'u-manager', companyId: OTHER_COMPANY };
const mainClient: ApiActor = { kind: 'client', clientId: 'client-1', companyId: COMPANY };
const clientMember: ApiActor = { kind: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY };
const clientMemberWithoutProject: ApiActor = {
    kind: 'client_member',
    clientId: 'client-1',
    memberId: 'tm-9',
    companyId: COMPANY,
};

describe('API workspace access resolver', () => {
    beforeEach(() => {
        collectionGrants = [];
        folderGrants = [];

        userRoles = [
            { userId: 'u-admin', role: ADMIN_ROLE },
            { userId: 'u-tenant-admin', role: TENANT_ADMIN_ROLE },
            { userId: 'u-foreign-admin', role: OTHER_COMPANY_ADMIN_ROLE },
            { userId: 'u-super-admin', role: SUPER_ADMIN_ROLE },
            { userId: 'u-project-updater', role: PROJECT_UPDATER_ROLE },
            { userId: 'u-project-deleter', role: PROJECT_DELETER_ROLE },
            { userId: 'u-project-reader', role: PROJECT_READER_ROLE },
            { userId: 'u-manager', role: PLAIN_ROLE },
            { userId: 'u-member', role: PLAIN_ROLE },
            { userId: 'u-outsider', role: PLAIN_ROLE },
        ];

        (prisma.userRole.findMany as jest.Mock).mockImplementation(async (args: any) => {
            const where = args?.where ?? {};
            const roleWhere = where.role ?? {};
            return userRoles
                .filter((ur) => where.userId === undefined || ur.userId === where.userId)
                .filter((ur) => {
                    if (!roleWhere.OR) return true;
                    return roleWhere.OR.some((cond: any) =>
                        Object.entries(cond).every(
                            ([key, value]) => value === undefined || (ur.role as any)[key] === value,
                        ),
                    );
                })
                .map((ur) => ({ role: ur.role }));
        });

        (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            const found = projects.find((p) => matchesProjectWhere(p, args?.where ?? {}));
            if (!found) return null;

            const result: any = { ...found };
            const includeWhere = args?.include?.clientMembers?.where;
            if (includeWhere) {
                result.clientMembers = found.clientMembers.filter((m) =>
                    Object.entries(includeWhere).every(([key, value]) => value === undefined || (m as any)[key] === value),
                );
            } else if (!args?.include?.clientMembers) {
                delete result.clientMembers;
            }
            return result;
        });

        (prisma.employee.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            firstMatching(employees, args?.where),
        );
        (prisma.projectMember.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            firstMatching(projectMembers, args?.where),
        );
        (prisma.apiCollection.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            firstMatching(collections, args?.where),
        );
        (prisma.apiFolder.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            firstMatching(folders, args?.where),
        );
        (prisma.apiCollectionAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            firstMatching(collectionGrants, args?.where),
        );
        (prisma.apiFolderAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            firstMatching(folderGrants, args?.where),
        );
        (prisma.apiWorkspaceSettings.findUnique as jest.Mock).mockResolvedValue({
            projectId: PROJECT,
            clientApiEnabled: true,
            clientDefaultCollectionLevel: 'none',
            clientDefaultDocLevel: 'none',
            clientMemberDefaultCollectionLevel: 'none',
            clientMemberDefaultDocLevel: 'none',
        });
    });

    describe('access level ordering', () => {
        it('ranks view < execute < edit < manage', () => {
            expect(API_ACCESS_LEVELS).toEqual(['view', 'execute', 'edit', 'manage']);
            expect(levelRank('view')).toBeLessThan(levelRank('execute'));
            expect(levelRank('execute')).toBeLessThan(levelRank('edit'));
            expect(levelRank('edit')).toBeLessThan(levelRank('manage'));
        });

        it('hasLevel requires at least the requested level', () => {
            expect(hasLevel('view', 'execute')).toBe(false);
            expect(hasLevel('execute', 'execute')).toBe(true);
            expect(hasLevel('manage', 'edit')).toBe(true);
            expect(hasLevel(null, 'view')).toBe(false);
            expect(hasLevel(undefined, 'view')).toBe(false);
        });
    });

    describe('resolveApiActor', () => {
        it('maps an authenticated staff user', () => {
            expect(resolveApiActor({ userId: 'u-1', user: { id: 'u-1', companyId: COMPANY } })).toEqual({
                kind: 'staff',
                userId: 'u-1',
                companyId: COMPANY,
            });
        });

        it('falls back to the employee company for staff', () => {
            expect(
                resolveApiActor({ userId: 'u-1', user: { id: 'u-1', companyId: null, employee: { companyId: COMPANY } } }),
            ).toEqual({ kind: 'staff', userId: 'u-1', companyId: COMPANY });
        });

        it('maps the main client portal actor', () => {
            expect(resolveApiActor({ portalActor: { actorType: 'client', clientId: 'client-1', companyId: COMPANY } })).toEqual(
                { kind: 'client', clientId: 'client-1', companyId: COMPANY },
            );
        });

        it('maps a client team member portal actor', () => {
            expect(
                resolveApiActor({
                    portalActor: { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY },
                }),
            ).toEqual({ kind: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY });
        });

        it('rejects a member portal actor without a member id', () => {
            expect(
                resolveApiActor({ portalActor: { actorType: 'client_member', clientId: 'client-1', companyId: COMPANY } }),
            ).toBeNull();
        });

        it('returns null when nothing is authenticated', () => {
            expect(resolveApiActor({})).toBeNull();
        });
    });

    describe('project defaults', () => {
        it('staff project manager has manage', async () => {
            await expect(getApiAccessLevel(staffManager, { collectionId: 'col-1' })).resolves.toBe('manage');
        });

        it('staff project member has execute', async () => {
            await expect(getApiAccessLevel(staffMember, { collectionId: 'col-1' })).resolves.toBe('execute');
        });

        it('staff who is not on the project has no access', async () => {
            await expect(getApiAccessLevel(staffOutsider, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it('main client has no default manage bypass (staff-controlled)', async () => {
            await expect(getApiAccessLevel(mainClient, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it('denies client team member even with a grant when clientApiEnabled is false', async () => {
            (prisma.apiWorkspaceSettings.findUnique as jest.Mock).mockResolvedValueOnce({
                projectId: PROJECT,
                clientApiEnabled: false,
            });
            collectionGrants = [grant({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'manage' })];
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it('client team member has no access without a grant', async () => {
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it("main client gets nothing on another client's project", async () => {
            await expect(getApiAccessLevel(mainClient, { collectionId: 'col-other-client' })).resolves.toBeNull();
        });

        it('client team member without project membership gets nothing', async () => {
            await expect(getApiAccessLevel(clientMemberWithoutProject, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it('unknown collection returns null', async () => {
            await expect(getApiAccessLevel(staffManager, { collectionId: 'col-missing' })).resolves.toBeNull();
        });
    });

    describe('staff role-based defaults', () => {
        it('a global system Admin role without an Employee row has manage', async () => {
            await expect(getApiAccessLevel(staffAdmin, { collectionId: 'col-1' })).resolves.toBe('manage');
        });

        it('a tenant Admin role has manage', async () => {
            await expect(getApiAccessLevel(staffTenantAdmin, { collectionId: 'col-1' })).resolves.toBe('manage');
        });

        it('an Admin role of another company does not grant', async () => {
            await expect(getApiAccessLevel(staffForeignAdmin, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it('a platform role has manage', async () => {
            await expect(getApiAccessLevel(staffSuperAdmin, { collectionId: 'col-1' })).resolves.toBe('manage');
        });

        it('a role with Project update permission has manage', async () => {
            await expect(getApiAccessLevel(staffProjectUpdater, { collectionId: 'col-1' })).resolves.toBe('manage');
        });

        it('a role with Project delete permission has manage', async () => {
            await expect(getApiAccessLevel(staffProjectDeleter, { collectionId: 'col-1' })).resolves.toBe('manage');
        });

        it('a role with only Project read permission does not grant manage', async () => {
            await expect(getApiAccessLevel(staffProjectReader, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it('a regular employee who is not a project member still has no access', async () => {
            await expect(getApiAccessLevel(staffOutsider, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it("an Admin role does not grant on another company's project", async () => {
            await expect(getApiAccessLevel(staffAdmin, { collectionId: 'col-foreign' })).resolves.toBeNull();
        });

        it('project member stays execute and manager stays manage with a plain role', async () => {
            await expect(getApiAccessLevel(staffMember, { collectionId: 'col-1' })).resolves.toBe('execute');
            await expect(getApiAccessLevel(staffManager, { collectionId: 'col-1' })).resolves.toBe('manage');
        });
    });

    describe('defaultStaffApiAccessLevel (shared with ad-hoc execution)', () => {
        it('an Admin without an Employee row resolves manage', async () => {
            await expect(defaultStaffApiAccessLevel({ userId: 'u-admin', companyId: COMPANY }, PROJECT)).resolves.toBe(
                'manage',
            );
        });

        it('a regular employee who is not a project member resolves null', async () => {
            await expect(
                defaultStaffApiAccessLevel({ userId: 'u-outsider', companyId: COMPANY }, PROJECT),
            ).resolves.toBeNull();
        });

        it('project member resolves execute and manager resolves manage', async () => {
            await expect(defaultStaffApiAccessLevel({ userId: 'u-member', companyId: COMPANY }, PROJECT)).resolves.toBe(
                'execute',
            );
            await expect(
                defaultStaffApiAccessLevel({ userId: 'u-manager', companyId: COMPANY }, PROJECT),
            ).resolves.toBe('manage');
        });
    });

    describe('collection grants', () => {
        it.each([...API_ACCESS_LEVELS])('client team member gets the granted level %s', async (level) => {
            collectionGrants = [grant({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level })];
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBe(level);
        });

        it('a collection grant gives a staff user without project membership access', async () => {
            collectionGrants = [grant({ collectionId: 'col-1', userId: 'u-outsider', level: 'view' })];
            await expect(getApiAccessLevel(staffOutsider, { collectionId: 'col-1' })).resolves.toBe('view');
        });

        it('a grant on another collection does not leak', async () => {
            collectionGrants = [grant({ collectionId: 'col-2', clientTeamMemberId: 'tm-1', level: 'manage' })];
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBeNull();
        });

        it("legacy 'none' level is not a grant (no none level is stored; revoke deletes the row)", async () => {
            collectionGrants = [grant({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'none' })];
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBeNull();
        });
    });

    describe('folder grants', () => {
        it('folder grant overrides the collection grant', async () => {
            collectionGrants = [grant({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'view' })];
            folderGrants = [grant({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'edit' })];

            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-1' })).resolves.toBe('edit');
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBe('view');
        });

        it('folder grant works for a client team member, per exact folder subtree', async () => {
            folderGrants = [grant({ folderId: 'f-2', clientTeamMemberId: 'tm-1', level: 'execute' })];

            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-2' })).resolves.toBe(
                'execute',
            );
            // Parent folder is not covered by a child's grant.
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-1' })).resolves.toBeNull();
        });

        it('folder grant works for a staff user too', async () => {
            folderGrants = [grant({ folderId: 'f-1', userId: 'u-member', level: 'manage' })];
            await expect(getApiAccessLevel(staffMember, { collectionId: 'col-1', folderId: 'f-1' })).resolves.toBe('manage');
        });

        it('a folder from another collection is rejected', async () => {
            folderGrants = [grant({ folderId: 'f-other-collection', clientTeamMemberId: 'tm-1', level: 'manage' })];
            await expect(
                getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-other-collection' }),
            ).resolves.toBeNull();
        });
    });

    describe('ancestor folder inheritance', () => {
        it('inherits a grant from an ancestor folder (A grant reaches A/B/C children)', async () => {
            folderGrants = [grant({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'execute' })];

            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-3' })).resolves.toBe(
                'execute',
            );
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-2' })).resolves.toBe(
                'execute',
            );
        });

        it('nearest ancestor grant wins over a farther one', async () => {
            folderGrants = [
                grant({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'view' }),
                grant({ folderId: 'f-2', clientTeamMemberId: 'tm-1', level: 'edit' }),
            ];

            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-3' })).resolves.toBe(
                'edit',
            );
        });

        it('ancestor folder grant wins over the collection grant', async () => {
            collectionGrants = [grant({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'view' })];
            folderGrants = [grant({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'manage' })];

            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-3' })).resolves.toBe(
                'manage',
            );
        });

        it('collection grant applies when no grant exists on the ancestor chain', async () => {
            collectionGrants = [grant({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'execute' })];

            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-3' })).resolves.toBe(
                'execute',
            );
        });

        it('cycle in the folder tree terminates and still finds the nearest grant', async () => {
            folderGrants = [grant({ folderId: 'f-cycle-b', clientTeamMemberId: 'tm-1', level: 'edit' })];

            await expect(
                getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-cycle-a' }),
            ).resolves.toBe('edit');
        });

        it('self-parent cycle terminates without a grant', async () => {
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-self' })).resolves.toBeNull();
        });

        it('never follows an ancestor into another collection', async () => {
            folderGrants = [grant({ folderId: 'f-other-collection', clientTeamMemberId: 'tm-1', level: 'manage' })];

            await expect(
                getApiAccessLevel(clientMember, { collectionId: 'col-1', folderId: 'f-cross-child' }),
            ).resolves.toBeNull();
        });
    });

    describe('revoked grants fall back to the parent/default', () => {
        it('deleting a folder grant falls back to the collection grant, then to the project default', async () => {
            collectionGrants = [grant({ collectionId: 'col-1', userId: 'u-member', level: 'view' })];
            folderGrants = [grant({ folderId: 'f-1', userId: 'u-member', level: 'edit' })];

            await expect(getApiAccessLevel(staffMember, { collectionId: 'col-1', folderId: 'f-1' })).resolves.toBe('edit');

            folderGrants = []; // revoke = row delete
            await expect(getApiAccessLevel(staffMember, { collectionId: 'col-1', folderId: 'f-1' })).resolves.toBe('view');

            collectionGrants = [];
            await expect(getApiAccessLevel(staffMember, { collectionId: 'col-1', folderId: 'f-1' })).resolves.toBe(
                'execute',
            );
        });

        it('deleting the last grant returns a client team member to no access', async () => {
            collectionGrants = [grant({ collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'execute' })];
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBe('execute');

            collectionGrants = [];
            await expect(getApiAccessLevel(clientMember, { collectionId: 'col-1' })).resolves.toBeNull();
        });
    });

    describe('requireApiAccess / canManageGrants', () => {
        it('returns the level when the required level is met', async () => {
            await expect(requireApiAccess(staffMember, 'col-1', 'execute')).resolves.toBe('execute');
        });

        it('throws 403 when the required level is not met', async () => {
            await expect(requireApiAccess(staffMember, 'col-1', 'edit')).rejects.toMatchObject({ statusCode: 403 });
        });

        it('throws 403 for a client team member without a grant', async () => {
            await expect(requireApiAccess(clientMember, 'col-1', 'view')).rejects.toMatchObject({ statusCode: 403 });
        });

        it('checks folder-level grants when a folder id is given', async () => {
            folderGrants = [grant({ folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'execute' })];

            await expect(requireApiAccess(clientMember, 'col-1', 'execute', 'f-1')).resolves.toBe('execute');
            await expect(requireApiAccess(clientMember, 'col-1', 'edit', 'f-1')).rejects.toMatchObject({
                statusCode: 403,
            });
        });

        it('canManageGrants is true only for manage (never main client bypass)', async () => {
            await expect(canManageGrants(staffManager, 'col-1')).resolves.toBe(true);
            await expect(canManageGrants(staffMember, 'col-1')).resolves.toBe(false);
            await expect(canManageGrants(mainClient, 'col-1')).resolves.toBe(false);
        });
    });

    describe('assertProjectApiActor', () => {
        it('returns the project for staff of the same company', async () => {
            await expect(assertProjectApiActor(staffManager, PROJECT)).resolves.toMatchObject({ id: PROJECT });
        });

        it('returns the project for the main client', async () => {
            await expect(assertProjectApiActor(mainClient, PROJECT)).resolves.toMatchObject({ id: PROJECT });
        });

        it('returns the project for an assigned client team member', async () => {
            await expect(assertProjectApiActor(clientMember, PROJECT)).resolves.toMatchObject({ id: PROJECT });
        });

        it('404s for staff of another company (cross-company invisible)', async () => {
            await expect(assertProjectApiActor(otherCompanyStaff, PROJECT)).rejects.toMatchObject({ statusCode: 404 });
        });

        it('404s for a project in another company even with the same client id', async () => {
            await expect(assertProjectApiActor(mainClient, OTHER_COMPANY_PROJECT)).rejects.toMatchObject({
                statusCode: 404,
            });
        });

        it('404s for a client team member without project membership', async () => {
            await expect(assertProjectApiActor(clientMemberWithoutProject, PROJECT)).rejects.toMatchObject({
                statusCode: 404,
            });
        });

        it('404s for an unknown project', async () => {
            await expect(assertProjectApiActor(staffManager, 'p-missing')).rejects.toMatchObject({ statusCode: 404 });
        });
    });
});
