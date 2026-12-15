import prisma from '@/prisma/client';
import {
    accessibleProjectWhere,
    getProjectAccess,
    isMainClient,
    type PortalActor,
} from '@/utils/portal-access';

// Client Portal Team (P1): access resolver tests.
// Prisma is mocked with a "where-honouring" findFirst so the where clauses the
// resolver builds are actually applied to fixture rows (shape-only assertions
// would not catch a filter that silently matches everything).
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
}));

type FixtureMembership = {
    id: string;
    projectId: string;
    clientTeamMemberId: string;
    role: string;
    canManageTasks: boolean;
    canReviewMilestones: boolean;
    canUploadDocuments: boolean;
    canComment: boolean;
    canViewBudget: boolean;
};

type FixtureProject = {
    id: string;
    companyId: string;
    clientId: string | null;
    name: string;
    clientMembers: FixtureMembership[];
};

const membership = (
    projectId: string,
    clientTeamMemberId: string,
    overrides: Partial<FixtureMembership> = {},
): FixtureMembership => ({
    id: `pcm-${projectId}-${clientTeamMemberId}`,
    projectId,
    clientTeamMemberId,
    role: 'member',
    canManageTasks: false,
    canReviewMilestones: false,
    canUploadDocuments: false,
    canComment: true,
    canViewBudget: false,
    ...overrides,
});

const projects: FixtureProject[] = [
    {
        id: 'p-main-1',
        companyId: 'co-1',
        clientId: 'client-1',
        name: 'Main client project 1',
        clientMembers: [
            membership('p-main-1', 'tm-1', { role: 'manager', canManageTasks: true, canReviewMilestones: true }),
            membership('p-main-1', 'tm-2'),
        ],
    },
    {
        id: 'p-main-2',
        companyId: 'co-1',
        clientId: 'client-1',
        name: 'Main client project 2 (no client members)',
        clientMembers: [],
    },
    {
        id: 'p-other-client',
        companyId: 'co-1',
        clientId: 'client-2',
        name: 'Other client project',
        clientMembers: [membership('p-other-client', 'tm-9')],
    },
    {
        id: 'p-other-company',
        companyId: 'co-2',
        clientId: 'client-1',
        name: 'Same client id but other company',
        clientMembers: [membership('p-other-company', 'tm-1')],
    },
    {
        id: 'p-member-only',
        companyId: 'co-1',
        clientId: 'client-1',
        name: 'Member assigned with viewer flags',
        clientMembers: [
            membership('p-member-only', 'tm-1', { role: 'viewer', canUploadDocuments: true }),
        ],
    },
];

const matchesWhere = (project: FixtureProject, where: any): boolean => {
    if (where.id !== undefined) {
        if (typeof where.id === 'string' && project.id !== where.id) return false;
        if (typeof where.id === 'object' && where.id !== null && Array.isArray(where.id.in)) {
            if (!where.id.in.includes(project.id)) return false;
        }
    }
    if (where.companyId !== undefined && project.companyId !== where.companyId) return false;
    if (where.clientId !== undefined && project.clientId !== where.clientId) return false;

    const some = where.clientMembers?.some;
    if (some) {
        if (some.clientTeamMemberId !== undefined) {
            if (!project.clientMembers.some((m) => m.clientTeamMemberId === some.clientTeamMemberId)) {
                return false;
            }
        } else if (project.clientMembers.length === 0) {
            // Mirrors Prisma: `some` with no field filter still requires a related row.
            return false;
        }
    }
    return true;
};

const mainClient: PortalActor = { actorType: 'client', clientId: 'client-1', companyId: 'co-1' };
const member: PortalActor = {
    actorType: 'client_member',
    clientId: 'client-1',
    memberId: 'tm-1',
    companyId: 'co-1',
};

describe('portal access resolver', () => {
    beforeEach(() => {
        (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            const found = projects.find((p) => matchesWhere(p, args?.where ?? {}));
            if (!found) return null;

            const result: any = { ...found };
            const include = args?.include;
            if (include && include.clientMembers) {
                const includeWhere = include.clientMembers.where ?? {};
                result.clientMembers = found.clientMembers.filter(
                    (m) =>
                        includeWhere.clientTeamMemberId === undefined ||
                        m.clientTeamMemberId === includeWhere.clientTeamMemberId,
                );
            } else {
                delete result.clientMembers;
            }
            return result;
        });
    });

    describe('accessibleProjectWhere', () => {
        it('main client scopes by clientId', () => {
            expect(accessibleProjectWhere(mainClient)).toEqual({ clientId: 'client-1' });
        });

        it('member scopes by ProjectClientMember membership', () => {
            expect(accessibleProjectWhere(member)).toEqual({
                clientMembers: { some: { clientTeamMemberId: 'tm-1' } },
            });
        });
    });

    describe('isMainClient', () => {
        it('is true only for the main client actor', () => {
            expect(isMainClient(mainClient)).toBe(true);
            expect(isMainClient(member)).toBe(false);
        });
    });

    describe('getProjectAccess', () => {
        it('main client can access every project of its own client, even with no client members', async () => {
            const first = await getProjectAccess(mainClient, 'p-main-1');
            expect(first).not.toBeNull();
            expect(first!.project.id).toBe('p-main-1');
            expect(first!.isMainClient).toBe(true);
            expect(first!.membership).toBeUndefined();

            const second = await getProjectAccess(mainClient, 'p-main-2');
            expect(second).not.toBeNull();
            expect(second!.project.id).toBe('p-main-2');
        });

        it('main client gets null for another client project', async () => {
            await expect(getProjectAccess(mainClient, 'p-other-client')).resolves.toBeNull();
        });

        it('member can access only assigned projects', async () => {
            const access = await getProjectAccess(member, 'p-member-only');
            expect(access).not.toBeNull();
            expect(access!.project.id).toBe('p-member-only');
            expect(access!.isMainClient).toBe(false);
            expect(access!.membership?.clientTeamMemberId).toBe('tm-1');
        });

        it('member gets null for a project without membership', async () => {
            await expect(getProjectAccess(member, 'p-main-2')).resolves.toBeNull();
            await expect(getProjectAccess(member, 'p-other-client')).resolves.toBeNull();
        });

        it('member receives its membership flags', async () => {
            const access = await getProjectAccess(member, 'p-main-1');
            expect(access!.membership).toMatchObject({
                role: 'manager',
                canManageTasks: true,
                canReviewMilestones: true,
                canComment: true,
            });
        });

        it('returns null for a project in another company', async () => {
            await expect(getProjectAccess(mainClient, 'p-other-company')).resolves.toBeNull();
            await expect(getProjectAccess(member, 'p-other-company')).resolves.toBeNull();
        });

        it('member actor without memberId gets nothing', async () => {
            const brokenMember: PortalActor = {
                actorType: 'client_member',
                clientId: 'client-1',
                companyId: 'co-1',
            };
            await expect(getProjectAccess(brokenMember, 'p-main-1')).resolves.toBeNull();
        });

        it('unknown project id returns null', async () => {
            await expect(getProjectAccess(mainClient, 'p-missing')).resolves.toBeNull();
        });
    });
});
