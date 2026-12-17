import prisma from '@/prisma/client';
import { getClientSummary } from '@/controllers/client.controller';
import { PermissionService } from '@/services/permission.service';

jest.mock('@/prisma/client', () => ({
    client: { findFirst: jest.fn() },
    invoice: { groupBy: jest.fn(), aggregate: jest.fn() },
    project: { groupBy: jest.fn() },
    task: { count: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({ notifyDocumentStatus: jest.fn() }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (id: string) => ({
    params: { id },
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
    userId: 'u1',
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.invoice.groupBy as jest.Mock).mockResolvedValue([
        { status: 'paid', _sum: { total: 500, paidAmount: 500 }, _count: { id: 1 } },
        { status: 'sent', _sum: { total: 300, paidAmount: 100 }, _count: { id: 1 } },
    ]);
    (prisma.invoice.aggregate as jest.Mock).mockResolvedValue({
        _sum: { total: 300, paidAmount: 100 },
    });
    (prisma.project.groupBy as jest.Mock).mockResolvedValue([
        { status: 'active', _count: { id: 2 } },
        { status: 'planning', _count: { id: 1 } },
    ]);
    (prisma.task.count as jest.Mock).mockResolvedValue(7);
});

describe('getClientSummary', () => {
    it('foreign company ka client 404 deta hai (koi aggregate nahi)', async () => {
        (prisma.client.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await getClientSummary(req('foreign-client'), res);

        expect(prisma.client.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: 'foreign-client', companyId: 'comp-1' } }),
        );
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.invoice.groupBy).not.toHaveBeenCalled();
        expect(prisma.project.groupBy).not.toHaveBeenCalled();
        expect(prisma.task.count).not.toHaveBeenCalled();
    });

    it('apne client ka summary aggregate karta hai (invoice status sums, outstanding, projects, tasks)', async () => {
        (prisma.client.findFirst as jest.Mock).mockResolvedValue({ id: 'cl-1', name: 'Acme' });

        const res = mockRes();
        await getClientSummary(req('cl-1'), res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(payload.client).toEqual({ id: 'cl-1', name: 'Acme' });
        expect(payload.invoices.byStatus).toEqual([
            { status: 'paid', count: 1, total: 500, paidAmount: 500 },
            { status: 'sent', count: 1, total: 300, paidAmount: 100 },
        ]);
        expect(payload.invoices.totalInvoiced).toBe(800);
        expect(payload.invoices.outstanding).toBe(200);
        expect(payload.projects).toEqual({ total: 3, byStatus: { active: 2, planning: 1 } });
        expect(payload.tasks).toEqual({ total: 7 });
    });

    it('saare aggregates company + client scope me chalte hain', async () => {
        (prisma.client.findFirst as jest.Mock).mockResolvedValue({ id: 'cl-1', name: 'Acme' });

        const res = mockRes();
        await getClientSummary(req('cl-1'), res);

        expect((prisma.invoice.groupBy as jest.Mock).mock.calls[0][0].where).toEqual({
            companyId: 'comp-1',
            clientId: 'cl-1',
        });
        expect((prisma.invoice.aggregate as jest.Mock).mock.calls[0][0].where).toEqual({
            companyId: 'comp-1',
            clientId: 'cl-1',
            status: { in: ['sent', 'partial', 'overdue'] },
        });
        expect((prisma.project.groupBy as jest.Mock).mock.calls[0][0].where).toEqual({
            companyId: 'comp-1',
            clientId: 'cl-1',
        });
        expect((prisma.task.count as jest.Mock).mock.calls[0][0]).toEqual({
            where: { project: { clientId: 'cl-1', companyId: 'comp-1' } },
        });
    });

    it('Client read permission na ho to 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = mockRes();
        await getClientSummary(req('cl-1'), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.client.findFirst).not.toHaveBeenCalled();
    });
});
