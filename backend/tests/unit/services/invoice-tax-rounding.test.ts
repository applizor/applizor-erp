import prisma from '@/prisma/client';
import { InvoiceService } from '@/services/invoice.service';

// B2b-1 item 1: inclusive-tax rounding drift.
// Item tax lines and header subtotal/tax/total must be built from 2dp rounded
// values so the ledger plug is exactly the invoice discount (0 here).
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        taxRate: { findMany: jest.fn() },
        invoice: { findFirst: jest.fn() },
        invoiceSequence: { upsert: jest.fn(), update: jest.fn() },
        auditLog: { create: jest.fn() },
        $transaction: jest.fn(),
    },
}));

const mockPrisma = prisma as any;

const RATES = [
    { id: 'tr-cgst', companyId: 'comp-1', isActive: true, percentage: 9, name: 'CGST 9' },
    { id: 'tr-sgst', companyId: 'comp-1', isActive: true, percentage: 9, name: 'SGST 9' },
];

const buildInput = (overrides: any = {}) => ({
    companyId: 'comp-1',
    clientId: 'client-1',
    invoiceDate: new Date('2026-12-12'),
    dueDate: new Date('2026-12-31'),
    items: [{ description: 'item', quantity: 1, rate: 100, taxRateIds: ['tr-cgst', 'tr-sgst'] }],
    ...overrides,
});

describe('B2b-1 invoice tax rounding', () => {
    let captured: any;

    beforeEach(() => {
        captured = null;
        const tx = {
            invoiceSequence: { upsert: jest.fn().mockResolvedValue({ lastSeq: 1 }), update: jest.fn() },
            invoice: {
                findFirst: jest.fn().mockResolvedValue(null),
                create: jest.fn().mockImplementation(async ({ data }: any) => {
                    captured = data;
                    return { id: 'inv-1', ...data, items: [] };
                }),
            },
            auditLog: { create: jest.fn().mockResolvedValue({}) },
        };
        mockPrisma.taxRate.findMany.mockResolvedValue(RATES);
        mockPrisma.invoice.findFirst.mockResolvedValue(null);
        mockPrisma.invoiceSequence.upsert.mockResolvedValue({ lastSeq: 1 });
        mockPrisma.$transaction.mockImplementation(async (cb: any) => cb(tx));
    });

    it('₹100 inclusive @18% (two 9% taxes) → subtotal 84.75, tax 15.25, total 100.00', async () => {
        await InvoiceService.createInvoice(buildInput({ isTaxInclusive: true }));

        expect(Number(captured.subtotal)).toBe(84.75);
        expect(Number(captured.tax)).toBe(15.25);
        expect(Number(captured.total)).toBe(100);

        const amounts = captured.items.create[0].appliedTaxes.create.map((l: any) => Number(l.amount));
        // Header tax is exactly the sum of the rounded tax lines (plug = 0)
        expect(amounts.reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(15.25, 2);
        expect(amounts).toEqual([7.63, 7.62]);
    });

    it('tax-exclusive ₹100 @18% stays 100 + 18 = 118 with exact rounded line sum', async () => {
        await InvoiceService.createInvoice(buildInput());

        expect(Number(captured.subtotal)).toBe(100);
        expect(Number(captured.tax)).toBe(18);
        expect(Number(captured.total)).toBe(118);

        const amounts = captured.items.create[0].appliedTaxes.create.map((l: any) => Number(l.amount));
        expect(amounts.reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(18, 2);
    });
});
