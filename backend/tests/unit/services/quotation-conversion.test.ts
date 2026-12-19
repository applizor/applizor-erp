import prisma from '@/prisma/client';
import { InvoiceService, InvoiceServiceError } from '@/services/invoice.service';

// B2b-1 item 3: single quotation→invoice conversion service.
// Preserves isTaxInclusive + snapshot tax amounts, falls back to legacy scalar
// tax, self-heals lead-only quotations (400 instead of an FK 500) and is
// idempotent via convertedToInvoiceId.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        quotation: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
        invoice: { findFirst: jest.fn(), deleteMany: jest.fn() },
        lead: { findFirst: jest.fn() },
        client: { findFirst: jest.fn() },
        taxRate: { findMany: jest.fn() },
    },
}));

const mockPrisma = prisma as any;

const baseItem = (overrides: any = {}) => ({
    id: 'qi-1',
    description: 'item',
    quantity: 1,
    unitPrice: 100,
    discount: 0,
    tax: 18,
    taxRateId: null,
    hsnSacCode: null,
    unit: null,
    appliedTaxes: [
        { taxRateId: 'tr-cgst', name: 'CGST 9', percentage: 9, amount: 7.63 },
        { taxRateId: 'tr-sgst', name: 'SGST 9', percentage: 9, amount: 7.62 },
    ],
    ...overrides,
});

const quotation = (overrides: any = {}) => ({
    id: 'q-1',
    companyId: 'comp-1',
    clientId: 'c-1',
    leadId: null,
    isTaxInclusive: true,
    discount: 0,
    subtotal: 84.75,
    tax: 15.25,
    total: 100,
    currency: 'INR',
    notes: null,
    paymentTerms: null,
    convertedToInvoiceId: null,
    items: [baseItem()],
    ...overrides,
});

