import prisma from '@/prisma/client';
import { InvoiceService } from '@/services/invoice.service';
import { PermissionService } from '@/services/permission.service';
import { billMilestone } from '@/controllers/project.controller';

// PM-4 item 6: milestone -> invoice.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    milestone: { findFirst: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    employee: { findUnique: jest.fn() },
    projectMember: { findFirst: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn() } }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/invoice.service', () => ({
    InvoiceService: { createInvoice: jest.fn(), deleteInvoice: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (params: any) => ({
    params,
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
} as any);

const PROJECT = { id: 'p1', companyId: 'comp-1', name: 'Proj', clientId: 'c1', currency: 'INR' };
const MILESTONE = { id: 'm1', projectId: 'p1', title: 'Phase 1', amount: 5000, currency: 'INR', invoiceId: null };
const INVOICE = { id: 'inv1', invoiceNumber: 'INV-2026-00001', status: 'draft', total: 5000 };

beforeEach(() => {
    jest.clearAllMocks();
    // Default: caller project scope all (existing behaviour), member-scope tests override.
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.project.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        where.id === PROJECT.id && where.companyId === PROJECT.companyId ? { ...PROJECT } : null);
    (prisma.milestone.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        where.id === MILESTONE.id && where.projectId === MILESTONE.projectId ? { ...MILESTONE } : null);
    (prisma.milestone.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    (InvoiceService.createInvoice as jest.Mock).mockResolvedValue({ ...INVOICE });
    (InvoiceService.deleteInvoice as jest.Mock).mockResolvedValue(undefined);
});

describe('PM-4 item 6: bill milestone', () => {
    it('invoice create karke milestone se link karta hai (single item, milestone amount/currency/client/project)', async () => {
        const res = mockRes();
        await billMilestone(req({ id: 'p1', milestoneId: 'm1' }), res);

        expect(InvoiceService.createInvoice).toHaveBeenCalledWith(expect.objectContaining({
            companyId: 'comp-1',
            clientId: 'c1',
            projectId: 'p1',
            type: 'invoice',
            currency: 'INR',
            items: [expect.objectContaining({ description: 'Phase 1', quantity: 1, rate: 5000 })],
        }));
        // createInvoice type=invoice par service draft banata hai (ledger send par post hota hai) — decision tested.
        expect(prisma.milestone.updateMany).toHaveBeenCalledWith({
            where: { id: 'm1', invoiceId: null },
            data: { invoiceId: 'inv1' },
        });
        expect(res.status).toHaveBeenCalledWith(201);
        expect((res.json as jest.Mock).mock.calls[0][0]).toEqual(expect.objectContaining({ id: 'inv1', status: 'draft' }));
    });

    it('already billed milestone par 409 aur koi naya invoice nahi', async () => {
        (prisma.milestone.findFirst as jest.Mock).mockResolvedValue({ ...MILESTONE, invoiceId: 'inv-old' });

        const res = mockRes();
        await billMilestone(req({ id: 'p1', milestoneId: 'm1' }), res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(InvoiceService.createInvoice).not.toHaveBeenCalled();
    });

    it('dusre project ka milestone 404 hota hai (project id match zaroori)', async () => {
        const res = mockRes();
        await billMilestone(req({ id: 'p1', milestoneId: 'm-foreign' }), res);

        expect(prisma.milestone.findFirst).toHaveBeenCalledWith({ where: { id: 'm-foreign', projectId: 'p1' } });
        expect(res.status).toHaveBeenCalledWith(404);
        expect(InvoiceService.createInvoice).not.toHaveBeenCalled();
    });

    it('project me client na ho to 400', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({ ...PROJECT, clientId: null });

        const res = mockRes();
        await billMilestone(req({ id: 'p1', milestoneId: 'm1' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(InvoiceService.createInvoice).not.toHaveBeenCalled();
    });

    it('dusri company ka project 404', async () => {
        const res = mockRes();
        await billMilestone(req({ id: 'p-other', milestoneId: 'm1' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
    });

    it('concurrent bill (link claim fail) par invoice delete hoke 409', async () => {
        (prisma.milestone.updateMany as jest.Mock).mockResolvedValue({ count: 0 });

        const res = mockRes();
        await billMilestone(req({ id: 'p1', milestoneId: 'm1' }), res);

        expect(InvoiceService.deleteInvoice).toHaveBeenCalledWith('inv1', 'comp-1');
        expect(res.status).toHaveBeenCalledWith(409);
    });

    it('milestone amount zero/absent ho to 400', async () => {
        (prisma.milestone.findFirst as jest.Mock).mockResolvedValue({ ...MILESTONE, amount: 0 });

        const res = mockRes();
        await billMilestone(req({ id: 'p1', milestoneId: 'm1' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(InvoiceService.createInvoice).not.toHaveBeenCalled();
    });

    it('non-manager project member 403 (owned scope se arbitrary project bill nahi)', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-1' });
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'pm1', role: 'member', canManageTeam: false });

        const res = mockRes();
        await billMilestone(req({ id: 'p1', milestoneId: 'm1' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(InvoiceService.createInvoice).not.toHaveBeenCalled();
        expect(prisma.milestone.updateMany).not.toHaveBeenCalled();
    });

    it('project manager bill kar sakta hai', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-1' });
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'pm1', role: 'manager', canManageTeam: false });

        const res = mockRes();
        await billMilestone(req({ id: 'p1', milestoneId: 'm1' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(InvoiceService.createInvoice).toHaveBeenCalled();
    });
});
