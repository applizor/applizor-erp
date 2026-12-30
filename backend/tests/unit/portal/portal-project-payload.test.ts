import prisma from '@/prisma/client';
import { getMyProjects, getPortalProjectMilestones } from '@/controllers/portal.controller';
import type { PortalActor } from '@/utils/portal-access';

// PM-1 fix 6: portal project payload explicit DTO (budget/settings/git fields kabhi nahi).
// PM-1 fix 7: milestone amount sirf main client ya canViewBudget member ko.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn(), findMany: jest.fn() },
    task: { groupBy: jest.fn() },
    milestone: { findMany: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn() } }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({ PermissionService: {} }));

const FULL_PROJECT = {
    id: 'p1',
    companyId: 'co-1',
    clientId: 'c1',
    name: 'Project 1',
    description: 'Desc',
    status: 'active',
    priority: 'high',
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-02-01'),
    currency: 'INR',
    isBillable: true,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-02'),
    // Ye sab portal payload me kabhi nahi jane chahiye:
    budget: 100000,
    actualRevenue: 50000,
    actualExpenses: 20000,
    settings: { permissions: {}, teamsWebhookUrl: 'https://evil' },
    gitRepoUrl: 'git@internal:secret',
    systemPath: '/srv/secret',
    gitBranch: 'main',
    _count: { tasks: 5, members: 3 },
    statuses: [],
    clientMembers: [
        {
            id: 'pcm1',
            projectId: 'p1',
            clientTeamMemberId: 'tm1',
            role: 'member',
            canViewBudget: false,
            canManageTasks: false,
            canReviewMilestones: false,
            clientTeamMember: { id: 'tm1', name: 'Team Member', email: 'tm@acme.test', password: 'hash' },
        },
    ],
    invoices: [
        { id: 'inv1', invoiceNumber: 'INV-1', invoiceDate: new Date('2026-01-05'), total: 1000, paidAmount: 0, status: 'sent', subtotal: 900, tax: 100 },
    ],
    members: [{ id: 'pm1', employee: { firstName: 'Staff', lastName: 'One', email: 'staff@corp.test' } }],
};

/** Prisma select projection ko honour karta hai taaki select hi test ho. */
const applySelect = (select: any, row: any): any => {
    if (!select || !row || typeof row !== 'object') return row;
    if (Array.isArray(row)) return row.map((r) => applySelect(select, r));
    const out: any = {};
    for (const key of Object.keys(select)) {
        const spec = select[key];
        if (spec === true) {
            out[key] = row[key];
        } else if (spec && typeof spec === 'object' && spec.select) {
            out[key] = applySelect(spec.select, row[key]);
        }
    }
    return out;
};

const mainClient: PortalActor = { actorType: 'client', clientId: 'c1', companyId: 'co-1' };
const member: PortalActor = { actorType: 'client_member', clientId: 'c1', memberId: 'tm1', companyId: 'co-1' };

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const reqFor = (actor: PortalActor, overrides: any = {}) =>
    ({
        portalActor: actor,
        clientId: actor.clientId,
        client: { id: actor.clientId, name: 'Acme', companyId: actor.companyId },
        headers: {}, params: {}, query: {}, body: {},
        ...overrides,
    }) as any;

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.project.findMany as jest.Mock).mockImplementation(async ({ select }: any) =>
        [applySelect(select, FULL_PROJECT)]);
    (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
        const where = args?.where || {};
        if (where.id !== 'p1') return null;
        if (where.companyId && where.companyId !== 'co-1') return null;
        const result: any = { ...FULL_PROJECT };
        if (args?.include?.clientMembers) {
            result.clientMembers = FULL_PROJECT.clientMembers;
        } else {
            delete result.clientMembers;
        }
        return result;
    });
    (prisma.task.groupBy as jest.Mock).mockResolvedValue([
        { projectId: 'p1', status: 'todo', _count: { id: 5 } },
    ]);
    (prisma.milestone.findMany as jest.Mock).mockResolvedValue([
        { id: 'm1', projectId: 'p1', title: 'M1', amount: 5000, order: 0 },
        { id: 'm2', projectId: 'p1', title: 'M2', amount: 2500, order: 1 },
    ]);
});