describe('B2b-1 quotation → invoice conversion', () => {
    let createSpy: jest.SpyInstance;

    beforeEach(() => {
        createSpy = jest.spyOn(InvoiceService, 'createInvoice').mockResolvedValue({ id: 'inv-1' } as any);
        mockPrisma.client.findFirst.mockResolvedValue({ id: 'c-1', companyId: 'comp-1' });
        mockPrisma.quotation.update.mockResolvedValue({});
        mockPrisma.quotation.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.invoice.findFirst.mockResolvedValue(null);
        mockPrisma.invoice.deleteMany.mockResolvedValue({ count: 0 });
        mockPrisma.taxRate.findMany.mockResolvedValue([]);
        mockPrisma.lead.findFirst.mockResolvedValue(null);
    });

    it('inclusive quotation inclusive hi rehta hai aur snapshot tax amounts preserve hote hain', async () => {
        mockPrisma.quotation.findFirst.mockResolvedValue(quotation());

        const invoice = await InvoiceService.convertQuotationToInvoice('q-1', 'comp-1');

        expect(invoice.id).toBe('inv-1');
        const payload = createSpy.mock.calls[0][0];
        expect(payload.isTaxInclusive).toBe(true);
        expect(payload.clientId).toBe('c-1');
        expect(payload.items[0].explicitAppliedTaxes).toEqual([
            { taxRateId: 'tr-cgst', name: 'CGST 9', percentage: 9, amount: 7.63 },
            { taxRateId: 'tr-sgst', name: 'SGST 9', percentage: 9, amount: 7.62 },
        ]);
        expect(mockPrisma.quotation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: 'q-1', convertedToInvoiceId: null }),
            data: expect.objectContaining({ convertedToInvoiceId: 'inv-1', status: 'accepted' }),
        }));
    });

    it('dobara convert duplicate invoice nahi banata (idempotent)', async () => {
        mockPrisma.quotation.findFirst
            .mockResolvedValueOnce(quotation())
            .mockResolvedValueOnce(quotation({ convertedToInvoiceId: 'inv-1' }));
        mockPrisma.invoice.findFirst.mockResolvedValue({ id: 'inv-1' });

        const first = await InvoiceService.convertQuotationToInvoice('q-1', 'comp-1');
        const second = await InvoiceService.convertQuotationToInvoice('q-1', 'comp-1');

        expect(first.id).toBe('inv-1');
        expect(second.id).toBe('inv-1');
        expect(createSpy).toHaveBeenCalledTimes(1);
    });

    it('lead-only quotation lead.convertedToClientId se self-heal hoti hai', async () => {
        mockPrisma.quotation.findFirst.mockResolvedValue(quotation({ clientId: null, leadId: 'lead-1' }));
        mockPrisma.lead.findFirst.mockResolvedValue({ id: 'lead-1', convertedToClientId: 'c-lead' });
        mockPrisma.client.findFirst.mockResolvedValue({ id: 'c-lead', companyId: 'comp-1' });

        await InvoiceService.convertQuotationToInvoice('q-1', 'comp-1');

        expect(createSpy.mock.calls[0][0].clientId).toBe('c-lead');
        expect(mockPrisma.quotation.update).toHaveBeenCalledWith({
            where: { id: 'q-1' },
            data: { clientId: 'c-lead' },
        });
    });

    it('lead convert nahi hua to clear 400 error (FK 500 nahi)', async () => {
        mockPrisma.quotation.findFirst.mockResolvedValue(quotation({ clientId: null, leadId: 'lead-1' }));
        mockPrisma.lead.findFirst.mockResolvedValue({ id: 'lead-1', convertedToClientId: null });

        const failure = InvoiceService.convertQuotationToInvoice('q-1', 'comp-1');

        await expect(failure).rejects.toMatchObject({
            statusCode: 400,
            message: expect.stringMatching(/lead/i),
        });
        await expect(failure).rejects.toBeInstanceOf(InvoiceServiceError);
        expect(createSpy).not.toHaveBeenCalled();
    });

    it('deal ka client lead self-heal se pehle resolve hota hai', async () => {
        mockPrisma.quotation.findFirst.mockResolvedValue(quotation({
            clientId: null,
            leadId: 'lead-1',
            dealId: 'deal-1',
            deal: { clientId: 'c-deal' },
        }));
        mockPrisma.client.findFirst.mockResolvedValue({ id: 'c-deal', companyId: 'comp-1' });

        await InvoiceService.convertQuotationToInvoice('q-1', 'comp-1');

        expect(createSpy.mock.calls[0][0].clientId).toBe('c-deal');
        expect(mockPrisma.lead.findFirst).not.toHaveBeenCalled();
    });

    it('deal ke paas client nahi to lead self-heal fallback chalta hai', async () => {
        mockPrisma.quotation.findFirst.mockResolvedValue(quotation({
            clientId: null,
            leadId: 'lead-1',
            dealId: 'deal-1',
            deal: { clientId: null },
        }));
        mockPrisma.lead.findFirst.mockResolvedValue({ id: 'lead-1', convertedToClientId: 'c-lead' });
        mockPrisma.client.findFirst.mockResolvedValue({ id: 'c-lead', companyId: 'comp-1' });

        await InvoiceService.convertQuotationToInvoice('q-1', 'comp-1');

        expect(createSpy.mock.calls[0][0].clientId).toBe('c-lead');
    });

    it('legacy scalar tax fallback: appliedTaxes khaali ho to taxRateId use hota hai', async () => {
        mockPrisma.quotation.findFirst.mockResolvedValue(quotation({
            isTaxInclusive: false,
            items: [baseItem({ appliedTaxes: [], taxRateId: 'tr-legacy', tax: 18 })],
        }));

        await InvoiceService.convertQuotationToInvoice('q-1', 'comp-1');

        const payload = createSpy.mock.calls[0][0];
        expect(payload.items[0].taxRateIds).toEqual(['tr-legacy']);
        expect(payload.items[0].explicitAppliedTaxes).toBeUndefined();
    });
});
