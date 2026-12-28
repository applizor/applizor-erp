/**
 * PM-4 fix: portal dashboard billing widgets sirf main client ke liye.
 * Client team member ko invoice totals/counts nahi milte (invoice routes
 * pehle se requireMainClient hain) — member ke liye 0.
 */
import prisma from '@/prisma/client';
import { getDashboardSummary } from '@/controllers/portal.controller';
import type { PortalActor } from '@/utils/portal-access';

jest.mock('@/prisma/client', () => ({
    invoice: { findMany: jest.fn() },
    project: { findMany: jest.fn() },
    task: { findMany: jest.fn() },
    taskComment: { findMany: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/notification.service', () => ({ NotificationService: {} }));
jest.mock('@/services/permission.service', () => ({ PermissionService: {} }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const reqFor = (actor: PortalActor) => ({
    portalActor: actor,
    clientId: actor.clientId,
    client: { id: actor.clientId, name: 'Acme', currency: 'INR', company: { currency: 'INR' } },
    headers: {}, params: {}, query: {}, body: {},
} as any);

const mainClient: PortalActor = { actorType: 'client', clientId: 'client-1', companyId: 'co-1' };
const member: PortalActor = { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: 'co-1' };

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.project.findMany as jest.Mock).mockResolvedValue([
        { id: 'p-1', status: 'active', statuses: [] },
        { id: 'p-2', status: 'active', statuses: [] },
    ]);
    (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskComment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.invoice.findMany as jest.Mock).mockResolvedValue([
        { total: 100, paidAmount: 25, status: 'sent', currency: 'INR' },
        { total: 50, paidAmount: 0, status: 'overdue', currency: 'INR' },
        { total: 999, paidAmount: 0, status: 'paid', currency: 'INR' },
        { total: 999, paidAmount: 0, status: 'cancelled', currency: 'INR' },
    ]);
});

describe('portal dashboard billing widgets', () => {
    it('main client ko invoice totals/counts milte hain (draft excluded, partial paid subtracted)', async () => {
        const res = mockRes();
        await getDashboardSummary(reqFor(mainClient), res);

        expect(prisma.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { clientId: 'client-1', status: { not: 'draft' } },
        }));
        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.pendingInvoicesCount).toBe(2);
        expect(payload.totalDue).toBe(125);
    });

    it('member ko invoice totals/counts nahi milte (0), invoice query bhi nahi chalti', async () => {
        const res = mockRes();
        await getDashboardSummary(reqFor(member), res);

        expect(prisma.invoice.findMany).not.toHaveBeenCalled();
        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.pendingInvoicesCount).toBe(0);
        expect(payload.totalDue).toBe(0);
        // Baaki widgets member ke accessible projects par chalte rahenge.
        expect(payload.activeProjects).toBe(2);
    });
});