describe('portal project payload DTO (PM-1 fix 6)', () => {
    it('main client payload me budget/settings/git fields nahi hote, allowed fields hote hain', async () => {
        const res = mockRes();
        await getMyProjects(reqFor(mainClient), res);

        const project = (res.json as jest.Mock).mock.calls[0][0][0];
        expect(project.id).toBe('p1');
        expect(project.name).toBe('Project 1');
        expect(project.currency).toBe('INR');
        expect(project._count).toEqual({ tasks: 5, members: 3 });
        expect(project.showDeliveryTeamInPortal).toBe(false);
        expect(project.members).toEqual([]);
        expect(project.clientMembers[0].clientTeamMember.name).toBe('Team Member');
        for (const leaked of ['budget', 'actualRevenue', 'actualExpenses', 'settings', 'gitRepoUrl', 'systemPath', 'gitBranch']) {
            expect(project).not.toHaveProperty(leaked);
        }
    });

    it('delivery team tab tabhi dikhta hai jab settings.portal.showDeliveryTeam === true ho', async () => {
        (prisma.project.findMany as jest.Mock).mockImplementationOnce(async ({ select }: any) => [
            applySelect(select, {
                ...FULL_PROJECT,
                settings: { ...FULL_PROJECT.settings, portal: { showDeliveryTeam: true } },
            }),
        ]);
        const res = mockRes();
        await getMyProjects(reqFor(mainClient), res);

        const project = (res.json as jest.Mock).mock.calls[0][0][0];
        expect(project.showDeliveryTeamInPortal).toBe(true);
        expect(project.members).toHaveLength(1);
        expect(project).not.toHaveProperty('settings');
    });

    it('main client ko invoices mil sakte hain (billing main client ke paas)', async () => {
        const res = mockRes();
        await getMyProjects(reqFor(mainClient), res);

        const project = (res.json as jest.Mock).mock.calls[0][0][0];
        expect(project.invoices).toHaveLength(1);
    });

    it('member payload me invoices include nahi hote (billing main client only)', async () => {
        const res = mockRes();
        await getMyProjects(reqFor(member), res);

        const project = (res.json as jest.Mock).mock.calls[0][0][0];
        expect(project).not.toHaveProperty('invoices');
        expect(project).not.toHaveProperty('budget');
        expect(project).not.toHaveProperty('settings');
        // Member ko project summary fields milte hain
        expect(project.id).toBe('p1');
        expect(project._count).toEqual({ tasks: 5, members: 3 });
    });
});

describe('portal milestone amount masking (PM-1 fix 7)', () => {
    it('member bina canViewBudget → amount masked (null)', async () => {
        const res = mockRes();
        await getPortalProjectMilestones(reqFor(member, { params: { id: 'p1' } }), res);

        const milestones = (res.json as jest.Mock).mock.calls[0][0];
        expect(milestones.map((m: any) => m.id)).toEqual(['m1', 'm2']);
        expect(milestones.every((m: any) => m.amount === null)).toBe(true);
    });

    it('member canViewBudget ke saath → amount present', async () => {
        (prisma.project.findFirst as jest.Mock).mockImplementation(async () => ({
            ...FULL_PROJECT,
            clientMembers: [{ ...FULL_PROJECT.clientMembers[0], canViewBudget: true }],
        }));
        const res = mockRes();
        await getPortalProjectMilestones(reqFor(member, { params: { id: 'p1' } }), res);

        const milestones = (res.json as jest.Mock).mock.calls[0][0];
        expect(milestones[0].amount).toBe(5000);
    });

    it('main client → amount present', async () => {
        const res = mockRes();
        await getPortalProjectMilestones(reqFor(mainClient, { params: { id: 'p1' } }), res);

        const milestones = (res.json as jest.Mock).mock.calls[0][0];
        expect(milestones[0].amount).toBe(5000);
    });
});
