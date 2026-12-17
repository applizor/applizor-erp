import prisma from '@/prisma/client';
import { getInvoices } from '@/controllers/invoice.controller';

jest.mock('@/prisma/client', () => ({
    invoice: { findMany: jest.fn(), count: jest.fn() },
}));
jest.mock('@/services/invoice.service', () => ({ InvoiceService: {} }));
jest.mock('@/services/document.service', () => ({ __esModule: true, default: {} }));
jest.mock('@/services/email.service', () => ({}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (query: Record<string, any> = {}) => ({
    query,
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
    userId: 'u1',
} as any);

const whereOf = () => (prisma.invoice.findMany as jest.Mock).mock.calls[0][0].where;

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.invoice.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.invoice.count as jest.Mock).mockResolvedValue(0);
});

describe('getInvoices date filters', () => {
    it('startDate/endDate invoiceDate range banate hain (endDate pura din)', async () => {
        const res = mockRes();
        await getInvoices(req({ startDate: '2026-01-01', endDate: '2026-01-31' }), res);

        const expectedStart = new Date('2026-01-01');
        expectedStart.setHours(0, 0, 0, 0);
        const expectedEnd = new Date('2026-01-31');
        expectedEnd.setHours(23, 59, 59, 999);

        expect(whereOf().invoiceDate).toEqual({ gte: expectedStart, lte: expectedEnd });
    });

    it('sirf startDate ho to gte hi lagta hai', async () => {
        const res = mockRes();
        await getInvoices(req({ startDate: '2026-02-01' }), res);

        const expectedStart = new Date('2026-02-01');
        expectedStart.setHours(0, 0, 0, 0);

        expect(whereOf().invoiceDate).toEqual({ gte: expectedStart });
    });

    it('invalid date ignore hoti hai (invalid Date Prisma ko nahi jata)', async () => {
        const res = mockRes();
        await getInvoices(req({ startDate: 'not-a-date' }), res);

        expect(whereOf().invoiceDate).toBeUndefined();
    });

    it('existing filters (status/clientId/search) intact rehte hain', async () => {
        const res = mockRes();
        await getInvoices(req({ status: 'paid', clientId: 'cl-1', search: 'INV' }), res);

        const where = whereOf();
        expect(where.companyId).toBe('comp-1');
        expect(where.status).toBe('paid');
        expect(where.clientId).toBe('cl-1');
        expect(where.OR).toEqual([
            { invoiceNumber: { contains: 'INV', mode: 'insensitive' } },
            { client: { name: { contains: 'INV', mode: 'insensitive' } } },
        ]);
    });
});

describe('getInvoices overdue filter', () => {
    it("overdue=true dueDate<today AND status in ['sent','partial'] lagata hai", async () => {
        const res = mockRes();
        await getInvoices(req({ overdue: 'true' }), res);

        const and = whereOf().AND;
        expect(and).toHaveLength(2);
        expect(and[0]).toEqual({ status: { in: ['sent', 'partial'] } });

        const expectedToday = new Date();
        expectedToday.setHours(0, 0, 0, 0);
        expect(and[1].dueDate.lt.getTime()).toBe(expectedToday.getTime());
    });

    it("overdue != 'true' ho to filter nahi lagta", async () => {
        const res = mockRes();
        await getInvoices(req({ overdue: 'false' }), res);

        expect(whereOf().AND).toBeUndefined();
        expect(whereOf().dueDate).toBeUndefined();
    });

    it('explicit status filter bhi overdue ke saath combine hota hai', async () => {
        const res = mockRes();
        await getInvoices(req({ status: 'sent', overdue: 'true' }), res);

        const where = whereOf();
        expect(where.status).toBe('sent');
        expect(where.AND[0]).toEqual({ status: { in: ['sent', 'partial'] } });
    });
});
