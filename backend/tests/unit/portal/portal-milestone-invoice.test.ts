import prisma from '@/prisma/client';
import { getPortalProjectMilestones } from '@/controllers/portal.controller';
import type { PortalActor } from '@/utils/portal-access';

// PM-4 item 6: invoice link sirf main client ko; amount masking waise hi.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    milestone: { findMany: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn() } }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({ PermissionService: {} }));

const PROJECT = {
    id: 'p1', companyId: 'co-1', clientId: 'c1', name: 'Proj', status: 'active',
    updatedAt: new Date('2026-01-01'), clientMembers: [],
};
const MILESTONE = {
    id: 'm1', projectId: 'p1', title: 'M1', amount: 5000, order: 0,
    invoiceId: 'inv1', invoice: { id: 'inv1', invoiceNumber: 'INV-2026-00001' },
    _count: { tasks: 0 },
};

const mainClient: PortalActor = { actorType: 'client', clientId: 'c1', companyId: 'co-1' };
const member: PortalActor = { actorType: 'client_member', clientId: 'c1', memberId: 'tm1', companyId: 'co-1' };

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const reqFor = (actor: PortalActor, overrides: any = {}) => ({
    portalActor: actor,
    clientId: actor.clientId,
    client: { id: actor.clientId, name: 'Acme', companyId: actor.companyId },
    headers: {}, params: {}, query: {}, body: {},
    ...overrides,
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
        const where = args?.where || {};
        if (where.id !== 'p1' || where.companyId !== 'co-1') return null;
        const result: any = { ...PROJECT };
        if (args?.include?.clientMembers) result.clientMembers = PROJECT.clientMembers;
        return result;
    });
    (prisma.milestone.findMany as jest.Mock).mockResolvedValue([{ ...MILESTONE }]);
});

describe('PM-4 item 6: portal milestone invoice visibility', () => {
    it('main client ko invoiceId + invoiceNumber dikhte hain, amount bhi', async () => {
        const res = mockRes();
        await getPortalProjectMilestones(reqFor(mainClient, { params: { id: 'p1' } }), res);

        const row = (res.json as jest.Mock).mock.calls[0][0][0];
        expect(row.invoiceId).toBe('inv1');
        expect(row.invoiceNumber).toBe('INV-2026-00001');
        expect(row.amount).toBe(5000);
        expect(row.invoice).toBeUndefined(); // sirf fields, poori relation nahi
    });

    it('member ko invoice fields nahi milte (amount masking waise hi)', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            ...PROJECT,
            clientMembers: [{ id: 'pcm1', projectId: 'p1', clientTeamMemberId: 'tm1', role: 'member', canViewBudget: true }],
        });

        const res = mockRes();
        await getPortalProjectMilestones(reqFor(member, { params: { id: 'p1' } }), res);

        const row = (res.json as jest.Mock).mock.calls[0][0][0];
        expect(row).not.toHaveProperty('invoiceId');
        expect(row).not.toHaveProperty('invoiceNumber');
        expect(row.amount).toBe(5000); // canViewBudget true
        expect((prisma.milestone.findMany as jest.Mock).mock.calls[0][0].include.invoice).toBeUndefined();
    });

    it('member bina budget permission ke amount masked rehta hai', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            ...PROJECT,
            clientMembers: [{ id: 'pcm1', projectId: 'p1', clientTeamMemberId: 'tm1', role: 'member', canViewBudget: false }],
        });

        const res = mockRes();
        await getPortalProjectMilestones(reqFor(member, { params: { id: 'p1' } }), res);

        const row = (res.json as jest.Mock).mock.calls[0][0][0];
        expect(row.amount).toBeNull();
        expect(row).not.toHaveProperty('invoiceId');
    });
});
