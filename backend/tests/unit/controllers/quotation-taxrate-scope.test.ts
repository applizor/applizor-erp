import prisma from '@/prisma/client';
import { createQuotation, updateQuotation } from '@/controllers/quotation.controller';
import { PermissionService } from '@/services/permission.service';
import { InvoiceService } from '@/services/invoice.service';

// B1a-4 (quotation side): TaxRate fetch company-scoped + inactive/foreign id par 400, silent 0% nahi.
jest.mock('@/prisma/client', () => ({
    taxRate: { findMany: jest.fn() },
    quotation: { count: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getScopedWhereClause: jest.fn() },
}));
jest.mock('@/services/invoice.service', () => ({
    InvoiceService: { generateNextNumber: jest.fn() },
}));
jest.mock('@/services/currency.service', () => ({
    CurrencyService: { convert: jest.fn() },
}));

const RATES = [
    { id: 'tr-active', companyId: 'comp-1', isActive: true, percentage: 18, name: 'GST 18' },
    { id: 'tr-inactive', companyId: 'comp-1', isActive: false, percentage: 12, name: 'GST 12 (off)' },
    { id: 'tr-foreign', companyId: 'comp-2', isActive: true, percentage: 5, name: 'Other co rate' },
];

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const caller = (body: any, extra: any = {}) => ({
    user: { id: 'u1', companyId: 'comp-1' },
    userId: 'u1',
    body,
    params: {},
    headers: {},
    socket: {},
    ...extra,
} as any);

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({});
    (InvoiceService.generateNextNumber as jest.Mock).mockResolvedValue('QUO-2026-00001');
    (prisma.taxRate.findMany as jest.Mock).mockImplementation(async ({ where }: any) =>
        RATES.filter(r =>
            where.id.in.includes(r.id) &&
            r.companyId === where.companyId &&
            (where.isActive === undefined || r.isActive === where.isActive)
        )
    );
    (prisma.quotation.count as jest.Mock).mockResolvedValue(1);
    (prisma.quotation.findFirst as jest.Mock).mockResolvedValue({
        id: 'q1', companyId: 'comp-1', currency: 'INR', isTaxInclusive: false,
    });
    (prisma.quotation.create as jest.Mock).mockResolvedValue({ id: 'q1' });
    (prisma.quotation.update as jest.Mock).mockResolvedValue({ id: 'q1' });
});

const items = (taxRateIds: string[]) => [
    { description: 'item', quantity: 1, unitPrice: 100, taxRateIds },
];

describe('B1a-4 quotation tax-rate company scope', () => {
    it('create: dusri company ka rate id 400 (silent 0% nahi)', async () => {
        const res = mockRes();
        await createQuotation(caller({ items: items(['tr-foreign']) }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0].error).toMatch(/tax rate/i);
        expect(prisma.quotation.create).not.toHaveBeenCalled();
    });

    it('create: inactive rate id 400', async () => {
        const res = mockRes();
        await createQuotation(caller({ items: items(['tr-inactive']) }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.quotation.create).not.toHaveBeenCalled();
    });

    it('update: dusri company ka rate id 400', async () => {
        const res = mockRes();
        await updateQuotation(caller({ items: items(['tr-foreign']) }, { params: { id: 'q1' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0].error).toMatch(/tax rate/i);
    });
});
