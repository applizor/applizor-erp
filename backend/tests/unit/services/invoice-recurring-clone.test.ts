import prisma from '@/prisma/client';
import { InvoiceService } from '@/services/invoice.service';

// B2b-1 item 5: recurring clone fidelity.
// A recurring invoice clone must keep isTaxInclusive and the tax snapshot
// (percentages/amounts) instead of repricing from live TaxRate rows.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        invoice: { findMany: jest.fn(), update: jest.fn() },
    },
}));

const mockPrisma = prisma as any;

describe('B2b-1 recurring clone fidelity', () => {
    beforeEach(() => {
        mockPrisma.invoice.findMany.mockResolvedValue([{
            id: 'inv-src',
            companyId: 'comp-1',
            clientId: 'c-1',
            currency: 'INR',
            isTaxInclusive: true,
            notes: null,
            terms: null,
            discount: 0,
            recurringNextRun: new Date('2026-12-01'),
            nextOccurrence: new Date('2026-12-01'),
            recurringInterval: 'monthly',
            recurringEndDate: null,
            items: [{
                description: 'item',
                quantity: 1,
                rate: 100,
                hsnSacCode: null,
                unit: null,
                discount: 0,
                appliedTaxes: [
                    { taxRateId: 'tr-cgst', name: 'CGST 9', percentage: 9, amount: 7.63 },
                    { taxRateId: 'tr-sgst', name: 'SGST 9', percentage: 9, amount: 7.62 },
                ],
            }],
        }]);
        mockPrisma.invoice.update.mockResolvedValue({});
    });

    it('inclusive recurring invoice inclusive hi rehta hai aur tax snapshot same rehta hai', async () => {
        const spy = jest.spyOn(InvoiceService, 'createInvoice').mockResolvedValue({ id: 'inv-new' } as any);

        const results = await InvoiceService.processRecurringInvoices();

        expect(results).toEqual([{ sourceId: 'inv-src', newId: 'inv-new' }]);
        const payload = spy.mock.calls[0][0] as any;
        expect(payload.isTaxInclusive).toBe(true);
        expect(payload.items[0].explicitAppliedTaxes.map((t: any) => [t.taxRateId, t.percentage, t.amount])).toEqual([
            ['tr-cgst', 9, 7.63],
            ['tr-sgst', 9, 7.62],
        ]);
        expect(mockPrisma.invoice.update).toHaveBeenCalled();
    });
});
