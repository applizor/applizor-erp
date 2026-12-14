import prisma from '@/prisma/client';
import { InvoiceService } from '@/services/invoice.service';

// B1a-4 (invoice side): TaxRate fetch company-scoped + inactive reject, silent 0% nahi.
jest.mock('@/prisma/client', () => ({
    invoice: { findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    taxRate: { findMany: jest.fn() },
    $transaction: jest.fn(),
}));

const RATES = [
    { id: 'tr-active', companyId: 'comp-1', isActive: true, percentage: 18, name: 'GST 18' },
    { id: 'tr-inactive', companyId: 'comp-1', isActive: false, percentage: 12, name: 'GST 12 (off)' },
    { id: 'tr-foreign', companyId: 'comp-2', isActive: true, percentage: 5, name: 'Other co rate' },
];

const invoiceData = (taxRateIds: string[]) => ({
    companyId: 'comp-1',
    clientId: 'c1',
    invoiceDate: new Date(),
    dueDate: new Date(),
    items: [{ description: 'item', quantity: 1, rate: 100, taxRateIds }],
});

beforeEach(() => {
    (prisma.invoice.findUnique as jest.Mock).mockResolvedValue({
        id: 'inv-1', companyId: 'comp-1', isTaxInclusive: false,
    });
    (prisma.taxRate.findMany as jest.Mock).mockImplementation(async ({ where }: any) =>
        RATES.filter(r =>
            where.id.in.includes(r.id) &&
            r.companyId === where.companyId &&
            (where.isActive === undefined || r.isActive === where.isActive)
        )
    );
});

describe('B1a-4 invoice tax-rate company scope', () => {
    it('dusri company ka tax rate id reject hota hai (silent 0% nahi)', async () => {
        await expect(InvoiceService.updateInvoice('inv-1', invoiceData(['tr-foreign'])) as any)
            .rejects.toThrow(/Invalid or inactive tax rate/);
    });

    it('inactive tax rate id reject hota hai', async () => {
        await expect(InvoiceService.updateInvoice('inv-1', invoiceData(['tr-inactive'])) as any)
            .rejects.toThrow(/Invalid or inactive tax rate/);
    });

    it('taxRate query companyId + isActive se filter hoti hai', async () => {
        await InvoiceService.updateInvoice('inv-1', invoiceData(['tr-foreign'])).catch(() => undefined);

        expect(prisma.taxRate.findMany).toHaveBeenCalledWith({
            where: { id: { in: ['tr-foreign'] }, companyId: 'comp-1', isActive: true },
        });
    });
});
