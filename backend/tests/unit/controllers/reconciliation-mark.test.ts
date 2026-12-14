import prisma from '@/prisma/client';
import { markReconciled } from '@/controllers/reconciliation.controller';
import reconciliationRoutes from '@/routes/reconciliation.routes';

// B1a-3: markReconciled company scope + Accounting.update permission + audit log.
jest.mock('@/prisma/client', () => ({
    journalEntryLine: { findMany: jest.fn(), updateMany: jest.fn() },
    auditLog: { create: jest.fn() },
}));

const LINES = [
    { id: 'line-mine', companyId: 'comp-1' },
    { id: 'line-other', companyId: 'comp-2' },
];

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const caller = (body: any, user: any = { id: 'u1', companyId: 'comp-1' }) =>
    ({ body, user, userId: 'u1', headers: {}, socket: {} } as any);

beforeEach(() => {
    (prisma.journalEntryLine.findMany as jest.Mock).mockImplementation(async ({ where }: any) => {
        const ids: string[] = where.id.in;
        return LINES
            .filter(l => ids.includes(l.id) && l.companyId === where.journalEntry.companyId)
            .map(l => ({ id: l.id }));
    });
    (prisma.journalEntryLine.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    (prisma.auditLog.create as jest.Mock).mockResolvedValue({});
});

describe('B1a-3 markReconciled company scope', () => {
    it('line ids company filter se guzarti hain; dusri company ki line update nahi hoti', async () => {
        const res = mockRes();
        await markReconciled(caller({ lineIds: ['line-mine', 'line-other'] }), res);

        expect(prisma.journalEntryLine.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                id: { in: ['line-mine', 'line-other'] },
                journalEntry: { companyId: 'comp-1' },
            }),
        }));

        const updateArgs = (prisma.journalEntryLine.updateMany as jest.Mock).mock.calls[0][0];
        expect(updateArgs.where.id.in).toEqual(['line-mine']);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reconciled: 1, ignored: 1 }));
    });

    it('audit log Accounting module me company ke saath likha jata hai', async () => {
        const res = mockRes();
        await markReconciled(caller({ lineIds: ['line-mine'] }), res);

        expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                module: 'Accounting',
                companyId: 'comp-1',
                entityType: 'JournalEntryLine',
            }),
        }));
    });

    it('invalid lineIds (non-string) par 400, koi update nahi', async () => {
        const res = mockRes();
        await markReconciled(caller({ lineIds: [123, null, ''] }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.journalEntryLine.updateMany).not.toHaveBeenCalled();
    });

    it('route par Accounting.update permission lagta hai', async () => {
        const layer: any = (reconciliationRoutes as any).stack.find(
            (l: any) => l.route?.path === '/reconciliation/mark'
        );
        expect(layer).toBeTruthy();
        const permMw = layer.route.stack[1].handle;

        const noPermUser = {
            roles: [{ role: { name: 'Employee', permissions: [{ module: 'Accounting', updateLevel: 'none' }] } }],
        };
        const res1 = mockRes();
        await permMw({ user: noPermUser, body: {}, headers: {} }, res1, jest.fn());
        expect(res1.status).toHaveBeenCalledWith(403);

        const permUser = {
            roles: [{ role: { name: 'Employee', permissions: [{ module: 'Accounting', updateLevel: 'all' }] } }],
        };
        const res2 = mockRes();
        const next = jest.fn();
        await permMw({ user: permUser, body: {}, headers: {} }, res2, next);
        expect(next).toHaveBeenCalled();
    });
});
